/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Basic operation of this task claimer:
// - search for candidate tasks to run, more than we actually can run
// - initial search returns a slimmer task document for I/O efficiency (no params, state or
//   API keys), so candidates are TaskClaimCandidate rather than ConcreteTaskInstance
// - for each task found, do an mget to get the current seq_no and primary_term
// - if the mget result doesn't match the search result, the task is stale
// - from the non-stale search results, return as many as we can run based on available
//   capacity and the cost of each task type to run
// - the tasks we successfully claim are then hydrated into full task documents with a bulkGet

import type { Logger } from 'elastic-apm-node';
import apm from 'elastic-apm-node';
import { withActiveSpan } from '@kbn/tracing-utils';
import type { Subject } from 'rxjs';
import { createWrappedLogger } from '../lib/wrapped_logger';

import { sharedConcurrencyTaskTypes, type TaskTypeDictionary } from '../task_type_dictionary';
import type { TaskClaimerOpts, ClaimOwnershipResult } from '.';
import { getEmptyClaimOwnershipResult, getExcludedTaskTypes } from '.';
import type {
  ConcreteTaskInstance,
  ConcreteTaskInstanceVersion,
  PartialConcreteTaskInstance,
  TaskClaimCandidate,
} from '../task';
import { TaskStatus, TaskCost, TaskPriority } from '../task';
import { TASK_MANAGER_TRANSACTION_TYPE } from '../task_running';
import { TASK_MANAGER_MARK_AS_CLAIMED } from '../queries/task_claiming';
import type { TaskClaim } from '../task_events';
import { asTaskClaimEvent, startTaskTimer } from '../task_events';
import { shouldBeOneOf, mustBeAllOf, filterDownBy, matchesClauses } from '../queries/query_clauses';

import {
  IdleTaskWithExpiredRunAt,
  InactiveTasks,
  RunningOrClaimingTaskWithExpiredRetryAt,
  getClaimSort,
  EnabledTask,
  OneOfTaskTypes,
  RecognizedTask,
  tasksWithPartitions,
} from '../queries/mark_available_tasks_as_claimed';

import type { TaskStore, SearchOpts } from '../task_store';
import {
  CLAIM_CANDIDATE_SOURCE_EXCLUDES,
  CLAIM_HEADS_AGG,
  CLAIM_HEADS_BY_TYPE_AGG,
} from '../task_store';
import { isOk, asOk } from '../lib/result_type';
import { isUnreadableTaskError } from '../lib/errors';
import { selectTasksByCapacity } from './lib/task_selector_by_capacity';
import { selectTasksFairly } from './lib/select_tasks_fairly';
import type { ClaimGroupResolver } from './lib/claim_groups';
import { getTaskCost } from './lib/get_task_cost';
import type { TaskPartitioner } from '../lib/task_partitioner';
import { getRetryAt } from '../lib/get_retry_at';

interface OwnershipClaimingOpts {
  claimOwnershipUntil: Date;
  size: number;
  taskTypes: Set<string>;
  getCapacity: (taskType?: string | undefined) => number;
  excludedTaskTypePatterns: string[];
  taskStore: TaskStore;
  events$: Subject<TaskClaim>;
  definitions: TaskTypeDictionary;
  taskMaxAttempts: Record<string, number>;
  taskPartitioner: TaskPartitioner;
  logger: Logger;
  // PoC: also fetch the next due tasks of every unlimited task type, this many per type
  headsPerType?: number;
  // PoC: resolves task types into claim fairness feature groups, required for 'group_share'
  claimGroupResolver?: ClaimGroupResolver;
  // PoC: when true, fetch one search per feature group instead of a single unlimited-types
  // search. Only meaningful for claimFairness 'group_share'.
  groupShareContended?: boolean;
}

const SIZE_MULTIPLIER_FOR_TASK_FETCH = 4;

// PoC: number of slots handed out on this node, so type_guarantee_capped can alternate
let fairnessSlotCounter = 0;
// heads per type fetched in the guarantee modes: the head plus one spare in case it is stale
const GUARANTEE_HEADS_PER_TYPE = 2;

