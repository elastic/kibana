/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { ConfigCatProvider } from '@openfeature/config-cat-provider';
import { getFlattenedObject } from '@kbn/std';
import type { ProviderAdapter } from '../provider_wrapper';

export interface ConfigCatAdapterOptions {
  sdkKey: string;
  logger: Logger;
  pollIntervalSeconds: number;
}

/**
 * Dots are not allowed in ConfigCat keys, so they are encoded as `--`.
 */
export const toConfigCatFlagKey = (flagKey: string): string => flagKey.replaceAll('.', '--');

/**
 * Reverts {@link toConfigCatFlagKey}.
 */
export const fromConfigCatFlagKey = (configCatFlagKey: string): string =>
  configCatFlagKey.replaceAll('--', '.');

/**
 * Adapter for ConfigCat. ConfigCat doesn't support nested context attributes, so the context is flattened.
 */
export const createConfigCatAdapter = ({
  sdkKey,
  logger,
  pollIntervalSeconds,
}: ConfigCatAdapterOptions): ProviderAdapter<ConfigCatProvider> => ({
  name: 'ConfigCat',
  load: async () => {
    const [{ ConfigCatProvider: Provider }, { PollingMode }, { ConfigCatLoggerWrapper }] =
      await Promise.all([
        import('@openfeature/config-cat-provider'),
        import('@configcat/sdk'),
        import('./config_cat_logger_wrapper'),
      ]);
    return Provider.create(sdkKey, PollingMode.AutoPoll, {
      logger: new ConfigCatLoggerWrapper(logger),
      pollIntervalSeconds,
    });
  },
  toProviderFlagKey: toConfigCatFlagKey,
  fromProviderFlagKey: fromConfigCatFlagKey,
  transformContext: (context) => getFlattenedObject(context),
  getAllFlags: async (provider, context) => {
    const { configCatClient } = provider;
    if (!configCatClient) {
      return undefined;
    }
    const { transformContext } = await import('@openfeature/config-cat-core');
    const flags = await configCatClient.getAllValuesAsync(transformContext(context));
    return Object.fromEntries(
      flags.map(({ settingKey, settingValue }) => [settingKey, settingValue])
    );
  },
});
