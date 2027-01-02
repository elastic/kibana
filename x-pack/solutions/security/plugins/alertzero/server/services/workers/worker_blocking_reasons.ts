/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { SearchInferenceEndpointsPluginStart } from '@kbn/search-inference-endpoints/server';
import {
  ALERTZERO_INFERENCE_PARENT_FEATURE_ID,
  type WorkerBlockingReason,
} from '@kbn/alertzero-common';
import {
  WORKER_DEPENDENCY_BLOCKING_REASON,
  createWarnThrottle,
  createWorkerDependencyEvaluation,
  type WorkerDependencyEvaluators,
} from '../../managed_workflows/worker_dependencies';

/** Why one Worker can't run, from the point of view of one list read, get or update. */
export type ReadWorkerBlockingReasons = (workerId: string) => Promise<WorkerBlockingReason[]>;

/**
 * Starts one read of blocking reasons in `spaceId`. The model check and each dependency evaluator
 * run at most once per reader, and nothing is kept after it.
 */
export type GetWorkerBlockingReasons = (
  request: KibanaRequest,
  spaceId: string
) => ReadWorkerBlockingReasons;

/**
 * Reports `no_model` when the space has no model a Worker could run on, as seen by the requesting
 * user; only admins can change Workers, so that is normally the whole space. It applies to every
 * Worker. Each Worker also gets a reason per required dependency that is missing in the space;
 * a dependency that cannot be read gives none.
 *
 * It resolves the AlertZero parent feature rather than a tier, because the parent has no picks or
 * recommendations of its own, so a tier whose picked model was deleted does not read as no model.
 * It must not pass `onlyReturnConfigured`: that mode returns only recommended models, which are
 * all EIS endpoints, so it would block every Worker on a cluster without EIS.
 *
 * Connector and saved-object read failures come back from `getForFeature` as an empty list and
 * read as no model. Only a missing plugin, or a uiSettings or client
 * failure, answers with no model reason.
 */
export const createGetWorkerBlockingReasons = (
  searchInferenceEndpoints: SearchInferenceEndpointsPluginStart | undefined,
  dependencyEvaluators: WorkerDependencyEvaluators,
  logger: Logger
): GetWorkerBlockingReasons => {
  const readModelReasons = async (request: KibanaRequest): Promise<WorkerBlockingReason[]> => {
    if (!searchInferenceEndpoints) {
      return [];
    }
    try {
      const { endpoints } = await searchInferenceEndpoints.endpoints.getForFeature(
        ALERTZERO_INFERENCE_PARENT_FEATURE_ID,
        request
      );
      return endpoints.length > 0 ? [] : ['no_model'];
    } catch (error) {
      logger.warn(
        `Failed to check whether the space has an AI model: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return [];
    }
  };

  // Throttles only the warning; results are never cached.
  const shouldWarn = createWarnThrottle();

  return (request, spaceId) => {
    const dependencies = createWorkerDependencyEvaluation({
      evaluators: dependencyEvaluators,
      spaceId,
      logger,
      shouldWarn,
    });
    let modelReasons: Promise<WorkerBlockingReason[]> | undefined;

    return async (workerId) => {
      modelReasons ??= readModelReasons(request);
      const [model, { missing }] = await Promise.all([
        modelReasons,
        dependencies.checkWorker(workerId),
      ]);
      return [...model, ...missing.map((id) => WORKER_DEPENDENCY_BLOCKING_REASON[id])];
    };
  };
};
