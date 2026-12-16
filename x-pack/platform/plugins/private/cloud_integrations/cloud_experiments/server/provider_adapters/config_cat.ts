/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { EvaluationContext, EvaluationContextValue } from '@openfeature/server-sdk';
import type { ConfigCatProvider } from '@openfeature/config-cat-provider';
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

const isNestedContext = (
  value: EvaluationContextValue
): value is Record<string, EvaluationContextValue> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);

/**
 * ConfigCat doesn't support nested attributes, so they are flattened into dot-separated keys.
 * Dates become seconds since the epoch, which ConfigCat's date comparators accept.
 */
export const flattenContext = (
  context: Record<string, EvaluationContextValue>,
  prefix = ''
): EvaluationContext => {
  const flattened: EvaluationContext = {};
  for (const [key, value] of Object.entries(context)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isNestedContext(value)) {
      Object.assign(flattened, flattenContext(value, path));
    } else {
      flattened[path] = value instanceof Date ? value.getTime() / 1000 : value;
    }
  }
  return flattened;
};

/**
 * Adapter for ConfigCat.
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
  transformContext: (context) => flattenContext(context),
  getAllFlags: async (provider, context) => {
    const { configCatClient } = provider;
    if (!configCatClient) {
      return undefined;
    }
    const [{ ClientCacheState }, { transformContext }] = await Promise.all([
      import('@configcat/sdk'),
      import('@openfeature/config-cat-core'),
    ]);
    // The client is kept even if the initialization timed out without fetching any config.
    if (configCatClient.snapshot().cacheState === ClientCacheState.NoFlagData) {
      return undefined;
    }
    const flags = await configCatClient.getAllValuesAsync(transformContext(context));
    return Object.fromEntries(
      flags.map(({ settingKey, settingValue }) => [settingKey, settingValue])
    );
  },
});
