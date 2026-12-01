/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  IRouter,
  Logger,
  PluginInitializerContext,
  Plugin,
  CoreSetup,
  CoreStart,
} from '@kbn/core/server';
import { SEARCH_PROJECT_SETTINGS } from '@kbn/serverless-search-settings';
import type { DataViewsServerPluginStart } from '@kbn/data-views-plugin/server';
import { registerIndicesRoutes } from './routes/indices_routes';

import type { ServerlessSearchConfig } from './config';
import type {
  ServerlessSearchPluginSetup,
  ServerlessSearchPluginStart,
  SetupDependencies,
  StartDependencies,
} from './types';
import { registerMappingRoutes } from './routes/mapping_routes';
import { registerIngestPipelineRoutes } from './routes/ingest_pipeline_routes';

export interface RouteDependencies {
  logger: Logger;
  router: IRouter;
}

export class ServerlessSearchPlugin implements Plugin<
  ServerlessSearchPluginSetup,
  ServerlessSearchPluginStart,
  SetupDependencies,
  StartDependencies
> {
  // @ts-ignore config is not used for now
  private readonly config: ServerlessSearchConfig;
  private readonly logger: Logger;

  constructor(initializerContext: PluginInitializerContext) {
    this.config = initializerContext.config.get<ServerlessSearchConfig>();
    this.logger = initializerContext.logger.get();
  }
  private async createDefaultDataView(core: CoreStart, dataViews: DataViewsServerPluginStart) {
    const dataViewsService = await dataViews.dataViewsServiceFactory(
      core.savedObjects.createInternalRepository(),
      core.elasticsearch.client.asInternalUser,
      undefined,
      true
    );
    const dataViewExists = await dataViewsService.get('default_all_data_id').catch(() => false);
    if (!dataViewExists) {
      const defaultDataViewExists = await dataViewsService.defaultDataViewExists();
      if (!defaultDataViewExists) {
        const dataView = await dataViewsService.createAndSave({
          allowNoIndex: false,
          name: 'default:all-data',
          title: '*,-.*',
          id: 'default_all_data_id',
        });
        // data views no longer become the default on creation, so set it explicitly
        // (getDefault is null for a stale setting only, so a valid default set meanwhile is kept)
        try {
          if (!(await dataViewsService.getDefault(false))) {
            await dataViewsService.setDefault(dataView.id!, true);
          }
        } catch (e) {
          // remove the view so the next startup retries, otherwise it would be skipped forever
          await dataViewsService.delete(dataView.id!).catch(() => {});
          throw e;
        }
      }
    }
    return;
  }

  public setup(
    { http }: CoreSetup<StartDependencies>,
    { features, serverless }: SetupDependencies
  ) {
    const router = http.createRouter();
    const dependencies = {
      logger: this.logger,
      router,
    };

    registerIndicesRoutes(dependencies);
    registerMappingRoutes(dependencies);
    registerIngestPipelineRoutes(dependencies);

    features.registerElasticsearchFeature({
      id: 'serverlessSearch',
      privileges: [
        {
          requiredClusterPrivileges: ['manage'],
          ui: ['manageCluster'],
        },
      ],
    });

    serverless.setupProjectSettings(SEARCH_PROJECT_SETTINGS);
    return {};
  }

  public start(core: CoreStart, { dataViews }: StartDependencies) {
    this.createDefaultDataView(core, dataViews).catch(() => {});
    return {};
  }

  public stop() {}
}
