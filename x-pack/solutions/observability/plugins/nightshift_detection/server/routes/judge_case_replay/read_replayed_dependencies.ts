/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// TEMPORARY (#2080): debug view of the dependency map on replayed cases; remove with its call site.

import type { Logger } from '@kbn/core/server';
import type { DependencyGraph, IDependencyMap } from '../../../common/dependency_map';
import type { DetectionSignal } from '../../../common/detection_signal';
import { getErrorMessage } from '../../lib/errors/get_error_message';

const REPLAY_DEPENDENCY_DEPTH = 3;

/** Graph per signal, in order; only a `service` entity with a source has one, and a failed read gives none. */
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
        logger.warn(
          `Could not read the dependencies of "${entity.name}" in source ${sourceId}: ${getErrorMessage(error)}`
        );
        return undefined;
      }
    })
  );
