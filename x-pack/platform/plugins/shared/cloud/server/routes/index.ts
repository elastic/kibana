/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import { setPostCloudSolutionDataRoute } from './set_cloud_data_route';
import type { CloudRequestHandlerContext } from './types';
import { setElasticsearchRoute } from './elasticsearch_route';
import { setGetCloudSolutionDataRoute } from './get_cloud_data_route';
import { setOrganizationAccessRoute } from './organization_access_route';
import type { ProjectSwitcherRouteConfig } from './projects_route';
import { setProjectsRoute } from './projects_route';

export interface RouteOptions {
  logger: Logger;
  router: IRouter<CloudRequestHandlerContext>;
  elasticsearchUrl?: string;
}

export interface DefineRoutesOptions extends RouteOptions {
  projectSwitcher: ProjectSwitcherRouteConfig;
}

export function defineRoutes(opts: DefineRoutesOptions) {
  const { logger, elasticsearchUrl, router, projectSwitcher } = opts;

  setElasticsearchRoute({ logger, elasticsearchUrl, router });
  setGetCloudSolutionDataRoute({ logger, router });
  setPostCloudSolutionDataRoute({ logger, router });
  setOrganizationAccessRoute({ logger, router });
  setProjectsRoute({ logger, router, projectSwitcher });
}
