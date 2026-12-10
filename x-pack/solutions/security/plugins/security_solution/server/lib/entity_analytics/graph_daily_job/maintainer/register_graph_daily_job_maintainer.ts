/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger, StartServicesAccessor } from '@kbn/core/server';
import type { EntityStoreSetupContract } from '@kbn/entity-store/server';
import { GRAPH_DAILY_JOB_MAINTAINER_ID } from '../../../../../common/entity_analytics/graph_daily_job/constants';
import {
  createGraphDailyJobMaintainer,
  type GraphDailyJobConfig,
} from './graph_daily_job_maintainer';

/** Registers the graph daily job with the Entity Store, in every space it's installed in. */
export const registerGraphDailyJobMaintainer = ({
  entityStore,
  config,
  getStartServices,
  logger,
}: {
  entityStore: EntityStoreSetupContract | undefined;
  config: GraphDailyJobConfig;
  getStartServices: StartServicesAccessor;
  logger: Logger;
}): void => {
  if (!entityStore) {
    logger.info('Entity Store is unavailable; skipping graph daily job maintainer registration.');
    return;
  }
  entityStore.registerEntityMaintainer({
    id: GRAPH_DAILY_JOB_MAINTAINER_ID,
    description: 'Entity Analytics Graph Daily Job Maintainer',
    interval: '1d',
    // Past the performance tests' one hour limit, so a run that passes it still ends with a record.
    timeout: '90m',
    minLicense: 'enterprise',
    initialState: {},
    run: createGraphDailyJobMaintainer(config, getStartServices),
  });
};
