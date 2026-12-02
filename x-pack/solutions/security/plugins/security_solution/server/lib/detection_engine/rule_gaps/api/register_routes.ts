/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StartServicesAccessor } from '@kbn/core/server';
import type { StartPlugins } from '../../../../plugin_contract';
import type { SecuritySolutionPluginRouter } from '../../../../types';
import { deleteGapAutoFillSchedulerRoute } from './gap_auto_fill_scheduler/delete_gap_auto_fill_scheduler_route';
import { getGapAutoFillSchedulerRoute } from './gap_auto_fill_scheduler/get_gap_auto_fill_scheduler_route';
import { upsertGapAutoFillSchedulerRoute } from './gap_auto_fill_scheduler/upsert_gap_auto_fill_scheduler_route';

export const registerRuleGapsRoutes = (
  router: SecuritySolutionPluginRouter,
  getStartServices: StartServicesAccessor<StartPlugins>
) => {
  // Gap auto fill scheduler API: one scheduler per Kibana space
  getGapAutoFillSchedulerRoute(router);
  upsertGapAutoFillSchedulerRoute(router, getStartServices);
  deleteGapAutoFillSchedulerRoute(router, getStartServices);
};
