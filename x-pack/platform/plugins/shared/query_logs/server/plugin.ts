/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Plugin, PluginInitializerContext, Logger } from '@kbn/core/server';
import { PLUGIN_ID } from '../common/constants';
import { queryLogsFeature } from './query_logs_feature';
import type {
  QueryLogsServerSetup,
  QueryLogsServerSetupDependencies,
  QueryLogsServerStart,
} from './types';
import { registerRoutes } from './routes';

export class QueryLogsPlugin implements Plugin<
  QueryLogsServerSetup,
  QueryLogsServerStart,
  QueryLogsServerSetupDependencies
> {
  private readonly logger: Logger;

  constructor(initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
  }

  public setup(core: CoreSetup, plugins: QueryLogsServerSetupDependencies): QueryLogsServerSetup {
    core.capabilities.registerProvider(() => ({
      management: {
        clusterPerformance: {
          [PLUGIN_ID]: true,
        },
      },
    }));

    plugins.features.registerKibanaFeature(queryLogsFeature);

    const router = core.http.createRouter();
    registerRoutes({ router, logger: this.logger });

    return {};
  }

  public start(): QueryLogsServerStart {
    return {};
  }

  public stop(): void {}
}
