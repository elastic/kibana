/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  FlagNotFoundError,
  OpenFeatureEventEmitter,
  ServerProviderEvents,
  type EvaluationContext,
} from '@openfeature/server-sdk';
import { createConfidenceServerProvider } from '@spotify-confidence/openfeature-server-provider-local/node';
import { loggerMock } from '@kbn/logging-mocks';
import { ProviderWrapper } from '../provider_wrapper';
import {
  createConfidenceAdapter,
  fromConfidenceFlagName,
  toConfidenceFlagName,
} from './confidence';

// The Confidence provider is ESM-only and loads a WASM resolver, so it's mocked.
jest.mock('@spotify-confidence/openfeature-server-provider-local/node', () => ({
  createConfidenceServerProvider: jest.fn(),
}));

const createConfidenceServerProviderMock = createConfidenceServerProvider as jest.MockedFunction<
  typeof createConfidenceServerProvider
>;

const STATE_URL = 'https://confidence-resolver-state-cdn.spotifycdn.com/hash.enc';
const LOGS_URL = 'https://resolver.confidence.dev/v1/clientFlagLogs:write';

const resolveResponse = (values: Record<string, unknown>) => ({
  flags: Object.fromEntries(
    Object.entries(values).map(([flagName, value]) => [flagName, { value: { value } }])
  ),
  resolveId: 'id',
  resolveToken: 'token',
});