// PoC: per-node 'group_share' contention state. A node starts (and normally stays) with a
// single unlimited-types search, same as today. It switches to one search per feature group
// only once that single search comes back with a full page, since that's the only signal
// that a group's backlog might be hiding another group's due work. It switches back once the
// per-group searches would have fit in one page for GROUP_SHARE_CONTENDED_EXIT_CYCLES in a
// row, so a brief spike doesn't thrash the claim strategy every other cycle.
let groupShareContended = false;
let groupShareContendedExitStreak = 0;
const GROUP_SHARE_CONTENDED_EXIT_CYCLES = 3;

export async function claimAvailableTasksMget(
  opts: TaskClaimerOpts
): Promise<ClaimOwnershipResult> {
  return withActiveSpan(
    'mark-task-as-claimed',
    {
      attributes: { 'transaction.type': TASK_MANAGER_TRANSACTION_TYPE },
      // Make sure that this is a parent transaction (not a child of any other ongoing transaction)
      root: true,
    },
    async () => {
      const apmTrans = apm.startTransaction(
        TASK_MANAGER_MARK_AS_CLAIMED,
        TASK_MANAGER_TRANSACTION_TYPE
      );

      try {
        const result = await claimAvailableTasks(opts);
        apmTrans.end('success');
        return result;
      } catch (err) {
        apmTrans.end('failure');
        throw err;
      }
    }
  );
}

