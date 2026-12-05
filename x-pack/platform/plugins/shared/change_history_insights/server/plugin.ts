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
  private insights?: InsightsService;

  constructor(initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
    this.kibanaVersion = initializerContext.env.packageInfo.version;
  }

  setup(
    core: CoreSetup<ChangeHistoryInsightsStartDependencies, ChangeHistoryInsightsPluginStart>,
    _deps: ChangeHistoryInsightsSetupDependencies
  ): ChangeHistoryInsightsPluginSetup {
    const services = core.getStartServices().then(([, { spaces }]) => {
      if (!this.insights) {
        throw new Error('Change history insights are not available before the plugin starts');
      }
      return { insights: this.insights, spaces };
    });
    registerRoutes({ router: core.http.createRouter(), getServices: () => services });

    return {
      registerProvider: (provider) => {
        this.registry.register(provider);
        this.logger.debug(`Registered change history insights provider [${provider.id}]`);
      },
    };
  }

  start(
    core: CoreStart,
    { security, spaces }: ChangeHistoryInsightsStartDependencies
  ): ChangeHistoryInsightsPluginStart {
    this.registry.seal();
    const insights = new InsightsService({
      registry: this.registry,
      pool: new ChangeHistoryClientPool({
        logger: this.logger,
        kibanaVersion: this.kibanaVersion,
        internalEsClient: core.elasticsearch.client.asInternalUser,
        userProfileService: core.userProfile,
      }),
      security,
    });
    this.insights = insights;

    return {
      getObjectInsights: (request, params) =>
        insights.getObjectInsights(
          {
            request,
            spaceId: spaces?.spacesService.getSpaceId(request) ?? 'default',
            esClient: { asCurrentUser: core.elasticsearch.client.asScoped(request).asCurrentUser },
            savedObjectsClient: core.savedObjects.getScopedClient(request),
          },
          params
        ),
    };
  }

  stop() {}
}
