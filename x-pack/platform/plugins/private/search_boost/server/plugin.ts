/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Logger, Plugin, PluginInitializerContext } from '@kbn/core/server';
import { isSearchBoostAvailable } from '../common/availability';
import { SEARCH_BOOST_APP_ID } from '../common/constants';
import { registerRoutes } from './routes';
import { registerSearchBoostUsageCollector } from './lib/telemetry';
import type { SearchBoostSetupDependencies } from './types';

export class SearchBoostPlugin implements Plugin<void, void, SearchBoostSetupDependencies> {
  private readonly logger: Logger;

  constructor(initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
  }

  public setup(
    core: CoreSetup,
    { features, cloud, usageCollection }: SearchBoostSetupDependencies
  ) {
    if (!isSearchBoostAvailable(cloud?.serverless.projectType)) {
      return;
    }

    registerRoutes(core.http.createRouter());

    if (usageCollection) {
      registerSearchBoostUsageCollector(usageCollection, this.logger);
    }

    // Profiles and rules are shown together, so each level needs the privilege for both.
    features.registerElasticsearchFeature({
      id: SEARCH_BOOST_APP_ID,
      management: {
        data: [SEARCH_BOOST_APP_ID],
      },
      privileges: [
        {
          requiredClusterPrivileges: ['manage_boost_profiles', 'manage_boost_rules'],
          ui: ['save'],
        },
        {
          requiredClusterPrivileges: ['read_boost_profiles', 'read_boost_rules'],
          ui: ['show'],
        },
      ],
    });
  }

  public start() {}

  public stop() {}
}
