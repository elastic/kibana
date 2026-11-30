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
import { ServerProviderEvents } from '@openfeature/core';
import { ConfigCatProviderWrapper } from './configcat_provider_wrapper';

jest.mock('@configcat/sdk', () => ({
  ...jest.requireActual('@configcat/sdk'),
  getClient: jest.fn(),
}));

interface ConfigChangedPayload {
  f?: Record<string, unknown>;
}

const getClientMock = getClient as jest.MockedFunction<typeof getClient>;

describe('ConfigCatProviderWrapper', () => {
  const configCatClient = {
    waitForReady: jest.fn(),
    getValueDetailsAsync: jest.fn(),
    getAllValuesAsync: jest.fn(),
    dispose: jest.fn(),
  };
  let configChangedHook: ((config: ConfigChangedPayload) => void) | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    configChangedHook = undefined;
    configCatClient.waitForReady.mockResolvedValue(ClientCacheState.HasUpToDateFlagData);
    getClientMock.mockImplementation((_sdkKey, _pollingMode, options) => {
      options?.setupHooks?.({
        on: (eventName: string, listener: (config: ConfigChangedPayload) => void) => {
          if (eventName === 'configChanged') configChangedHook = listener;
        },
      } as unknown as IProvidesHooks);
      return configCatClient as unknown as IConfigCatClient;
    });
  });

  const createProvider = () => ConfigCatProviderWrapper.create('sdk-1234', PollingMode.AutoPoll);

  test('replaces the dots in the flag keys and flattens the context on evaluation', async () => {
    const provider = createProvider();
    await provider.initialize();
    configCatClient.getValueDetailsAsync.mockResolvedValue({
      key: 'myPlugin--myFlag',
      value: true,
      isDefaultValue: false,
      errorCode: EvaluationErrorCode.None,
    });

    await expect(
      provider.resolveBooleanEvaluation('myPlugin.myFlag', false, {
        kind: 'multi',
        kibana: { key: 'deployment-id', version: '9.4.0' },
      })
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
    test('returns an empty object if the provider is not initialized', async () => {
      await expect(createProvider().getAllFlags({ kind: 'multi' })).resolves.toStrictEqual({});
    });

    test('returns all the values keyed by the Kibana flag names', async () => {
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
    test('emits CONFIGURATION_CHANGED with the Kibana flag names', async () => {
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