async function claimAvailableTasks(opts: TaskClaimerOpts): Promise<ClaimOwnershipResult> {
  const { getCapacity, claimOwnershipUntil, batches, events$, taskStore, taskPartitioner } = opts;
  const { definitions, excludedTaskTypes, taskMaxAttempts, claimFairness } = opts;
  const logger = createWrappedLogger({ logger: opts.logger, tags: [claimAvailableTasksMget.name] });
  const initialCapacity = getCapacity();
  const stopTaskTimer = startTaskTimer();
  const isGroupShare = claimFairness === 'group_share';
  // the size of the main claim search, and of each per-group search while contended: enough
  // to accommodate the possibility of retrieving all tasks with the smallest cost, with a
  // size multiplier to account for possible conflicts
  const claimSearchPageSize = initialCapacity * TaskCost.Tiny * SIZE_MULTIPLIER_FOR_TASK_FETCH;

  // get a list of candidate tasks to claim, with their version info
  const { docs, versionMap, typesWithDueTasks, groupShare } = await searchAvailableTasks({
    definitions,
    taskTypes: new Set(definitions.getAllTypes()),
    excludedTaskTypePatterns: excludedTaskTypes,
    taskStore,
    events$,
    claimOwnershipUntil,
    getCapacity,
    size: claimSearchPageSize,
    taskMaxAttempts,
    taskPartitioner,
    logger,
    headsPerType:
      !claimFairness || isGroupShare
        ? undefined
        : claimFairness === 'type_equal_share'
          ? initialCapacity
          : GUARANTEE_HEADS_PER_TYPE,
    claimGroupResolver: opts.claimGroupResolver,
    groupShareContended: isGroupShare && groupShareContended,
  });

  // PoC: update the per-node contention state for the next claim cycle. See the
  // groupShareContended module doc above for the enter/exit rule.
  if (isGroupShare && groupShare) {
    if (groupShare.usedPerGroupSearches) {
      if (groupShare.hitCount < groupShare.pageSize) {
        groupShareContendedExitStreak++;
        if (groupShareContendedExitStreak >= GROUP_SHARE_CONTENDED_EXIT_CYCLES) {
          groupShareContended = false;
          groupShareContendedExitStreak = 0;
        }
      } else {
        groupShareContendedExitStreak = 0;
      }
    } else if (groupShare.hitCount >= groupShare.pageSize) {
      groupShareContended = true;
      groupShareContendedExitStreak = 0;
    }
  }

  if (docs.length === 0)
    return {
      ...getEmptyClaimOwnershipResult(),
      timing: stopTaskTimer(),
    };

  // use mget to get the latest version of each task
  const docLatestVersions = await taskStore.getDocVersions(docs.map((doc) => `task:${doc.id}`));

  // filter out stale and missing tasks
  const currentTasks: TaskClaimCandidate[] = [];
  const staleTasks: TaskClaimCandidate[] = [];
  const missingTasks: TaskClaimCandidate[] = [];

  for (const searchDoc of docs) {
    const searchVersion = versionMap.get(searchDoc.id);
    const latestVersion = docLatestVersions.get(`task:${searchDoc.id}`);
    if (!searchVersion || !latestVersion) {
      missingTasks.push(searchDoc);
      continue;
    }

    if (
      searchVersion.seqNo === latestVersion.seqNo &&
      searchVersion.primaryTerm === latestVersion.primaryTerm
    ) {
      currentTasks.push(searchDoc);
      continue;
    } else {
      staleTasks.push(searchDoc);
      continue;
    }
  }

  // apply limited concurrency limits (TODO: can currently starve other tasks)
  const candidateTasks = selectTasksByCapacity({ definitions, tasks: currentTasks, batches });

  // apply capacity constraint to candidate tasks
  const tasksToRun: TaskClaimCandidate[] = [];
  const leftOverTasks: TaskClaimCandidate[] = [];
  const tasksWithMalformedData: TaskClaimCandidate[] = [];

  let reorderedSlots = 0;
  if (claimFairness) {
    const fair = selectTasksFairly({
      mode: claimFairness,
      tasks: candidateTasks,
      capacity: initialCapacity,
      getCost: (task) => getTaskCost(task, definitions),
      getPriority: (task) =>
        task.priority ?? definitions.get(task.taskType)?.priority ?? TaskPriority.Standard,
      getUsedCapacityByType: opts.getUsedCapacityByType ?? (() => 0),
      getGroup: opts.claimGroupResolver
        ? (taskType: string) => opts.claimGroupResolver!.getGroup(taskType)
        : undefined,
      getUsedCapacityByGroup: opts.getUsedCapacityByGroup ?? (() => 0),
      slotCounter: fairnessSlotCounter,
    });
    fairnessSlotCounter = fair.slotCounter;
    reorderedSlots = fair.reorderedSlots;
    tasksToRun.push(...fair.selected);
    leftOverTasks.push(...fair.leftOver);
  } else {
    let capacityAccumulator = 0;
    for (const task of candidateTasks) {
      const taskCost = getTaskCost(task, definitions);
      if (capacityAccumulator + taskCost <= initialCapacity) {
        tasksToRun.push(task);
        capacityAccumulator += taskCost;
      } else {
        leftOverTasks.push(task);
        capacityAccumulator = initialCapacity;
      }
    }
  }

  // build the updated task objects we'll claim
  const now = new Date();
  const taskUpdates: PartialConcreteTaskInstance[] = [];
  for (const task of tasksToRun) {
    try {
      taskUpdates.push({
        id: task.id,
        version: task.version,
        scheduledAt:
          task.retryAt != null && new Date(task.retryAt).getTime() < Date.now()
            ? task.retryAt
            : task.runAt,
        status: TaskStatus.Running,
        startedAt: now,
        attempts: task.attempts + 1,
        retryAt: getRetryAt(task, definitions.get(task.taskType)) ?? null,
        ownerId: taskStore.taskManagerId,
      });
    } catch (error) {
      logger.error(
        `Error validating task schema ${task.id}:${task.taskType} during claim: ${JSON.stringify(
          error.message
        )}`
      );
      tasksWithMalformedData.push(task);
    }
  }

  // perform the task object updates, deal with errors
  const updatedTasks: Record<string, PartialConcreteTaskInstance> = {};
  let conflicts = 0;
  // tasks deleted after the version check have nothing left to claim,
  // so they're skipped like missingTasks instead of failing the claim cycle
  let deletedDuringClaim = 0;
  let bulkUpdateErrors = 0;
  let bulkGetErrors = 0;

  const updateResults = await taskStore.bulkPartialUpdate(taskUpdates);
  for (const updateResult of updateResults) {
    if (isOk(updateResult)) {
      updatedTasks[updateResult.value.id] = updateResult.value;
    } else {
      const { id, type, error, status } = updateResult.error;

      // check for 409 conflict errors
      if (status === 409) {
        conflicts++;
      } else if (status === 404 && 'type' in error && error.type === 'document_missing_exception') {
        deletedDuringClaim++;
      } else {
        logger.error(`Error updating task ${id}:${type} during claim: ${JSON.stringify(error)}`);
        bulkUpdateErrors++;
      }
    }
  }

  // perform an mget to get the full task instance for claiming
  const unreadableTasks: PartialConcreteTaskInstance[] = [];
  const fullTasksToRun = (await taskStore.bulkGet(Object.keys(updatedTasks))).reduce<
    ConcreteTaskInstance[]
  >((acc, task) => {
    if (isOk(task) && task.value.version !== updatedTasks[task.value.id].version) {
      logger.warn(
        `Task ${task.value.id} was modified during the claiming phase, skipping until the next claiming cycle.`
      );
      conflicts++;
    } else if (isOk(task)) {
      acc.push(task.value);
    } else if (task.error.error.statusCode === 404) {
      deletedDuringClaim++;
    } else {
      const { id, type, error } = task.error;
      logger.error(`Error getting full task ${id}:${type} during claim: ${error.message}`);
      bulkGetErrors++;
      if (isUnreadableTaskError(error) && updatedTasks[id]) {
        unreadableTasks.push(updatedTasks[id]);
      }
    }
    return acc;
  }, []);

  await markUnreadableTasksAsFailed({ taskStore, tasks: unreadableTasks, logger });

  // TODO: need a better way to generate stats
  const missing = missingTasks.length + deletedDuringClaim;
  const message = `task claimer claimed: ${fullTasksToRun.length}; stale: ${staleTasks.length}; conflicts: ${conflicts}; missing: ${missing}; capacity reached: ${leftOverTasks.length}; updateErrors: ${bulkUpdateErrors}; getErrors: ${bulkGetErrors}; malformed data errors: ${tasksWithMalformedData.length}${
    claimFairness
      ? `; fairness: ${claimFairness}; types with due tasks: ${typesWithDueTasks}; reordered slots: ${reorderedSlots}`
      : ''
  }${
    isGroupShare
      ? `; group contention: ${groupShareContended ? 'yes' : 'no'}; group searches: ${
          groupShare?.searchCount ?? 1
        }`
      : ''
  }`;
  logger.debug(message);

  // build results
  const finalResult = {
    stats: {
      tasksUpdated: fullTasksToRun.length,
      tasksConflicted: conflicts,
      tasksClaimed: fullTasksToRun.length,
      tasksLeftUnclaimed: leftOverTasks.length,
      tasksErrors: bulkUpdateErrors + bulkGetErrors + tasksWithMalformedData.length,
      staleTasks: staleTasks.length,
    },
    docs: fullTasksToRun,
    timing: stopTaskTimer(),
  };

  for (const doc of fullTasksToRun) {
    events$.next(asTaskClaimEvent(doc.id, asOk(doc), finalResult.timing));
  }

  return finalResult;
}

