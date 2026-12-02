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
    const dataViewExists = await dataViewsService.get('default_all_data_id').then(
      () => true,
      () => false
    );
    if (dataViewExists || (await dataViewsService.defaultDataViewExists())) return;
    // Data views no longer become the default on creation, so set it explicitly, and before creating
    // the view: if the write fails, nothing is created and the next startup retries both, while a
    // completed bootstrap never touches the setting again (an admin may clear it on purpose).
    // getDefault is null for an unset or stale setting only, so a valid default is kept, and a
    // setting already pointing at the view (e.g. a pinned override) is left alone.
    const previousDefaultId = await dataViewsService.getDefaultId();
    const shouldSetDefault =
      previousDefaultId !== 'default_all_data_id' && !(await dataViewsService.getDefault(false));
    if (shouldSetDefault) {
      await dataViewsService.setDefault('default_all_data_id', true);
    }
    try {
      await dataViewsService.createAndSave({
        allowNoIndex: false,
        name: 'default:all-data',
        title: '*,-.*',
        id: 'default_all_data_id',
      });
    } catch (e) {
      // another instance may have created the view meanwhile: that's the outcome we wanted
      const createdElsewhere = await dataViewsService.get('default_all_data_id').then(
        () => true,
        () => false
      );
      if (createdElsewhere) return;
      // don't leave the setting pointing at a view that was never created, unless it changed since
      // (e.g. an admin picked a default meanwhile)
      if (shouldSetDefault) {
        try {
          if ((await dataViewsService.getDefaultId()) === 'default_all_data_id') {
            await dataViewsService.setDefault(previousDefaultId, true);
          }
        } catch (rollbackError) {
          // without a successful check, overwriting could clobber a newer setting, so only report it
          this.logger.warn(
            `Could not verify or restore defaultIndex after failing to create the default data view; it may point to the missing "default_all_data_id": ${rollbackError.message}`
          );
        }
      }
      throw e;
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
    this.createDefaultDataView(core, dataViews).catch((e) =>
      this.logger.warn(`Failed to create the default data view: ${e.message}`)
    );
    return {};
  }

  public stop() {}
}
