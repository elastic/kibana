/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type TypeOf } from '@kbn/config-schema';
import type { CoreSetup, CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { RulesClient } from '@kbn/alerting-plugin/server';
import type {
  ConcreteTaskInstance,
  RunContext,
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { TaskAlreadyRunningError, TaskStatus } from '@kbn/task-manager-plugin/server';
import type { Writable } from '@kbn/utility-types';
import type { StartPlugins } from '../../../../../../plugin_contract';
import { enrichFilterWithRuleTypeMapping } from '../enrich_filter_with_rule_type_mappings';
import { createPrebuiltRuleAssetsClient } from '../../../../prebuilt_rules/logic/rule_assets/prebuilt_rule_assets_client';
import {
  syncPrebuiltRuleSearch,
  type SyncPrebuiltRuleSearchResult,
} from './prebuilt_rule_search_sync';
import { RULE_SEARCH_FORMAT_VERSION } from './rule_search_document';
import { deleteRuleSearchDocumentsNotIn, ensureRuleSearchIndex } from './rule_search_index';
import type { FailedRule, SyncWalkResult, WalkPosition } from './rule_search_sync';
import {
  addSyncCounts,
  createRulesReader,
  emptySyncCounts,
  readRulesByIds,
  syncRuleChunk,
  syncRuleSearchWalk,
  walkRules,
} from './rule_search_sync';

export const RULE_SEARCH_SYNC_TASK_TYPE = 'security:rule-search-sync';
const BUDGET_MS = 60_000;
/** Covers the time between the `updatedAt` stamp of a bulk edit and its write. */
const LOOKBACK_MS = 5 * 60_000;
const FULL_WALK_EVERY_MS = 24 * 60 * 60_000;
const MAX_FAILED_RULES = 100;
const ID_READ_CHUNK_SIZE = 10_000;
const MAX_BACKOFF_MS = 10 * 60_000;

const positionSchema = schema.object({
  updatedAt: schema.string(),
  exclusive: schema.maybe(schema.boolean()),
});

/**
 * WARNING: Do not modify the existing versioned schema(s) below, instead define a new version (ex: 2, 3, 4).
 * This is required to support zero-downtime upgrades and rollbacks. See https://github.com/elastic/kibana/issues/155764.
 */
const stateSchemaV1 = schema.object({
  since: schema.maybe(schema.string()),
  resume: schema.maybe(positionSchema),
  full: schema.maybe(
    schema.object({
      startedAt: schema.string(),
      position: schema.maybe(positionSchema),
      rulesRead: schema.number(),
    })
  ),
  lastFullWalkStartedAt: schema.maybe(schema.string()),
  /** Set by "sync now". A full walk starts when it is later than the start of the last one. */
  fullWalkRequestedAt: schema.maybe(schema.string()),
  formatVersion: schema.maybe(schema.number()),
  firstSyncComplete: schema.boolean(),
  failed: schema.arrayOf(
    schema.object({ id: schema.string(), error: schema.string(), attempts: schema.number() })
  ),
  errors: schema.number(),
  lastRun: schema.maybe(
    schema.object({
      startedAt: schema.string(),
      durationMs: schema.number(),
      read: schema.number(),
      skipped: schema.number(),
      timeUpdated: schema.number(),
      written: schema.number(),
      modelCalls: schema.number(),
      deleted: schema.number(),
      error: schema.maybe(schema.string()),
    })
  ),
});

export const stateSchemaByVersion = {
  1: {
    up: (state: Record<string, unknown>) => ({
      failed: [],
      errors: 0,
      firstSyncComplete: false,
      ...state,
    }),
    schema: stateSchemaV1,
  },
  2: {
    up: (state: Record<string, unknown>) => ({ catalogSyncComplete: false, ...state }),
    schema: stateSchemaV1.extends({
      catalogSyncComplete: schema.boolean(),
      catalogHash: schema.maybe(schema.string()),
    }),
  },
};

export type RuleSearchSyncState = TypeOf<(typeof stateSchemaByVersion)[2]['schema']>;
type GetStartServices = CoreSetup<StartPlugins>['getStartServices'];

const iso = (time: number): string => new Date(time).toISOString();

const fullWalkOfRun = (state: RuleSearchSyncState, startedAt: number, indexCreated: boolean) => {
  const { full, lastFullWalkStartedAt, fullWalkRequestedAt, formatVersion } = state;
  if (full && !indexCreated) {
    return full;
  }
  const due =
    indexCreated ||
    !lastFullWalkStartedAt ||
    formatVersion !== RULE_SEARCH_FORMAT_VERSION ||
    startedAt - Date.parse(lastFullWalkStartedAt) >= FULL_WALK_EVERY_MS ||
    (fullWalkRequestedAt !== undefined && fullWalkRequestedAt > lastFullWalkStartedAt);
  return due ? { startedAt: iso(startedAt), rulesRead: 0 } : undefined;
};

const spaceExists = async (core: CoreStart, spaceId: string): Promise<boolean> => {
  try {
    await core.savedObjects.createInternalRepository(['space']).get('space', spaceId);
    return true;
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      return false;
    }
    throw error;
  }
};

const readAllRuleIds = async (rulesClient: RulesClient, signal: AbortSignal): Promise<string[]> => {
  const ids = new Set<string>();
  const readRules = createRulesReader(rulesClient, ['updatedAt']);
  for await (const { rules, failed } of walkRules(readRules, undefined, ID_READ_CHUNK_SIZE)) {
    signal.throwIfAborted();
    rules.forEach(({ id }) => ids.add(id));
    failed.forEach(({ id }) => ids.add(id));
  }
  return [...ids];
};

const resumeOfRun = ({ resume, since }: RuleSearchSyncState): WalkPosition | undefined =>
  resume ?? (since ? { updatedAt: since } : undefined);

const nextRunAt = (
  { resume, full, errors }: RuleSearchSyncState,
  changedDuringRun: number,
  catalogPending: boolean
): Date | undefined => {
  if (errors > 0) {
    return new Date(Date.now() + Math.min(30_000 * 2 ** (errors - 1), MAX_BACKOFF_MS));
  }
  const workLeft =
    resume !== undefined || full !== undefined || changedDuringRun > 0 || catalogPending;
  return workLeft ? new Date() : undefined;
};

const runRuleSearchSync = async (
  { taskInstance, fakeRequest, signal }: RunContext,
  getStartServices: GetStartServices,
  logger: Logger
) => {
  if (!fakeRequest) {
    throw new Error('The AI search sync task has no API key. Turn AI search on again.');
  }
  const [core, { alerting }] = await getStartServices();
  const state = taskInstance.state as RuleSearchSyncState;
  const startedAt = Date.now();
  const deadline = startedAt + BUDGET_MS;
  const { spaceId } = fakeRequest;
  const esClient = core.elasticsearch.client.asInternalUser;
  const logPrefix = `AI search sync of space [${spaceId}]`;

  const next: Writable<RuleSearchSyncState> = { ...state, errors: 0 };
  let counts = emptySyncCounts();
  const failedNow: FailedRule[] = [];
  let deleted = 0;
  let changedDuringRun = 0;
  let catalog: SyncPrebuiltRuleSearchResult | undefined;
  let runError: Error | undefined;

  const addResult = ({ counts: walkCounts, failed, error }: SyncWalkResult) => {
    counts = addSyncCounts(counts, walkCounts);
    failedNow.push(...failed);
    if (error) {
      throw error;
    }
  };

  try {
    if (!(await spaceExists(core, spaceId))) {
      await deleteRuleSearchDocumentsNotIn(esClient, spaceId, []);
      logger.debug(`${logPrefix} stopped: the space does not exist`);
      return { state, shouldDeleteTask: true };
    }

    const indexCreated = await ensureRuleSearchIndex(esClient);
    next.catalogSyncComplete = !indexCreated && state.catalogSyncComplete;
    const rulesClient = await alerting.getRulesClientWithRequest(fakeRequest);
    const readRules = createRulesReader(rulesClient);
    const full = fullWalkOfRun(state, startedAt, indexCreated);
    next.full = full;
    next.resume = resumeOfRun(state);
    const walk = (start: WalkPosition | undefined) =>
      syncRuleSearchWalk({ esClient, spaceId, readRules, start, deadline, signal });

    if (state.failed.length > 0) {
      const { rules, failed } = await readRulesByIds(
        rulesClient,
        state.failed.map(({ id }) => id)
      );
      const result = await syncRuleChunk({ esClient, spaceId, rules, signal });
      next.failed = [];
      failedNow.push(...failed);
      addResult(result);
    }

    if (next.resume && Date.now() < deadline) {
      const result = await walk(next.resume);
      next.resume = result.position;
      addResult(result);
      if (!result.position) {
        next.since = iso(startedAt - LOOKBACK_MS);
      }
    }

    if (full && Date.now() < deadline) {
      const result = await walk(full.position);
      next.full = {
        ...full,
        position: result.position,
        rulesRead: full.rulesRead + result.counts.read,
      };
      addResult(result);
      if (!result.position) {
        deleted = await deleteRuleSearchDocumentsNotIn(
          esClient,
          spaceId,
          await readAllRuleIds(rulesClient, signal)
        );
        next.full = undefined;
        next.lastFullWalkStartedAt = full.startedAt;
        next.formatVersion = RULE_SEARCH_FORMAT_VERSION;
        next.firstSyncComplete = true;
        next.since ??= iso(Date.parse(full.startedAt) - LOOKBACK_MS);
      }
    }

    // A partial copy or a failed write must be compared again, even if Fleet rolls back.
    next.catalogHash = undefined;
    catalog = await syncPrebuiltRuleSearch({
      esClient,
      ruleAssetsClient: createPrebuiltRuleAssetsClient(
        core.savedObjects.getScopedClient(fakeRequest)
      ),
      previousHash: full ? undefined : state.catalogHash,
      deadline,
      signal,
    });
    next.catalogHash = catalog.catalogHash;
    next.catalogSyncComplete ||= catalog.catalogHash !== undefined;

    const { total } = await rulesClient.find({
      options: {
        filter: enrichFilterWithRuleTypeMapping(`alert.attributes.updatedAt > "${iso(startedAt)}"`),
        page: 1,
        perPage: 0,
      },
    });
    changedDuringRun = total;
  } catch (error) {
    runError = error;
  }

  const failures = new Map(failedNow.map((rule) => [rule.id, rule]));
  if (failures.size > 0) {
    const attempts = new Map(state.failed.map(({ id, attempts: count }) => [id, count]));
    next.failed = [...failures.values()].slice(-MAX_FAILED_RULES).map(({ id, error }) => ({
      id,
      error,
      attempts: (attempts.get(id) ?? 0) + 1,
    }));
  }
  next.lastRun = {
    startedAt: iso(startedAt),
    durationMs: Date.now() - startedAt,
    ...counts,
    deleted,
    error: runError?.message,
  };

  logger.debug(
    `${logPrefix}: ${JSON.stringify({
      ...next.lastRun,
      catalog,
      failed: failures.size,
      changedDuringRun,
      resume: next.resume,
      full: next.full,
    })}`
  );
  if (runError) {
    next.errors = state.errors + 1;
    logger.warn(`${logPrefix} stopped on an error: ${runError.message}`);
  } else if (failures.size > 0) {
    logger.warn(`${logPrefix}: ${failures.size} rules failed, first: ${failedNow[0].error}`);
  }
  return {
    state: next,
    runAt: nextRunAt(next, changedDuringRun, catalog?.catalogHash === undefined),
  };
};

export const registerRuleSearchSyncTask = ({
  taskManager,
  getStartServices,
  logger,
}: {
  taskManager: TaskManagerSetupContract;
  getStartServices: GetStartServices;
  logger: Logger;
}): void => {
  taskManager.registerTaskDefinitions({
    [RULE_SEARCH_SYNC_TASK_TYPE]: {
      title: 'Security Solution - AI search sync of detection rules',
      // Leave time after the run budget and finish before the next scheduled run.
      timeout: '2m',
      stateSchemaByVersion,
      createTaskRunner: (context) => ({
        run: () => runRuleSearchSync(context, getStartServices, logger),
      }),
    },
  });
};

export const ruleSearchSyncTaskId = (spaceId: string): string =>
  `${RULE_SEARCH_SYNC_TASK_TYPE}:${spaceId}`;

export const scheduleRuleSearchSyncTask = async (
  taskManager: TaskManagerStartContract,
  request: KibanaRequest
): Promise<void> => {
  await taskManager.ensureScheduled(
    {
      id: ruleSearchSyncTaskId(request.spaceId),
      taskType: RULE_SEARCH_SYNC_TASK_TYPE,
      schedule: { interval: '5m' },
      params: {},
      state: stateSchemaByVersion[2].up(stateSchemaByVersion[1].up({})),
      scope: ['securitySolution'],
    },
    { request }
  );
};

/** A write of the task document during a run makes the final update of that run fail. */
export const isRuleSearchSyncTaskRunning = ({ status }: ConcreteTaskInstance): boolean =>
  status === TaskStatus.Running || status === TaskStatus.Claiming;

/** Call it only when the task does not run. */
export const requestRuleSearchFullSync = async (
  taskManager: TaskManagerStartContract,
  request: KibanaRequest
): Promise<void> => {
  const id = ruleSearchSyncTaskId(request.spaceId);
  const fullWalkRequestedAt = new Date().toISOString();
  const { errors } = await taskManager.bulkUpdateState(
    [id],
    (state) => ({ ...state, fullWalkRequestedAt }),
    { request, regenerateApiKey: true }
  );
  if (errors.length > 0) {
    throw new Error(`Could not update the AI search sync task: ${errors[0].error.message}`);
  }
  try {
    await taskManager.runSoon(id, { requestImmediateClaim: true });
  } catch (error) {
    // A run claimed after the state write reads the new state.
    if (!(error instanceof TaskAlreadyRunningError)) {
      throw error;
    }
  }
};
