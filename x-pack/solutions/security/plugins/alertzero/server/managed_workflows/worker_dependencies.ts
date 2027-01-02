/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, Logger } from '@kbn/core/server';
import { SPACES_EXTENSION_ID } from '@kbn/core-saved-objects-server';
import type { FleetStartContract } from '@kbn/fleet-plugin/server';
import { CONTEXT_ENGINE_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';
import {
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
  SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID,
  type WorkerBlockingReason,
} from '@kbn/alertzero-common';
import type { RegisteredWorkerId } from './worker_registry';

/** A thing a Worker needs in its space before it can usefully run. */
export type WorkerDependencyId = 'context_engine' | 'elastic_defend';

/** `unknown` (a failed read, or the answering plugin is absent) never blocks and never turns a Worker off. */
export type WorkerDependencyStatus = 'satisfied' | 'missing' | 'unknown';

/** Evaluates one dependency in one space, with internal clients so every caller gets the same answer. */
export type WorkerDependencyEvaluator = (spaceId: string) => Promise<WorkerDependencyStatus>;

export type WorkerDependencyEvaluators = Record<WorkerDependencyId, WorkerDependencyEvaluator>;

/**
 * The dependencies each Worker requires; a Worker absent here requires nothing. Adding an entry
 * for an existing Worker turns it off on its next run wherever the dependency is missing.
 */
export const WORKER_REQUIRED_DEPENDENCIES: Partial<
  Record<RegisteredWorkerId, readonly WorkerDependencyId[]>
> = {
  [SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID]: ['context_engine'],
  [SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID]: ['context_engine', 'elastic_defend'],
};

/** The blocking reason a missing dependency produces. */
export const WORKER_DEPENDENCY_BLOCKING_REASON: Record<WorkerDependencyId, WorkerBlockingReason> = {
  context_engine: 'context_engine_disabled',
  elastic_defend: 'elastic_defend_missing',
};

export const getRequiredDependencies = (workerId: string): readonly WorkerDependencyId[] =>
  WORKER_REQUIRED_DEPENDENCIES[workerId as RegisteredWorkerId] ?? [];

const ENDPOINT_PACKAGE_POLICY_KUERY = 'ingest-package-policies.package.name:endpoint';

interface CreateWorkerDependencyEvaluatorsOptions {
  /** Read lazily: clients only exist after `start`. */
  getCoreStart: () => CoreStart;
  getFleet: () => FleetStartContract | undefined;
}

export const createWorkerDependencyEvaluators = ({
  getCoreStart,
  getFleet,
}: CreateWorkerDependencyEvaluatorsOptions): WorkerDependencyEvaluators => ({
  context_engine: async (spaceId) => {
    const { savedObjects, uiSettings } = getCoreStart();
    const soClient = savedObjects.getUnsafeInternalClient().asScopedToNamespace(spaceId);
    const enabled = await uiSettings
      .asScopedToClient(soClient)
      .get<boolean>(CONTEXT_ENGINE_ENABLED_SETTING_ID);
    return enabled ? 'satisfied' : 'missing';
  },
  elastic_defend: async (spaceId) => {
    const fleet = getFleet();
    if (!fleet) {
      return 'unknown';
    }
    // Without the Spaces extension Fleet's `spaceId` is used as `namespaces` as is. With it, a
    // credential-less internal client resolves `namespaces` through a user privilege check
    // (`_has_privileges`) that fails.
    const soClient = getCoreStart().savedObjects.getUnsafeInternalClient({
      excludedExtensions: [SPACES_EXTENSION_ID],
    });
    const { total } = await fleet.packagePolicyService.list(soClient, {
      kuery: ENDPOINT_PACKAGE_POLICY_KUERY,
      perPage: 1,
      spaceId,
    });
    return total > 0 ? 'satisfied' : 'missing';
  },
});

/** Answers whether a warning for `key` may be logged now. `size` is the number of keys held. */
export interface WarnThrottle {
  (key: string): boolean;
  readonly size: number;
}

const DEFAULT_WARN_INTERVAL_MS = 5 * 60 * 1000;
const DEFAULT_WARN_MAX_KEYS = 1000;

/**
 * Allows one warning per key per `intervalMs`. Only the log line is throttled, never a result.
 * Memory is bounded: expired keys are dropped on each call and at most `maxKeys` are kept.
 */
export const createWarnThrottle = (
  intervalMs = DEFAULT_WARN_INTERVAL_MS,
  now: () => number = Date.now,
  maxKeys = DEFAULT_WARN_MAX_KEYS
): WarnThrottle => {
  // Insertion order is the order of the last warning.
  const lastWarnedAt = new Map<string, number>();
  const shouldWarn = (key: string): boolean => {
    const current = now();
    for (const [oldestKey, warnedAt] of lastWarnedAt) {
      if (current - warnedAt < intervalMs) break;
      lastWarnedAt.delete(oldestKey);
    }
    if (lastWarnedAt.has(key)) {
      return false;
    }
    lastWarnedAt.set(key, current);
    if (lastWarnedAt.size > maxKeys) {
      const [oldestKey] = lastWarnedAt.keys();
      lastWarnedAt.delete(oldestKey);
    }
    return true;
  };
  return Object.defineProperty(shouldWarn, 'size', {
    get: () => lastWarnedAt.size,
  }) as WarnThrottle;
};

export interface WorkerDependencyCheck {
  /** Dependencies definitely missing. */
  missing: WorkerDependencyId[];
  /** Dependencies that could not be read. Logged, never reported as missing. */
  unknown: WorkerDependencyId[];
}

/** Evaluates the dependencies in one space for the lifetime of one list read or one run. */
export interface WorkerDependencyEvaluation {
  evaluate: (id: WorkerDependencyId) => Promise<WorkerDependencyStatus>;
  checkWorker: (workerId: string) => Promise<WorkerDependencyCheck>;
}

/** Per-call memo: each evaluator runs at most once for `spaceId`, nothing outlives the returned object. */
export const createWorkerDependencyEvaluation = ({
  evaluators,
  spaceId,
  logger,
  shouldWarn,
}: {
  evaluators: WorkerDependencyEvaluators;
  spaceId: string;
  logger: Logger;
  /** Shared log throttle. It never affects a result. */
  shouldWarn?: WarnThrottle;
}): WorkerDependencyEvaluation => {
  const results = new Map<WorkerDependencyId, Promise<WorkerDependencyStatus>>();

  const prefix = (id: WorkerDependencyId) => `Worker dependency "${id}" in space "${spaceId}"`;

  const warn = (id: WorkerDependencyId, message: string) => {
    if (!shouldWarn || shouldWarn(`${id}:${spaceId}`)) {
      logger.warn(message);
    }
  };

  const evaluate = (id: WorkerDependencyId): Promise<WorkerDependencyStatus> => {
    const existing = results.get(id);
    if (existing) {
      return existing;
    }
    const result = evaluators[id](spaceId).then(
      (status) => {
        if (status === 'unknown') {
          warn(id, `${prefix(id)} could not be determined, so it does not block`);
        }
        return status;
      },
      (error): WorkerDependencyStatus => {
        warn(
          id,
          `${prefix(id)} failed to evaluate: ${error instanceof Error ? error.message : error}`
        );
        return 'unknown';
      }
    );
    results.set(id, result);
    return result;
  };

  const checkWorker = async (workerId: string): Promise<WorkerDependencyCheck> => {
    const required = getRequiredDependencies(workerId);
    const statuses = await Promise.all(required.map(evaluate));
    return {
      missing: required.filter((_, index) => statuses[index] === 'missing'),
      unknown: required.filter((_, index) => statuses[index] === 'unknown'),
    };
  };

  return { evaluate, checkWorker };
};