describe('Confidence adapter', () => {
  const providerOptions = { flagClientSecret: 'secret', encryptionKey: 'key' };
  const context = { kind: 'multi', kibana: { key: 'deployment-id' } };
  let currentContext: EvaluationContext;
  const fetchMock = jest.fn();
  let logger: ReturnType<typeof loggerMock.create>;
  let confidenceProvider: ReturnType<typeof createConfidenceProviderMock>;
  let provider: ProviderWrapper;

  /** Mimics the Confidence provider, which fetches the state and the logs through `options.fetch`. */
  const createConfidenceProviderMock = (
    options: Parameters<typeof createConfidenceServerProvider>[0]
  ) => {
    const mock = {
      metadata: { name: 'ConfidenceServerProviderLocal' },
      events: new OpenFeatureEventEmitter(),
      initialize: jest.fn(async (): Promise<void> => mock.updateState()),
      resolve: jest.fn(),
      resolveBooleanEvaluation: jest.fn(),
      updateState: async (_signal?: AbortSignal) => {
        await options.fetch?.(LOGS_URL);
        await options.fetch?.(STATE_URL);
      },
    };
    return mock;
  };

  /** Configures how the next created provider resolves the flags. */
  const configureNextProvider = (
    configure: (mock: ReturnType<typeof createConfidenceProviderMock>) => void
  ) =>
    createConfidenceServerProviderMock.mockImplementationOnce((options) => {
      confidenceProvider = createConfidenceProviderMock(options);
      configure(confidenceProvider);
      return confidenceProvider as unknown as ReturnType<typeof createConfidenceServerProvider>;
    });

  const mockFetchResponses = (stateStatus: number) =>
    fetchMock.mockImplementation(async (url: string) => {
      const status = url === STATE_URL ? stateStatus : 200;
      return { status, ok: status >= 200 && status < 300 };
    });

  beforeEach(() => {
    jest.clearAllMocks();
    currentContext = context;
    logger = loggerMock.create();
    mockFetchResponses(200);
    createConfidenceServerProviderMock.mockImplementation((options) => {
      confidenceProvider = createConfidenceProviderMock(options);
      return confidenceProvider as unknown as ReturnType<typeof createConfidenceServerProvider>;
    });
    provider = new ProviderWrapper(
      createConfidenceAdapter({
        providerOptions: { ...providerOptions, fetch: fetchMock },
        getContext: () => currentContext,
        logger,
      })
    );
  });

  describe('flag name encoding', () => {
    test.each([
      ['fleet.enableOtlpOutput', 'fleet---enable--otlp--output'],
      ['alertingV2.esqlResponseFormat', 'alerting--v2---esql--response--format'],
      [
        'core.eventLoopWatchdog.profiling.ui.enabled',
        'core---event--loop--watchdog---profiling---ui---enabled',
      ],
      ['myPlugin.ABC', 'my--plugin-----a--b--c'],
      ['nightshift', 'nightshift'],
    ])('maps %s <-> %s', (kibanaKey, confidenceName) => {
      expect(toConfidenceFlagName(kibanaKey)).toBe(confidenceName);
      expect(fromConfidenceFlagName(confidenceName)).toBe(kibanaKey);
    });

    test.each(['my-plugin.flag', 'my--flag', 'my_plugin.flag', 'queryRules:queryRulesEnabled'])(
      'rejects %s, which cannot be encoded unambiguously',
      (kibanaKey) => {
        expect(() => toConfidenceFlagName(kibanaKey)).toThrow(FlagNotFoundError);
      }
    );

    test('evaluating a key that cannot be encoded fails with FLAG_NOT_FOUND', async () => {
      await provider.initialize();
      await expect(
        provider.resolveBooleanEvaluation('my--flag', false, context, logger)
      ).rejects.toThrow(FlagNotFoundError);
      expect(confidenceProvider.resolveBooleanEvaluation).not.toHaveBeenCalled();
    });
  });

  test('creates the Confidence provider on initialization', async () => {
    expect(createConfidenceServerProviderMock).not.toHaveBeenCalled();
    await provider.initialize();
    expect(createConfidenceServerProviderMock).toHaveBeenCalledWith({
      ...providerOptions,
      fetch: expect.any(Function),
    });
    expect(confidenceProvider.initialize).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(STATE_URL, undefined);
  });

  test('evaluates the value property of the encoded flag', async () => {
    await provider.initialize();
    await provider.resolveBooleanEvaluation('fleet.enableOtlpOutput', false, context, logger);
    expect(confidenceProvider.resolveBooleanEvaluation).toHaveBeenCalledWith(
      'fleet---enable--otlp--output.value',
      false,
      context,
      logger
    );
  });

  describe('getAllFlags', () => {
    beforeEach(async () => {
      await provider.initialize();
    });

    test('returns the values keyed by the Kibana flag keys, without logging exposures', async () => {
      const response = resolveResponse({
        'fleet---enable--otlp--output': true,
        'alerting--v2---esql--response--format': 'json',
      });
      confidenceProvider.resolve.mockResolvedValue({
        ...response,
        flags: { ...response.flags, 'no--match': { value: null } },
      });

      await expect(provider.getAllFlags({ kind: 'multi' })).resolves.toStrictEqual({
        'fleet.enableOtlpOutput': true,
        'alertingV2.esqlResponseFormat': 'json',
      });
      expect(confidenceProvider.resolve).toHaveBeenCalledWith({ kind: 'multi' }, [], false);
    });

    test('returns undefined while the provider has no state', async () => {
      confidenceProvider.resolve.mockResolvedValue({
        flags: {},
        resolveId: '',
        resolveToken: '',
        errorCode: 'PROVIDER_NOT_READY',
        errorMessage: 'Provider is not ready',
      });

      await expect(provider.getAllFlags({ kind: 'multi' })).resolves.toBeUndefined();
    });

    test('throws when the resolution fails', async () => {
      confidenceProvider.resolve.mockResolvedValue({
        flags: {},
        resolveId: '',
        resolveToken: '',
        errorCode: 'GENERAL',
        errorMessage: 'Boom',
      });

      await expect(
        provider.getAllFlags({ kind: 'multi' })
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Failed to resolve Confidence flags: GENERAL Boom"`
      );
    });
  });

  describe('state fetch failures', () => {
    const mockStateFetchError = (error: Error) =>
      fetchMock.mockImplementation(async (url: string) => {
        if (url === STATE_URL) throw error;
        return { status: 200, ok: true };
      });

    beforeEach(async () => {
      configureNextProvider((mock) =>
        mock.resolve.mockResolvedValue(resolveResponse({ 'my--flag': true }))
      );
      await provider.initialize();
    });

    test('logs a warning for the first failure of a streak, and info when it recovers', async () => {
      mockFetchResponses(503);
      await confidenceProvider.updateState();
      mockStateFetchError(new Error('ECONNRESET'));
      await expect(confidenceProvider.updateState()).rejects.toThrow('ECONNRESET');

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        'Failed to fetch the Confidence resolver state, retrying: HTTP 503'
      );

      mockFetchResponses(304);
      await confidenceProvider.updateState();
      expect(logger.info).toHaveBeenCalledWith('Fetched the Confidence resolver state again');

      mockStateFetchError(new Error('ECONNRESET'));
      await expect(confidenceProvider.updateState()).rejects.toThrow('ECONNRESET');
      expect(logger.warn).toHaveBeenCalledTimes(2);
      expect(logger.warn).toHaveBeenLastCalledWith(
        'Failed to fetch the Confidence resolver state, retrying: Error: ECONNRESET'
      );
    });

    test('does not log the failures of other requests', async () => {
      fetchMock.mockImplementation(async (url: string) =>
        url === STATE_URL ? { status: 304, ok: false } : { status: 500, ok: false }
      );
      await confidenceProvider.updateState();

      expect(logger.warn).not.toHaveBeenCalled();
    });

    test('does not log aborted requests', async () => {
      const controller = new AbortController();
      controller.abort();
      mockStateFetchError(new Error('Aborted'));
      const [[{ fetch: wrappedFetch }]] = createConfidenceServerProviderMock.mock.calls;

      await expect(wrappedFetch?.(STATE_URL, { signal: controller.signal })).rejects.toThrow(
        'Aborted'
      );
      expect(logger.warn).not.toHaveBeenCalled();
    });
  });

  describe('CONFIGURATION_CHANGED', () => {
    const configChangedHandler = jest.fn();

    beforeEach(() => {
      provider.events.addHandler(ServerProviderEvents.ConfigurationChanged, configChangedHandler);
    });

    test('is not emitted for the initial state', async () => {
      configureNextProvider((mock) =>
        mock.resolve.mockResolvedValue(resolveResponse({ 'my--flag': true }))
      );
      await provider.initialize();

      expect(confidenceProvider.resolve).toHaveBeenCalledWith(context, [], false);
      expect(configChangedHandler).not.toHaveBeenCalled();
    });

    test('is emitted with the Kibana keys of the flags changed by a new state', async () => {
      configureNextProvider((mock) =>
        mock.resolve.mockResolvedValue(
          resolveResponse({ 'my--flag': true, 'my--plugin---other': { a: 1 }, unchanged: 'on' })
        )
      );
      await provider.initialize();
      confidenceProvider.resolve.mockResolvedValue(
        resolveResponse({
          'my--flag': false,
          'my--plugin---other': { a: 1 },
          unchanged: 'on',
          added: 1,
        })
      );

      await confidenceProvider.updateState();

      expect(configChangedHandler).toHaveBeenCalledTimes(1);
      expect(configChangedHandler).toHaveBeenCalledWith(
        expect.objectContaining({ flagsChanged: ['myFlag', 'added'] })
      );
    });

    test('is not emitted when the new state does not change any value', async () => {
      configureNextProvider((mock) =>
        mock.resolve.mockResolvedValue(resolveResponse({ 'my--flag': true }))
      );
      await provider.initialize();

      await confidenceProvider.updateState();

      expect(confidenceProvider.resolve).toHaveBeenCalledTimes(2);
      expect(configChangedHandler).not.toHaveBeenCalled();
    });

    test('does not resolve the flags while the state is not modified', async () => {
      configureNextProvider((mock) =>
        mock.resolve.mockResolvedValue(resolveResponse({ 'my--flag': true }))
      );
      await provider.initialize();
      mockFetchResponses(304);

      await confidenceProvider.updateState();

      // Only the initial state was resolved, even though the logs request returned 200.
      expect(confidenceProvider.resolve).toHaveBeenCalledTimes(1);
      expect(configChangedHandler).not.toHaveBeenCalled();
    });

    test('logs a warning instead of failing the state update if the flags cannot be resolved', async () => {
      configureNextProvider((mock) => mock.resolve.mockRejectedValue(new Error('Boom')));

      await expect(provider.initialize()).resolves.toBeUndefined();

      expect(logger.warn).toHaveBeenCalledWith(
        'Failed to detect the flags changed by the latest state update: Error: Boom'
      );
      expect(configChangedHandler).not.toHaveBeenCalled();
    });

    test('retries the detection on the next poll after a failed resolution', async () => {
      configureNextProvider((mock) =>
        mock.resolve.mockResolvedValue(resolveResponse({ 'my--flag': true }))
      );
      await provider.initialize();
      confidenceProvider.resolve.mockRejectedValueOnce(new Error('Boom'));

      await confidenceProvider.updateState();
      expect(configChangedHandler).not.toHaveBeenCalled();

      mockFetchResponses(304);
      confidenceProvider.resolve.mockResolvedValue(resolveResponse({ 'my--flag': false }));
      await confidenceProvider.updateState();

      expect(configChangedHandler).toHaveBeenCalledWith(
        expect.objectContaining({ flagsChanged: ['myFlag'] })
      );
    });

    test('compares the old and new states under the same context', async () => {
      const otherContext = { ...context, kibana: { ...context.kibana, has_data: true } };
      configureNextProvider((mock) =>
        mock.resolve.mockImplementation(async (ctx: EvaluationContext) =>
          resolveResponse({ 'my--flag': ctx === otherContext })
        )
      );
      await provider.initialize();

      // The context changes, flipping the flag, but the state doesn't.
      currentContext = otherContext;
      mockFetchResponses(304);
      await confidenceProvider.updateState();
      expect(confidenceProvider.resolve).toHaveBeenLastCalledWith(otherContext, [], false);
      expect(configChangedHandler).not.toHaveBeenCalled();

      // A new state flips the flag back for the new context.
      mockFetchResponses(200);
      confidenceProvider.resolve.mockResolvedValue(resolveResponse({ 'my--flag': false }));
      await confidenceProvider.updateState();

      expect(configChangedHandler).toHaveBeenCalledWith(
        expect.objectContaining({ flagsChanged: ['myFlag'] })
      );
    });

    describe('is emitted without flagsChanged when the values cannot be compared under the same context', () => {
      const otherContext = { ...context, kibana: { ...context.kibana, has_data: true } };
      const expectConfigurationChangedForAllFlags = () => {
        expect(configChangedHandler).toHaveBeenCalledTimes(1);
        expect(configChangedHandler.mock.calls[0][0]?.flagsChanged).toBeUndefined();
      };

      beforeEach(async () => {
        configureNextProvider((mock) =>
          mock.resolve.mockResolvedValue(resolveResponse({ 'my--flag': true, other: 'on' }))
        );
        await provider.initialize();
      });

      test('if the baseline cannot be refreshed for the new context', async () => {
        currentContext = otherContext;
        confidenceProvider.resolve.mockRejectedValueOnce(new Error('Boom'));

        await confidenceProvider.updateState();

        expect(logger.warn).toHaveBeenCalledWith(
          'Failed to resolve the flags before the state update: Error: Boom'
        );
        expect(confidenceProvider.resolve).toHaveBeenLastCalledWith(otherContext, [], false);
        expectConfigurationChangedForAllFlags();
      });

      test('if the context changes while fetching the state', async () => {
        fetchMock.mockImplementation(async (url: string) => {
          if (url === STATE_URL) currentContext = otherContext;
          return { status: 200 };
        });

        await confidenceProvider.updateState();

        expect(confidenceProvider.resolve).toHaveBeenLastCalledWith(otherContext, [], false);
        expectConfigurationChangedForAllFlags();
      });

      test('if the context changes while a detection is pending', async () => {
        confidenceProvider.resolve.mockRejectedValueOnce(new Error('Boom'));
        await confidenceProvider.updateState();
        currentContext = otherContext;

        await confidenceProvider.updateState();

        // The baseline isn't refreshed: it must keep the values from before the pending state.
        expect(confidenceProvider.resolve).toHaveBeenCalledTimes(3);
        expect(confidenceProvider.resolve).toHaveBeenLastCalledWith(otherContext, [], false);
        expectConfigurationChangedForAllFlags();
      });
    });

    test('is not emitted for the initial state when its detection is retried', async () => {
      configureNextProvider((mock) =>
        mock.resolve
          .mockRejectedValueOnce(new Error('Boom'))
          .mockResolvedValue(resolveResponse({ 'my--flag': true }))
      );
      await provider.initialize();
      mockFetchResponses(304);

      await confidenceProvider.updateState();

      expect(confidenceProvider.resolve).toHaveBeenCalledTimes(2);
      expect(configChangedHandler).not.toHaveBeenCalled();
    });

    test('is emitted without flagsChanged for a later state when the initial state could not be resolved', async () => {
      configureNextProvider((mock) =>
        mock.resolve
          .mockRejectedValueOnce(new Error('Boom'))
          .mockResolvedValue(resolveResponse({ 'my--flag': true }))
      );
      await provider.initialize();

      await confidenceProvider.updateState();

      expect(configChangedHandler).toHaveBeenCalledTimes(1);
      expect(configChangedHandler.mock.calls[0][0]?.flagsChanged).toBeUndefined();
    });
  });
});
