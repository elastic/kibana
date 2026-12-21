/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, ElasticsearchClient, Logger } from '@kbn/core/server';

const ROLLUP_JOBS_CAPABILITY_PATH = 'management.data.rollup_jobs';

const hasRollupJobs = async (client: ElasticsearchClient): Promise<boolean> => {
  const { jobs } = await client.rollup.getJobs({ id: '_all' });
  return jobs.length > 0;
};

/** Hides the Rollup Jobs management app for clusters without any rollup jobs. */
export const registerRollupJobsCapabilitiesSwitcher = (
  { capabilities, getStartServices }: Pick<CoreSetup, 'capabilities' | 'getStartServices'>,
  logger: Logger
): void => {
  capabilities.registerSwitcher(
    async (request, uiCapabilities, useDefaultCapabilities) => {
      if (useDefaultCapabilities || uiCapabilities.management?.data?.rollup_jobs !== true) {
        return {};
      }

      const [{ elasticsearch }] = await getStartServices();
      const client = elasticsearch.client.asScoped(request).asCurrentUser;

      try {
        if (await hasRollupJobs(client)) {
          return {};
        }
      } catch (error) {
        logger.debug(`Unable to list rollup jobs, keeping Rollup Jobs visible: ${error}`);
        return {};
      }

      return { management: { data: { rollup_jobs: false } } };
    },
    { capabilityPath: ROLLUP_JOBS_CAPABILITY_PATH }
  );
};
