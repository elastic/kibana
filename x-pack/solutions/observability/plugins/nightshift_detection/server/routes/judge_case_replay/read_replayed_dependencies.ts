/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// TEMPORARY: a debugging view of the service dependency map on the replayed cases, so the edges can
// be read in the inspector. #2080 wires the map into the run for real; remove this file and its
// call site then.

import type { Logger } from '@kbn/core/server';
import type { DependencyGraph, IDependencyMap } from '../../../common/dependency_map';
import type { DetectionSignal } from '../../../common/detection_signal';

/** Hops of dependencies the view follows from the signal's service, each way. */
const REPLAY_DEPENDENCY_DEPTH = 3;

/**
 * Reads the graph of each signal's service: what it depends on (downstream) and what depends on it
 * (upstream), up to {@link REPLAY_DEPENDENCY_DEPTH} hops each way. Only a signal about a `service` entity that names
 * its source has them: the map is per source and keyed by service name, and a signal about anything
 * else gives no result. The signals are read concurrently and the results keep the order of
 * `signals`. A failed read gives no result for that signal and is logged at debug level, so the page
 * still loads.
 */
export const readReplayedDependencies = async ({
  signals,
  dependencyMap,
  logger,
}: {
  signals: DetectionSignal[];
  dependencyMap: IDependencyMap;
  logger: Logger;
}): Promise<Array<DependencyGraph | undefined>> =>
  Promise.all(
    signals.map(async ({ data }) => {
      const { entity, source_id: sourceId } = data;
      if (entity.type !== 'service' || !sourceId) {
        return undefined;
      }
      const params = { service: entity.name, sourceId, depth: REPLAY_DEPENDENCY_DEPTH };
      try {
        return await dependencyMap.neighborhoodOf(params);
      } catch (error) {
        logger.debug(
          `Could not read the dependencies of "${entity.name}" in source ${sourceId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        return undefined;
      }
    })
  );
