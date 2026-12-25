/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type TypeOf } from '@kbn/config-schema';
import type { CoreSetup, CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { AlertingServerStart, RulesClient } from '@kbn/alerting-plugin/server';
import type {
  ConcreteTaskInstance,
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
  SYNC_CHUNK_SIZE,
  addSyncCounts,
  createRulesReader,
  emptySyncCounts,
  readRulesByIds,
  syncRuleChunk,
  syncRuleSearchWalk,
  walkRules,
} from './rule_search_sync';

export const RULE_SEARCH_SYNC_TASK_TYPE = 'security:rule-search-sync';
const INTERVAL = '5m';
/** Longer than the budget, and shorter than the interval, so runs of one space do not overlap. */
const TIMEOUT = '2m';
const BUDGET_MS = 60_000;
/** Covers the time between the `updatedAt` stamp of a bulk edit and its write. */
const LOOKBACK_MS = 5 * 60_000;
const FULL_WALK_EVERY_MS = 24 * 60 * 60_000;
const MAX_FAILED_RULES = 100;
const ID_READ_CHUNK_SIZE = 10_000;
const MAX_BACKOFF_MS = 10 * 60_000;

export const ruleSearchSyncTaskId = (spaceId: string): string =>
  `${RULE_SEARCH_SYNC_TASK_TYPE}:${spaceId}`;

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
type FailedRuleState = RuleSearchSyncState['failed'][number];

interface StartServices {
  core: CoreStart;
  alerting: AlertingServerStart;
}

const iso = (time: number): string => new Date(time).toISOString();

const isFullWalkDue = (state: RuleSearchSyncState, now: number, indexCreated: boolean) => {
  const { lastFullWalkStartedAt, fullWalkRequestedAt, formatVersion } = state;
  return (
    indexCreated ||
    !lastFullWalkStartedAt ||
    formatVersion !== RULE_SEARCH_FORMAT_VERSION ||
    now - Date.parse(lastFullWalkStartedAt) >= FULL_WALK_EVERY_MS ||
    (fullWalkRequestedAt !== undefined && fullWalkRequestedAt > lastFullWalkStartedAt)
  );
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

const readAllRuleIds = async (rulesClient: RulesClient): Promise<string[]> => {
  const ids = new Set<string>();
  const readRules = createRulesReader(rulesClient, ['updatedAt']);
  for await (const { rules, failed } of walkRules(readRules, undefined, ID_READ_CHUNK_SIZE)) {
    rules.forEach(({ id }) => ids.add(id));
    failed.forEach(({ id }) => ids.add(id));
  }
  return [...ids];
};

const countRulesChangedAfter = async (rulesClient: RulesClient, time: number) => {
  const { total } = await rulesClient.find({
    options: {
      filter: enrichFilterWithRuleTypeMapping(`alert.attributes.updatedAt > "${iso(time)}"`),
      page: 1,
      perPage: 0,
    },
  });
  return total;
};

const mergeFailedRules = (
  kept: FailedRuleState[],
  tried: FailedRuleState[],
  failedNow: FailedRule[]
): FailedRuleState[] => {
  const attempts = new Map(tried.map(({ id, attempts: count }) => [id, count]));
  const merged = new Map(kept.map((rule) => [rule.id, rule]));
  for (const { id, error } of failedNow) {
    merged.set(id, {
      id,
      error,
      attempts: (attempts.get(id) ?? merged.get(id)?.attempts ?? 0) + 1,
    });
  }
  return [...merged.values()].slice(-MAX_FAILED_RULES);
};

/** A new index drops the position of the full walk. */
const fullWalkOfRun = (state: RuleSearchSyncState, startedAt: number, indexCreated: boolean) => {
  if (state.full && !indexCreated) {
    return state.full;
  }
  return isFullWalkDue(state, startedAt, indexCreated)
    ? { startedAt: iso(startedAt), rulesRead: 0 }
    : undefined;
};

const logRun = ({
  logger,
  spaceId,
  next,
  failedNow,
  catalog,
  changedDuringRun,
  runError,
}: {
  logger: Logger;
  spaceId: string;
  next: RuleSearchSyncState;
  failedNow: FailedRule[];
  catalog?: SyncPrebuiltRuleSearchResult;
  changedDuringRun: number;
  runError?: Error;
}) => {
  const failedCount = new Set(failedNow.map(({ id }) => id)).size;
  const { lastRun, resume, full } = next;
  logger.debug(
    `AI search sync of space [${spaceId}]: ${JSON.stringify({
      ...lastRun,
      catalog,
      failed: failedCount,
      changedDuringRun,
      resume,
      full,
    })}`
  );
  if (runError) {
    logger.warn(`AI search sync of space [${spaceId}] stopped on an error: ${runError.message}`);
  } else if (failedCount > 0) {
    logger.warn(
      `AI search sync of space [${spaceId}]: ${failedCount} rules failed, first: ${failedNow[0].error}`
    );
  }
};

const nextRunAt = (
  { resume, full, errors }: RuleSearchSyncState,
  changedDuringRun: number,
  catalogPending: boolean,
  runError?: Error
): Date | undefined => {
  if (runError) {
    return new Date(Date.now() + Math.min(30_000 * 2 ** (errors - 1), MAX_BACKOFF_MS));
  }
  const workLeft =
    resume !== undefined || full !== undefined || changedDuringRun > 0 || catalogPending;
  return workLeft ? new Date() : undefined;
};

const runRuleSearchSync = async ({
  state,
  fakeRequest,
  signal,
  services: { core, alerting },
  logger,
}: {
  state: RuleSearchSyncState;
  fakeRequest: KibanaRequest;
  signal: AbortSignal;
  services: StartServices;
  logger: Logger;
}) => {
  const startedAt = Date.now();
  const deadline = startedAt + BUDGET_MS;
  const { spaceId } = fakeRequest;
  const esClient = core.elasticsearch.client.asInternalUser;

  if (!(await spaceExists(core, spaceId))) {
    await deleteRuleSearchDocumentsNotIn(esClient, spaceId, []);
    logger.debug(`AI search sync of space [${spaceId}] stopped: the space does not exist`);
    return { state, shouldDeleteTask: true };
  }

  const next: Writable<RuleSearchSyncState> = { ...state };
  let counts = emptySyncCounts();
  const failedNow: FailedRule[] = [];
  let tried: FailedRuleState[] = [];
  let deleted = 0;
  let changedDuringRun = 0;
  let catalog: SyncPrebuiltRuleSearchResult | undefined;
  let runError: Error | undefined;

  const addWalk = ({ counts: walkCounts, failed, error }: SyncWalkResult) => {
    counts = addSyncCounts(counts, walkCounts);
    failedNow.push(...failed);
    if (error) {
      throw error;
    }
  };
  const isOverBudget = () => signal.aborted || Date.now() >= deadline;

  try {
    const indexCreated = await ensureRuleSearchIndex(esClient);
    next.catalogSyncComplete = !indexCreated && state.catalogSyncComplete;
    const rulesClient = await alerting.getRulesClientWithRequest(fakeRequest);
    const readRules = createRulesReader(rulesClient);
    const walk = (start: WalkPosition | undefined) =>
      syncRuleSearchWalk({ esClient, spaceId, readRules, start, deadline, signal });

    tried = state.failed.slice(0, SYNC_CHUNK_SIZE);
    next.failed = state.failed.slice(SYNC_CHUNK_SIZE);
    if (tried.length > 0) {
      const { rules, failed } = await readRulesByIds(
        rulesClient,
        tried.map(({ id }) => id)
      );
      const result = await syncRuleChunk({ esClient, spaceId, rules, signal });
      counts = addSyncCounts(counts, result.counts);
      failedNow.push(...failed, ...result.failed);
    }

    if (state.since) {
      const result = await walk(state.resume ?? { updatedAt: state.since });
      next.resume = result.position;
      if (!result.position && !result.error) {
        next.since = iso(startedAt - LOOKBACK_MS);
      }
      addWalk(result);
    }

    const full = fullWalkOfRun(state, startedAt, indexCreated);
    if (full && !isOverBudget()) {
      const result = await walk(full.position);
      next.full = {
        ...full,
        position: result.position,
        rulesRead: full.rulesRead + result.counts.read,
      };
      addWalk(result);
      if (!result.position) {
        deleted = await deleteRuleSearchDocumentsNotIn(
          esClient,
          spaceId,
          await readAllRuleIds(rulesClient)
        );
        next.full = undefined;
        next.lastFullWalkStartedAt = full.startedAt;
        next.formatVersion = RULE_SEARCH_FORMAT_VERSION;
        next.firstSyncComplete = true;
        next.since ??= iso(Date.parse(full.startedAt) - LOOKBACK_MS);
      }
    } else if (full) {
      next.full = full;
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

    changedDuringRun = await countRulesChangedAfter(rulesClient, startedAt);
  } catch (error) {
    runError = error;
  }

  next.failed = mergeFailedRules(next.failed, tried, failedNow);
  next.errors = runError ? state.errors + 1 : 0;
  next.lastRun = {
    startedAt: iso(startedAt),
    durationMs: Date.now() - startedAt,
    ...counts,
    deleted,
    error: runError?.message,
  };

  logRun({ logger, spaceId, next, failedNow, catalog, changedDuringRun, runError });
  const runAt = nextRunAt(next, changedDuringRun, catalog?.catalogHash === undefined, runError);
  return { state: next, ...(runAt ? { runAt } : {}) };
};

export const registerRuleSearchSyncTask = ({
  taskManager,
  getStartServices,
  logger,
}: {
  taskManager: TaskManagerSetupContract;
  getStartServices: CoreSetup<StartPlugins>['getStartServices'];
  logger: Logger;
}): void => {
  taskManager.registerTaskDefinitions({
    [RULE_SEARCH_SYNC_TASK_TYPE]: {
      title: 'Security Solution - AI search sync of detection rules',
      timeout: TIMEOUT,
      stateSchemaByVersion,
      createTaskRunner: ({ taskInstance, fakeRequest, signal }) => ({
        run: async () => {
          if (!fakeRequest) {
            throw new Error('The AI search sync task has no API key. Turn AI search on again.');
          }
          const [core, { alerting }] = await getStartServices();
          return runRuleSearchSync({
            state: taskInstance.state as RuleSearchSyncState,
            fakeRequest,
            signal,
            services: { core, alerting },
            logger,
          });
        },
      }),
    },
  });
};

/** The runs use an API key of the request. */
export const scheduleRuleSearchSyncTask = async (
  taskManager: TaskManagerStartContract,
  request: KibanaRequest
): Promise<void> => {
  await taskManager.ensureScheduled(
    {
      id: ruleSearchSyncTaskId(request.spaceId),
      taskType: RULE_SEARCH_SYNC_TASK_TYPE,
      schedule: { interval: INTERVAL },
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
