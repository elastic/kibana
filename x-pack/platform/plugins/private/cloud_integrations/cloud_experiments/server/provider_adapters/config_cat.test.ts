/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ClientCacheState,
  EvaluationErrorCode,
  getClient,
  PollingMode,
  type IConfigCatClient,
  type IProvidesHooks,
} from '@configcat/sdk';
import { ServerProviderEvents } from '@openfeature/server-sdk';
import { loggerMock } from '@kbn/logging-mocks';
import { ProviderWrapper } from '../provider_wrapper';
import { ConfigCatLoggerWrapper } from './config_cat_logger_wrapper';
import {
  createConfigCatAdapter,
  flattenContext,
  fromConfigCatFlagKey,
  toConfigCatFlagKey,
} from './config_cat';

jest.mock('@configcat/sdk', () => ({
  ...jest.requireActual('@configcat/sdk'),
  getClient: jest.fn(),
}));

interface ConfigChangedPayload {
  f?: Record<string, unknown>;
}

const getClientMock = getClient as jest.MockedFunction<typeof getClient>;

describe('ConfigCat adapter', () => {
  const configCatClient = {
    waitForReady: jest.fn(),
    getValueDetailsAsync: jest.fn(),
    getAllValuesAsync: jest.fn(),
    snapshot: jest.fn(),
    dispose: jest.fn(),
  };
  let configChangedHook: ((config: ConfigChangedPayload) => void) | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    configChangedHook = undefined;
    configCatClient.waitForReady.mockResolvedValue(ClientCacheState.HasUpToDateFlagData);
    configCatClient.snapshot.mockReturnValue({ cacheState: ClientCacheState.HasUpToDateFlagData });
    getClientMock.mockImplementation((_sdkKey, _pollingMode, options) => {
      options?.setupHooks?.({
        on: (eventName: string, listener: (config: ConfigChangedPayload) => void) => {
          if (eventName === 'configChanged') configChangedHook = listener;
        },
      } as unknown as IProvidesHooks);
      return configCatClient as unknown as IConfigCatClient;
    });
  });

  const createProvider = () =>
    new ProviderWrapper(
      createConfigCatAdapter({
        sdkKey: 'sdk-1234',
        logger: loggerMock.create(),
        pollIntervalSeconds: 300,
      })
    );

  test.each([
    ['myPlugin.myFlag', 'myPlugin--myFlag'],
    ['myPlugin.nested.flag', 'myPlugin--nested--flag'],
    ['noDots', 'noDots'],
  ])('maps %s <-> %s', (kibanaKey, configCatKey) => {
    expect(toConfigCatFlagKey(kibanaKey)).toBe(configCatKey);
    expect(fromConfigCatFlagKey(configCatKey)).toBe(kibanaKey);
  });

  test('flattens the context, keeping arrays and turning dates into seconds since the epoch', () => {
    expect(
      flattenContext({
        kind: 'multi',
        kibana: { key: 'deployment-id', has_data: true, tags: ['a', 'b'] },
        organization: { trial_end_date: new Date('2024-01-01T00:00:00.000Z'), in_trial: false },
      })
    ).toStrictEqual({
      kind: 'multi',
      'kibana.key': 'deployment-id',
      'kibana.has_data': true,
      'kibana.tags': ['a', 'b'],
      'organization.trial_end_date': 1704067200,
      'organization.in_trial': false,
    });
  });

  test('creates the ConfigCat client on initialization', async () => {
    const provider = createProvider();
    expect(getClientMock).not.toHaveBeenCalled();
    await provider.initialize();
    expect(getClientMock).toHaveBeenCalledWith(
      'sdk-1234',
      PollingMode.AutoPoll,
      expect.objectContaining({
        logger: expect.any(ConfigCatLoggerWrapper),
        pollIntervalSeconds: 300,
      })
    );
  });

  test('encodes the flag keys and flattens the context on evaluation', async () => {
    const provider = createProvider();
    await provider.initialize();
    configCatClient.getValueDetailsAsync.mockResolvedValue({
      key: 'myPlugin--myFlag',
      value: true,
      isDefaultValue: false,
      errorCode: EvaluationErrorCode.None,
    });

    await expect(
      provider.resolveBooleanEvaluation(
        'myPlugin.myFlag',
        false,
        { kind: 'multi', kibana: { key: 'deployment-id', version: '9.4.0' } },
        loggerMock.create()
      )
    ).resolves.toEqual(expect.objectContaining({ value: true }));

    expect(configCatClient.getValueDetailsAsync).toHaveBeenCalledWith(
      'myPlugin--myFlag',
      false,
      expect.objectContaining({
        custom: { kind: 'multi', 'kibana.key': 'deployment-id', 'kibana.version': '9.4.0' },
      })
    );
  });

  describe('getAllFlags', () => {
    test('returns undefined if the provider is not initialized', async () => {
      await expect(createProvider().getAllFlags({ kind: 'multi' })).resolves.toBeUndefined();
    });

    test('returns undefined if the client is not available', async () => {
      getClientMock.mockImplementationOnce(() => {
        throw new Error('Failed to create the client');
      });
      const provider = createProvider();
      await expect(provider.initialize()).rejects.toThrow('Failed to create the client');
      await expect(provider.getAllFlags({ kind: 'multi' })).resolves.toBeUndefined();
    });

    test('returns undefined if the initialization timed out without any config', async () => {
      configCatClient.waitForReady.mockResolvedValue(ClientCacheState.NoFlagData);
      configCatClient.snapshot.mockReturnValue({ cacheState: ClientCacheState.NoFlagData });
      configCatClient.getAllValuesAsync.mockResolvedValue([]);
      const provider = createProvider();
      await expect(provider.initialize()).rejects.toThrow();

      await expect(provider.getAllFlags({ kind: 'multi' })).resolves.toBeUndefined();
      expect(configCatClient.getAllValuesAsync).not.toHaveBeenCalled();
    });

    test('returns all the values keyed by the Kibana flag keys', async () => {
      const provider = createProvider();
      await provider.initialize();
      configCatClient.getAllValuesAsync.mockResolvedValue([
        { settingKey: 'myPlugin--myFlag', settingValue: true },
        { settingKey: 'myPlugin--nested--flag', settingValue: 'on' },
        { settingKey: 'noDots', settingValue: 42 },
      ]);

      await expect(
        provider.getAllFlags({ kind: 'multi', kibana: { key: 'deployment-id' } })
      ).resolves.toStrictEqual({
        'myPlugin.myFlag': true,
        'myPlugin.nested.flag': 'on',
        noDots: 42,
      });
      expect(configCatClient.getAllValuesAsync).toHaveBeenCalledWith(
        expect.objectContaining({ custom: { kind: 'multi', 'kibana.key': 'deployment-id' } })
      );
    });
  });

  describe('on configChanged', () => {
    test('emits CONFIGURATION_CHANGED with the Kibana flag keys', async () => {
      const provider = createProvider();
      await provider.initialize();
      const readyHandler = jest.fn();
      const configChangedHandler = jest.fn();
      provider.events.addHandler(ServerProviderEvents.Ready, readyHandler);
      provider.events.addHandler(ServerProviderEvents.ConfigurationChanged, configChangedHandler);

      configChangedHook?.({ f: { 'myPlugin--myFlag': {}, noDots: {} } });

      expect(readyHandler).not.toHaveBeenCalled();
      expect(configChangedHandler).toHaveBeenCalledWith(
        expect.objectContaining({ flagsChanged: ['myPlugin.myFlag', 'noDots'] })
      );
    });

    test('emits READY when the config arrives after the initialization timed out', async () => {
      configCatClient.waitForReady.mockResolvedValue(ClientCacheState.NoFlagData);
      const provider = createProvider();
      await expect(provider.initialize()).rejects.toThrow();
      const readyHandler = jest.fn();
      provider.events.addHandler(ServerProviderEvents.Ready, readyHandler);

      configChangedHook?.({ f: {} });

      expect(readyHandler).toHaveBeenCalledTimes(1);
    });
  });
});
