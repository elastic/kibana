/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getClient, PollingMode, type OptionsForPollingMode } from '@configcat/sdk';
import type { PrimitiveTypeName, PrimitiveType } from '@openfeature/config-cat-core';
import { ConfigCatProvider } from '@openfeature/config-cat-provider';
import { transformContext } from '@openfeature/config-cat-core';
import {
  type EvaluationContext,
  type ResolutionDetails,
  ServerProviderEvents,
} from '@openfeature/core';
import { getFlattenedObject } from '@kbn/std';

export class ConfigCatProviderWrapper extends ConfigCatProvider {
  static create(
    sdkKey: string,
    pollingMode?: PollingMode,
    options: OptionsForPollingMode<PollingMode> = {}
  ): ConfigCatProviderWrapper {
    return new ConfigCatProviderWrapper((provider) => {
      const oldSetupHooks = options?.setupHooks;
      options.setupHooks = (hooks) => {
        oldSetupHooks?.(hooks);
        // Ported from https://github.com/open-feature/js-sdk-contrib/blob/cf057ad7dfce4e10180a59abe6183adae5c7cf74/libs/providers/config-cat/src/lib/config-cat-provider.ts#L62-L66
        hooks.on('configChanged', (config) => {
          // @ts-expect-error - _client and _isProviderReady is actually accessible.
          if (provider._client && !provider._isProviderReady) {
            // @ts-expect-error - _isProviderReady is actually accessible
            provider._isProviderReady = true;
            provider.events.emit(ServerProviderEvents.Ready);
          }
          provider.events.emit(ServerProviderEvents.ConfigurationChanged, {
            flagsChanged: config.f
              ? Object.keys(config.f).map((flagKey) => flagKey.replaceAll('--', '.'))
              : [],
          });
        });
      };
      return getClient(sdkKey, pollingMode, options);
    }, pollingMode ?? PollingMode.AutoPoll);
  }

  protected evaluate<T extends PrimitiveTypeName>(
    flagKey: string,
    flagType: T,
    defaultValue: PrimitiveType<T>,
    context: EvaluationContext
  ): Promise<ResolutionDetails<PrimitiveType<T>>> {
    return super.evaluate(
      flagKey.replaceAll('.', '--'), // Dots are not allowed in ConfigCat keys. We systematically replace them with double dashes.
      flagType,
      defaultValue,
      getFlattenedObject(context)
    );
  }

  public async getAllFlags(context: EvaluationContext): Promise<Record<string, unknown>> {
    const flattenedContext = getFlattenedObject(context);
    const transformedContext = transformContext(flattenedContext);
    const flags = await this.configCatClient?.getAllValuesAsync(transformedContext);
    return Object.fromEntries(
      (flags ?? []).map(({ settingKey, settingValue }) => [
        settingKey.replaceAll('--', '.'), // Dots are not allowed in ConfigCat keys. We systematically replace them with double dashes.
        settingValue,
      ])
    );
  }
}