interface MarkUnreadableTasksAsFailedOpts {
  taskStore: TaskStore;
  tasks: PartialConcreteTaskInstance[];
  logger: Logger;
}

// An unreadable task fails the same way on every claim, so it's taken out of the claim cycle
// instead of being left running until its retryAt.
async function markUnreadableTasksAsFailed({
  taskStore,
  tasks,
  logger,
}: MarkUnreadableTasksAsFailedOpts): Promise<void> {
  if (tasks.length === 0) return;

  try {
    const results = await taskStore.bulkPartialUpdate(
      tasks.map(({ id, version, attempts = 0 }) => ({
        id,
        version,
        status: TaskStatus.Failed,
        attempts: Math.max(attempts - 1, 0),
        startedAt: null,
        retryAt: null,
        ownerId: null,
      }))
    );
    for (const result of results) {
      if (!isOk(result)) {
        const { id, type, error } = result.error;
        logger.warn(
          `Error marking unreadable task ${id}:${type} as failed during claim: ${JSON.stringify(
            error
          )}`
        );
      }
    }
  } catch (e) {
    logger.warn(`Error marking unreadable tasks as failed during claim: ${e.message}`);
  }
}

interface SearchAvailableTasksResponse {
  docs: TaskClaimCandidate[];
  versionMap: Map<string, ConcreteTaskInstanceVersion>;
  typesWithDueTasks?: number;
  // PoC: present when claimFairness is 'group_share', used by the caller to update the
  // per-node contention state (see groupShareContended module doc above)
  groupShare?: {
    // whether this cycle fetched one search per group rather than a single unlimited search
    usedPerGroupSearches: boolean;
    // number of searches used for the unlimited-types portion of the claim (1 if a single
    // search, one per non-empty group if usedPerGroupSearches)
    searchCount: number;
    // combined hits across those searches
    hitCount: number;
    // the size each of those searches was capped at
    pageSize: number;
  };
}

