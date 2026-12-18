/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CoreSetup,
  CoreStart,
  Logger,
  Plugin,
  PluginInitializerContext,
} from '@kbn/core/server';
import { ProviderRegistry } from './registry/provider_registry';
import { registerRoutes } from './routes/register_routes';
import { ChangeHistoryClientPool } from './services/change_history_pool';
import { InsightsService } from './services/insights_service';
import type {
  ChangeHistoryInsightsPluginSetup,
  ChangeHistoryInsightsPluginStart,
  ChangeHistoryInsightsSetupDependencies,
  ChangeHistoryInsightsStartDependencies,
} from './types';

export class ChangeHistoryInsightsPlugin implements Plugin<
  ChangeHistoryInsightsPluginSetup,
  ChangeHistoryInsightsPluginStart,
  ChangeHistoryInsightsSetupDependencies,
  ChangeHistoryInsightsStartDependencies
> {
  private readonly logger: Logger;
  private readonly kibanaVersion: string;
  private readonly registry = new ProviderRegistry();

  constructor(initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
    this.kibanaVersion = initializerContext.env.packageInfo.version;
  }

  setup(
    core: CoreSetup<ChangeHistoryInsightsStartDependencies, ChangeHistoryInsightsPluginStart>,
    _deps: ChangeHistoryInsightsSetupDependencies
  ): ChangeHistoryInsightsPluginSetup {
    const services = core.getStartServices().then(([coreStart, { security, spaces }]) => ({
      insights: new InsightsService({
        registry: this.registry,
        pool: new ChangeHistoryClientPool({
          logger: this.logger,
          kibanaVersion: this.kibanaVersion,
          internalEsClient: coreStart.elasticsearch.client.asInternalUser,
          userProfileService: coreStart.userProfile,
        }),
        security,
      }),
      spaces,
    }));
    registerRoutes({ router: core.http.createRouter(), getServices: () => services });

    return {
      registerProvider: (provider) => {
        this.registry.register(provider);
        this.logger.debug(`Registered change history insights provider [${provider.id}]`);
      },
    };
  }

  start(
    _core: CoreStart,
    _deps: ChangeHistoryInsightsStartDependencies
  ): ChangeHistoryInsightsPluginStart {
    this.registry.seal();
    return {};
  }

  stop() {}
}
