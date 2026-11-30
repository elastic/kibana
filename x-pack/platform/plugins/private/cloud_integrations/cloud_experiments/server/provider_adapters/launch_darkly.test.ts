/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LaunchDarklyProvider } from '@launchdarkly/openfeature-node-server';
import { loggerMock } from '@kbn/logging-mocks';
import { ProviderWrapper } from '../provider_wrapper';
import { createLaunchDarklyAdapter } from './launch_darkly';

// Avoid creating a real LaunchDarkly client, which would try to connect to LaunchDarkly.
jest.mock('@launchdarkly/openfeature-node-server', () => ({
  LaunchDarklyProvider: jest.fn(),
}));

const LaunchDarklyProviderMock = LaunchDarklyProvider as jest.MockedClass<
  typeof LaunchDarklyProvider
>;

describe('LaunchDarkly adapter', () => {
  const allFlagsState = jest.fn();
  const launchDarklyProvider = {
    metadata: { name: 'launchdarkly-node-provider' },
    initialize: jest.fn(),
    resolveBooleanEvaluation: jest.fn(),
    getClient: () => ({ allFlagsState }),
  };
  const logger = loggerMock.create();
  const application = { id: 'kibana-server', version: '9.7.0' };

  let provider: ProviderWrapper;

  beforeEach(() => {
    jest.clearAllMocks();
    LaunchDarklyProviderMock.mockImplementation(
      () => launchDarklyProvider as unknown as LaunchDarklyProvider
    );
    provider = new ProviderWrapper(
      createLaunchDarklyAdapter({ sdkKey: 'sdk-1234', logger, application })
    );
  });

  test('creates the LaunchDarkly provider on initialization', async () => {
    expect(LaunchDarklyProviderMock).not.toHaveBeenCalled();
    await provider.initialize();
    expect(LaunchDarklyProviderMock).toHaveBeenCalledWith('sdk-1234', { logger, application });
  });

  test('does not map the flag keys nor the context', async () => {
    await provider.initialize();
    const context = { kind: 'multi', kibana: { key: 'deployment-id' } };
    await provider.resolveBooleanEvaluation('myPlugin.myFlag', false, context, logger);
    expect(launchDarklyProvider.resolveBooleanEvaluation).toHaveBeenCalledWith(
      'myPlugin.myFlag',
      false,
      context,
      logger
    );
  });

  test('getAllFlags returns all the flags returned by the client', async () => {
    allFlagsState.mockResolvedValue({
      valid: true,
      allValues: () => ({
        'my-plugin.my-feature-flag': true,
        'my-plugin.my-other-feature-flag': 22,
      }),
    });
    await provider.initialize();

    await expect(provider.getAllFlags({ kind: 'multi' })).resolves.toStrictEqual({
      'my-plugin.my-feature-flag': true,
      'my-plugin.my-other-feature-flag': 22,
    });
    expect(allFlagsState).toHaveBeenCalledWith({ kind: 'multi' });
  });

  test('getAllFlags returns undefined if the client is not initialized', async () => {
    allFlagsState.mockResolvedValue({ valid: false, allValues: () => ({}) });
    await provider.initialize();

    await expect(provider.getAllFlags({ kind: 'multi' })).resolves.toBeUndefined();
  });
});
