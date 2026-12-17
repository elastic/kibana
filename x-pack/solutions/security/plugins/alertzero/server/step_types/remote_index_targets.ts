/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { SECURITY_SOLUTION_DEFAULT_INDEX_ID } from '@kbn/management-settings-ids';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { RemoteIndexTargets } from '../../common/remote_index_targets';
import { remoteIndexTargets } from '../../common/remote_index_targets';
import { remoteIndexTargetsStepCommonDefinition } from '../../common/step_types/remote_index_targets';
import type { DefaultIndexRead } from './read_default_index';

export interface RemoteIndexTargetsStepDependencies {
  /**
   * Reads the space's default data view as the request's user, and says whether the saved settings
   * could be read. Throws before the plugin starts.
   */
  readDefaultIndex: (request: KibanaRequest) => Promise<DefaultIndexRead>;
  logger?: Logger;
}

/** The local patterns only. Used when the data view could not be read, so remotes are unknown. */
const localOnly = (localTargets: readonly string[]): RemoteIndexTargets => ({
  index: localTargets.join(','),
  clusters: [],
  incomplete: true,
});

/**
 * Reads `securitySolution:defaultIndex` as the running identity and turns its
 * cluster aliases into a search target for `localTargets`. A setting that is not a list, or a
 * read that throws, returns the local patterns, so the caller still searches this cluster, and
 * reports `incomplete`: the data view may name remote clusters that were not read. So does a read
 * that returned the defaults because the saved settings were unreadable.
 */
export const resolveRemoteIndexTargets = async (
  readDefaultIndex: RemoteIndexTargetsStepDependencies['readDefaultIndex'],
  request: KibanaRequest,
  localTargets: readonly string[],
  logger?: Logger
): Promise<RemoteIndexTargets> => {
  try {
    const { value: configured, readable } = await readDefaultIndex(request);
    if (!Array.isArray(configured)) return localOnly(localTargets);
    const resolved = remoteIndexTargets(
      configured.filter((pattern): pattern is string => typeof pattern === 'string'),
      localTargets
    );
    return readable ? resolved : { ...resolved, incomplete: true };
  } catch (error) {
    logger?.warn(
      `Reading ${SECURITY_SOLUTION_DEFAULT_INDEX_ID} failed; searching the local patterns: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return localOnly(localTargets);
  }
};

export const getRemoteIndexTargetsStepDefinition = ({
  readDefaultIndex,
  logger,
}: RemoteIndexTargetsStepDependencies) =>
  createServerStepDefinition({
    ...remoteIndexTargetsStepCommonDefinition,
    handler: async (context) => {
      const { patterns } = context.input;
      const request = context.contextManager.getFakeRequest();
      if (!request) {
        logger?.warn('Remote index targets step has no request; searching the local patterns');
        return { output: localOnly(patterns) };
      }
      return {
        output: await resolveRemoteIndexTargets(readDefaultIndex, request, patterns, logger),
      };
    },
  });
