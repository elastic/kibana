/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { LaunchDarklyProvider } from '@launchdarkly/openfeature-node-server';
import type { LDMultiKindContext } from '@launchdarkly/node-server-sdk';
import type { ProviderAdapter } from '../provider_wrapper';

export interface LaunchDarklyAdapterOptions {
  sdkKey: string;
  logger: Logger;
  application: { id: string; version: string };
}

/**
 * Adapter for LaunchDarkly. Its flag keys and context match Kibana's, so no mapping is needed.
 */
export const createLaunchDarklyAdapter = ({
  sdkKey,
  logger,
  application,
}: LaunchDarklyAdapterOptions): ProviderAdapter<LaunchDarklyProvider> => ({
  name: 'LaunchDarkly',
  load: async () => {
    const { LaunchDarklyProvider: Provider } =
      await import('@launchdarkly/openfeature-node-server');
    return new Provider(sdkKey, { logger, application });
  },
  getAllFlags: async (provider, context) => {
    const flagsState = await provider.getClient().allFlagsState(context as LDMultiKindContext);
    return flagsState.valid ? flagsState.allValues() : undefined;
  },
  // The LaunchDarkly client keeps connecting after the initialization times out, but its provider doesn't emit `PROVIDER_READY`.
  onReadyAfterFailedInitialization: (provider, onReady) => {
    const client = provider.getClient();
    if (client.initialized()) {
      // Deferred, so OpenFeature handles the failed initialization first.
      setImmediate(onReady);
      return;
    }
    client.once('ready', onReady);
  },
});