let lastPartitionWarningLog: number | undefined;
export const NO_ASSIGNED_PARTITIONS_WARNING_INTERVAL = 60000;

async function searchAvailableTasks({
  definitions,
  taskTypes,
  excludedTaskTypePatterns,
  taskStore,
  getCapacity,
  size,
  taskPartitioner,
  logger,
  headsPerType,
  claimGroupResolver,
  groupShareContended: isGroupShareContended,
}: OwnershipClaimingOpts): Promise<SearchAvailableTasksResponse> {
  const excludedTaskTypes = new Set(getExcludedTaskTypes(definitions, excludedTaskTypePatterns));
  const claimPartitions = buildClaimPartitions({
    types: taskTypes,
    excludedTaskTypes,
    getCapacity,
    definitions,
  });
  const partitions = await taskPartitioner.getPartitions();
  if (
    partitions.length === 0 &&
    (lastPartitionWarningLog == null ||
      lastPartitionWarningLog <= Date.now() - NO_ASSIGNED_PARTITIONS_WARNING_INTERVAL)
  ) {
    logger.warn(
      `Background task node "${taskPartitioner.getPodName()}" has no assigned partitions, claiming against all partitions`
    );
    lastPartitionWarningLog = Date.now();
  }

  if (partitions.length !== 0 && lastPartitionWarningLog) {
    lastPartitionWarningLog = undefined;
    logger.info(
      `Background task node "${taskPartitioner.getPodName()}" now claiming with assigned partitions`
    );
  }

  const sort: NonNullable<SearchOpts['sort']> = getClaimSort(definitions);
  const searches: SearchOpts[] = [];

  // not handling removed types yet

  // index range in `searches` covering the unlimited-types portion of the claim search, used
  // afterwards to read back how many hits it returned (see groupShare below)
  let unlimitedSearchStart: number | undefined;
  let unlimitedSearchCount = 0;
  let usedPerGroupSearches = false;

  // add search(es) for unlimited types
  if (claimPartitions.unlimitedTypes.length > 0) {
    const buildUnlimitedQuery = (types: string[]) =>
      matchesClauses(
        mustBeAllOf(
          // Task must be enabled
          EnabledTask,
          // a task type that's not excluded (may be removed or not)
          OneOfTaskTypes('task.taskType', types),
          // Either a task with idle status and runAt <= now or
          // status running or claiming with a retryAt <= now.
          shouldBeOneOf(IdleTaskWithExpiredRunAt, RunningOrClaimingTaskWithExpiredRetryAt),
          // must have a status that isn't 'unrecognized'
          RecognizedTask
        ),
        filterDownBy(InactiveTasks),
        partitions.length ? tasksWithPartitions(partitions) : undefined
      );

    unlimitedSearchStart = searches.length;

    if (claimGroupResolver && isGroupShareContended) {
      // PoC fairness, contended: one search per feature group instead of a single search, so
      // a flood from one group cannot hide another group's due work behind a full page. Each
      // search is sized the same as the single search would be, since any one group could
      // need the node's full capacity.
      for (const groupName of claimGroupResolver.getGroupNames()) {
        const groupTypes = claimGroupResolver.filterTypesByGroup(
          claimPartitions.unlimitedTypes,
          groupName
        );
        if (groupTypes.length === 0) continue;
        searches.push({
          query: buildUnlimitedQuery(groupTypes),
          sort,
          size,
          seq_no_primary_term: true,
        });
      }
      usedPerGroupSearches = true;
      unlimitedSearchCount = searches.length - unlimitedSearchStart;
    } else {
      const queryUnlimitedTasks = buildUnlimitedQuery(claimPartitions.unlimitedTypes);
      searches.push({
        query: queryUnlimitedTasks,
        sort, // note: we could optimize this to not sort on priority, for this case
        size,
        seq_no_primary_term: true,
      });
      unlimitedSearchCount = 1;

      // PoC fairness: also fetch the next due tasks of every unlimited type, so that a type
      // with few due tasks is not hidden behind a type with many
      if (headsPerType) {
        searches.push({
          query: queryUnlimitedTasks,
          size: 0,
          aggs: {
            [CLAIM_HEADS_BY_TYPE_AGG]: {
              terms: { field: 'task.taskType', size: claimPartitions.unlimitedTypes.length },
              aggs: {
                [CLAIM_HEADS_AGG]: {
                  top_hits: {
                    size: headsPerType,
                    sort,
                    seq_no_primary_term: true,
                    _source: { excludes: CLAIM_CANDIDATE_SOURCE_EXCLUDES },
                  },
                },
              },
            },
          },
        });
      }
    }
  }

  // add searches for limited types
  for (const [types, capacity] of claimPartitions.limitedTypes) {
    const queryForLimitedTasks = mustBeAllOf(
      // Task must be enabled
      EnabledTask,
      // Specific task type
      OneOfTaskTypes('task.taskType', types.split(',')),
      // Either a task with idle status and runAt <= now or
      // status running or claiming with a retryAt <= now.
      shouldBeOneOf(IdleTaskWithExpiredRunAt, RunningOrClaimingTaskWithExpiredRetryAt),
      // must have a status that isn't 'unrecognized'
      RecognizedTask
    );

    const query = matchesClauses(
      queryForLimitedTasks,
      filterDownBy(InactiveTasks),
      partitions.length ? tasksWithPartitions(partitions) : undefined
    );
    searches.push({
      query,
      sort,
      size: capacity * SIZE_MULTIPLIER_FOR_TASK_FETCH,
      seq_no_primary_term: true,
    });
  }

  const result = await taskStore.msearch(searches);

  if (unlimitedSearchStart === undefined) return result;

  // defensive default: older/mocked msearch results may not carry rawHitCounts
  const unlimitedHitCounts = (result.rawHitCounts ?? []).slice(
    unlimitedSearchStart,
    unlimitedSearchStart + unlimitedSearchCount
  );
  return {
    ...result,
    groupShare: claimGroupResolver
      ? {
          usedPerGroupSearches,
          searchCount: unlimitedSearchCount,
          hitCount: unlimitedHitCounts.reduce((sum, count) => sum + count, 0),
          pageSize: size,
        }
      : undefined,
  };
}

