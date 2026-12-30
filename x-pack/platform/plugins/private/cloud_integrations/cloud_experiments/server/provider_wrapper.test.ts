/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  OpenFeatureEventEmitter,
  ProviderNotReadyError,
  ServerProviderEvents,
  type Logger,
  type Provider,
} from '@openfeature/server-sdk';
import { ProviderWrapper, type ProviderAdapter } from './provider_wrapper';

const createInnerProvider = () => ({
  metadata: { name: 'inner' },
  runsOn: 'server' as const,
  events: new OpenFeatureEventEmitter(),
  initialize: jest.fn().mockResolvedValue(undefined),
  onClose: jest.fn().mockResolvedValue(undefined),
  track: jest.fn(),
  resolveBooleanEvaluation: jest.fn().mockResolvedValue({ value: true }),
  resolveStringEvaluation: jest.fn().mockResolvedValue({ value: 'on' }),
  resolveNumberEvaluation: jest.fn().mockResolvedValue({ value: 42 }),
  resolveObjectEvaluation: jest.fn().mockResolvedValue({ value: { a: 1 } }),
});

type InnerProvider = ReturnType<typeof createInnerProvider>;

describe('ProviderWrapper', () => {
  const logger = { debug: jest.fn() } as unknown as Logger;
  let innerProvider: InnerProvider;
  let adapter: jest.Mocked<Required<ProviderAdapter<InnerProvider & Provider>>>;
  let wrapper: ProviderWrapper<InnerProvider & Provider>;

  beforeEach(() => {
    innerProvider = createInnerProvider();
    adapter = {
      name: 'MyVendor',
      load: jest.fn().mockResolvedValue(innerProvider),
      toProviderFlagKey: jest.fn((flagKey: string) => `vendor:${flagKey}`),
      fromProviderFlagKey: jest.fn((providerFlagKey: string) =>
        providerFlagKey.replace('vendor:', '')
      ),
      transformContext: jest.fn((context) => ({ ...context, transformed: true })),
      getAllFlags: jest.fn(),
      onReadyAfterFailedInitialization: jest.fn(),
    };
    wrapper = new ProviderWrapper(adapter);
  });

  test('reports the adapter name in the metadata', () => {
    expect(wrapper.metadata).toStrictEqual({ name: 'MyVendor' });
    expect(wrapper.runsOn).toBe('server');
  });

  describe('initialize', () => {
    test('does not load the provider until it is initialized', () => {
      expect(adapter.load).not.toHaveBeenCalled();
    });

    test('loads and initializes the provider with the transformed context', async () => {
      await wrapper.initialize({ kind: 'multi' });
      expect(adapter.load).toHaveBeenCalledTimes(1);
      expect(innerProvider.initialize).toHaveBeenCalledWith({ kind: 'multi', transformed: true });
    });

    test('loads the provider only once', async () => {
      await Promise.all([wrapper.initialize(), wrapper.initialize()]);
      await wrapper.initialize();
      expect(adapter.load).toHaveBeenCalledTimes(1);
      expect(innerProvider.initialize).toHaveBeenCalledTimes(3);
    });

    test('fails if the provider cannot be loaded', async () => {
      adapter.load.mockRejectedValueOnce(new Error('Failed to load'));
      await expect(wrapper.initialize()).rejects.toThrow('Failed to load');
      expect(innerProvider.initialize).not.toHaveBeenCalled();
      expect(adapter.onReadyAfterFailedInitialization).not.toHaveBeenCalled();
    });

    test('does not watch for a late PROVIDER_READY if the initialization succeeds', async () => {
      await wrapper.initialize();
      expect(adapter.onReadyAfterFailedInitialization).not.toHaveBeenCalled();
    });

    test('emits PROVIDER_READY when the adapter reports that a provider that failed to initialize is ready', async () => {
      const readyHandler = jest.fn();
      wrapper.events.addHandler(ServerProviderEvents.Ready, readyHandler);
      innerProvider.initialize.mockRejectedValueOnce(new Error('Timed out'));

      await expect(wrapper.initialize()).rejects.toThrow('Timed out');
      expect(adapter.onReadyAfterFailedInitialization).toHaveBeenCalledWith(
        innerProvider,
        expect.any(Function)
      );
      expect(readyHandler).not.toHaveBeenCalled();

      const [[, onReady]] = adapter.onReadyAfterFailedInitialization.mock.calls;
      onReady();
      expect(readyHandler).toHaveBeenCalledTimes(1);
    });
  });

  describe('evaluation', () => {
    const flagKey = 'myPlugin.myFlag';
    const context = { kind: 'multi' };

    test.each([
      {
        method: 'resolveBooleanEvaluation',
        evaluate: () => wrapper.resolveBooleanEvaluation(flagKey, false, context, logger),
        defaultValue: false,
        expectedValue: true,
      },
      {
        method: 'resolveStringEvaluation',
        evaluate: () => wrapper.resolveStringEvaluation(flagKey, 'off', context, logger),
        defaultValue: 'off',
        expectedValue: 'on',
      },
      {
        method: 'resolveNumberEvaluation',
        evaluate: () => wrapper.resolveNumberEvaluation(flagKey, 0, context, logger),
        defaultValue: 0,
        expectedValue: 42,
      },
      {
        method: 'resolveObjectEvaluation',
        evaluate: () => wrapper.resolveObjectEvaluation(flagKey, {}, context, logger),
        defaultValue: {},
        expectedValue: { a: 1 },
      },
    ] as const)(
      '$method maps the flag key and the context',
      async ({ method, evaluate, defaultValue, expectedValue }) => {
        await wrapper.initialize();
        await expect(evaluate()).resolves.toStrictEqual({ value: expectedValue });
        expect(innerProvider[method]).toHaveBeenCalledWith(
          'vendor:myPlugin.myFlag',
          defaultValue,
          { kind: 'multi', transformed: true },
          logger
        );
      }
    );

    test('throws PROVIDER_NOT_READY if the provider is not loaded', async () => {
      await expect(
        wrapper.resolveBooleanEvaluation('myPlugin.myFlag', false, {}, logger)
      ).rejects.toThrow(ProviderNotReadyError);
    });
  });

  describe('getAllFlags', () => {
    test('returns undefined if the provider is not loaded', async () => {
      await expect(wrapper.getAllFlags({})).resolves.toBeUndefined();
      expect(adapter.getAllFlags).not.toHaveBeenCalled();
    });

    test('returns undefined if the adapter cannot get the flags', async () => {
      adapter.getAllFlags.mockResolvedValue(undefined);
      await wrapper.initialize();
      await expect(wrapper.getAllFlags({})).resolves.toBeUndefined();
    });

    test('returns the flags keyed by the Kibana flag keys', async () => {
      adapter.getAllFlags.mockResolvedValue({ 'vendor:myPlugin.myFlag': true, other: 1 });
      await wrapper.initialize();
      await expect(wrapper.getAllFlags({ kind: 'multi' })).resolves.toStrictEqual({
        'myPlugin.myFlag': true,
        other: 1,
      });
      expect(adapter.getAllFlags).toHaveBeenCalledWith(innerProvider, {
        kind: 'multi',
        transformed: true,
      });
    });
  });

  describe('events', () => {
    test.each([ServerProviderEvents.Ready, ServerProviderEvents.Error, ServerProviderEvents.Stale])(
      'forwards %s as is',
      async (eventType) => {
        await wrapper.initialize();
        const handler = jest.fn();
        wrapper.events.addHandler(eventType, handler);

        innerProvider.events.emit(eventType, { message: 'hello' });

        expect(handler).toHaveBeenCalledWith(expect.objectContaining({ message: 'hello' }));
      }
    );

    test('forwards CONFIGURATION_CHANGED with the Kibana flag keys', async () => {
      await wrapper.initialize();
      const handler = jest.fn();
      wrapper.events.addHandler(ServerProviderEvents.ConfigurationChanged, handler);

      innerProvider.events.emit(ServerProviderEvents.ConfigurationChanged, {
        flagsChanged: ['vendor:myPlugin.myFlag', 'other'],
      });

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ flagsChanged: ['myPlugin.myFlag', 'other'] })
      );
    });

    test('subscribes to the provider events only once', async () => {
      await wrapper.initialize();
      await wrapper.initialize();
      const handler = jest.fn();
      wrapper.events.addHandler(ServerProviderEvents.Ready, handler);

      innerProvider.events.emit(ServerProviderEvents.Ready);

      expect(handler).toHaveBeenCalledTimes(1);
    });
  });

  describe('track and onClose', () => {
    test('are no-ops if the provider is not loaded', async () => {
      expect(() => wrapper.track('my-event', {}, {})).not.toThrow();
      await expect(wrapper.onClose()).resolves.toBeUndefined();
    });

    test('are forwarded to the provider', async () => {
      await wrapper.initialize();
      wrapper.track('my-event', { kind: 'multi' }, { value: 1 });
      await wrapper.onClose();
      expect(innerProvider.track).toHaveBeenCalledWith(
        'my-event',
        { kind: 'multi', transformed: true },
        { value: 1 }
      );
      expect(innerProvider.onClose).toHaveBeenCalledTimes(1);
    });
  });
});
