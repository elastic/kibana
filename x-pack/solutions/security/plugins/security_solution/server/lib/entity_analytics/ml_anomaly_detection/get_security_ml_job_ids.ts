/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, SavedObjectsClientContract } from '@kbn/core/server';
import type { MlPluginSetup } from '@kbn/ml-plugin/server';
import type { ModuleJob } from '@kbn/ml-common-types/modules';
import {
  ML_GROUP_IDS,
  type LEGACY_ML_GROUP_ID,
  type ML_GROUP_ID,
} from '../../../../common/constants';

const isSecurityJob = (job: ModuleJob): boolean =>
  job.config?.groups?.some((group) =>
    ML_GROUP_IDS.includes(group as typeof ML_GROUP_ID | typeof LEGACY_ML_GROUP_ID)
  ) || false;

interface GetSecurityMlJobIdsOpts {
  ml: MlPluginSetup;
  request: KibanaRequest;
  soClient: SavedObjectsClientContract;
}

/** Returns the security jobs defined in the ML modules, whether or not they are installed. */
export const getSecurityMlModuleJobs = async ({
  ml,
  request,
  soClient,
}: GetSecurityMlJobIdsOpts): Promise<ModuleJob[]> => {
  const mlModulesProvider = ml.modulesProvider(request, soClient);
  const modules = await mlModulesProvider?.listModules?.();

  return (modules ?? []).flatMap((module) => module.jobs.filter(isSecurityJob));
};

/** Returns the IDs of the security module jobs which are installed in the current space. */
export const getSecurityMlJobIds = async (opts: GetSecurityMlJobIdsOpts): Promise<string[]> => {
  const { ml, request, soClient } = opts;
  const [securityModuleJobs, { jobs: installedJobs }] = await Promise.all([
    getSecurityMlModuleJobs(opts),
    ml.anomalyDetectorsProvider(request, soClient).jobs(),
  ]);
  // Job IDs are shared across spaces, so a module job ID may belong to a job in another space.
  const installedJobIds = new Set(installedJobs.map(({ job_id: jobId }) => jobId));
  return securityModuleJobs.map(({ id }) => id).filter((id) => installedJobIds.has(id));
};