interface ClaimPartitions {
  unlimitedTypes: string[];
  // Map where key is a limited concurrency task type and value is the current capacity
  // Key can also be a comma-delimited list of limited concurrency task types that share the same concurrency.
  //   In this case, the value is the minimum available capacity across all shared concurrency task types.
  //   For example, if taskTypeA and taskTypeB share concurrency and taskTypeA has a capacity of 2 while taskTypeB
  //     has a capacity of 4, the Map value will be
  //     Map {
  //       'taskTypeA,taskTypeB' => 2
  //     }
  limitedTypes: Map<string, number>;
}

interface BuildClaimPartitionsOpts {
  types: Set<string>;
  excludedTaskTypes: Set<string>;
  getCapacity: (taskType?: string) => number;
  definitions: TaskTypeDictionary;
}

function buildClaimPartitions(opts: BuildClaimPartitionsOpts): ClaimPartitions {
  const result: ClaimPartitions = {
    unlimitedTypes: [],
    limitedTypes: new Map(),
  };

  const { types, excludedTaskTypes, getCapacity, definitions } = opts;
  for (const type of types) {
    const definition = definitions.get(type);
    if (definition == null) continue;

    if (excludedTaskTypes.has(type)) continue;

    if (definition.maxConcurrency == null) {
      result.unlimitedTypes.push(definition.type);
      continue;
    }

    // task type has maxConcurrency defined

    const isSharingConcurrency = sharedConcurrencyTaskTypes(type);
    if (isSharingConcurrency) {
      let minCapacity = null;
      for (const sharedType of isSharingConcurrency) {
        const def = definitions.get(sharedType);
        if (def) {
          const capacity = getCapacity(def.type) / def.cost;
          if (minCapacity == null) {
            minCapacity = capacity;
          } else if (capacity < minCapacity) {
            minCapacity = capacity;
          }
        }
      }
      if (minCapacity) {
        result.limitedTypes.set(isSharingConcurrency.join(','), minCapacity);
      }
    } else {
      const capacity = getCapacity(definition.type) / definition.cost;
      if (capacity !== 0) {
        result.limitedTypes.set(definition.type, capacity);
      }
    }
  }

  return result;
}
