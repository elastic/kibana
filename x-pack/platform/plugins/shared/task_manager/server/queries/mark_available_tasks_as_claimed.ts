/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { estypes } from '@elastic/elasticsearch';
import type { TaskTypeDictionary } from '../task_type_dictionary';
import type { ConcreteTaskInstance } from '../task';
import { TaskStatus, TaskPriority } from '../task';
import type {
  ScriptBasedSortClause,
  ScriptClause,
  MustCondition,
  MustNotCondition,
} from './query_clauses';
import { mustBeAllOf } from './query_clauses';

export function tasksOfType(taskTypes: string[]): estypes.QueryDslQueryContainer {
  return {
    bool: {
      should: [...taskTypes].map((type) => ({ term: { 'task.taskType': type } })),
    },
  };
}

export function tasksClaimedByOwner(
  taskManagerId: string,
  ...taskFilters: estypes.QueryDslQueryContainer[]
) {
  return mustBeAllOf(
    {
      term: {
        'task.ownerId': taskManagerId,
      },
    },
    { term: { 'task.status': 'claiming' } },
    ...taskFilters
  );
}

export const IdleTaskWithExpiredRunAt: MustCondition = {
  bool: {
    must: [{ term: { 'task.status': 'idle' } }, { range: { 'task.runAt': { lte: 'now' } } }],
  },
};

export const InactiveTasks: MustNotCondition = {
  bool: {
    must_not: [
      {
        bool: {
          should: [{ term: { 'task.status': 'running' } }, { term: { 'task.status': 'claiming' } }],
          // needed since default value is 0 when there is a `must` in the `bool`
          minimum_should_match: 1,
          must: { range: { 'task.retryAt': { gt: 'now' } } },
        },
      },
    ],
  },
};

export const EnabledTask: MustCondition = {
  bool: {
    must: [
      {
        term: {
          'task.enabled': true,
        },
      },
    ],
  },
};

export const tasksNotWithIds = (taskIds: string[]): MustNotCondition => ({
  bool: {
    must_not: [{ ids: { values: taskIds.map((taskId) => `task:${taskId}`) } }],
  },
});

export const RecognizedTask: MustNotCondition = {
  bool: {
    must_not: [
      {
        term: {
          'task.status': TaskStatus.Unrecognized,
        },
      },
    ],
  },
};

export const RunningOrClaimingTaskWithExpiredRetryAt: MustCondition = {
  bool: {
    must: [
      {
        bool: {
          should: [{ term: { 'task.status': 'running' } }, { term: { 'task.status': 'claiming' } }],
        },
      },
      { range: { 'task.retryAt': { lte: 'now' } } },
    ],
  },
};

const SortByRunAtAndRetryAtScript: ScriptBasedSortClause = {
  _script: {
    type: 'number',
    order: 'asc',
    script: {
      lang: 'painless',
      source: `
if (doc['task.retryAt'].size()!=0) {
  return doc['task.retryAt'].value.toInstant().toEpochMilli();
}
if (doc['task.runAt'].size()!=0) {
  return doc['task.runAt'].value.toInstant().toEpochMilli();
}
    `,
    },
  },
};
export const SortByRunAtAndRetryAt = SortByRunAtAndRetryAtScript as estypes.SortCombinations;

const MINUTE_IN_MS = 60_000;

/**
 * How long a tier sits overdue before claim sorting lifts it into the aged band.
 * Claim-time only: the stored priority is never rewritten. Tiers not listed never age.
 */
const AGING_AFTER_MS_BY_PRIORITY: ReadonlyMap<number, number> = new Map([
  [TaskPriority.Standard, 3 * MINUTE_IN_MS],
  [TaskPriority.Deferrable, 10 * MINUTE_IN_MS],
  [TaskPriority.Maintenance, 30 * MINUTE_IN_MS],
]);

/** Just below UserInteractive, and above every task that has not aged. */
const AGED_CLAIM_PRIORITY = TaskPriority.UserInteractive - 1;

const dueAtMs = (task: Pick<ConcreteTaskInstance, 'retryAt' | 'runAt'>): number =>
  (task.retryAt ?? task.runAt).valueOf();

const withPriorityAging = (priority: number, dueAt: number, now: number): number => {
  const agingAfterMs = AGING_AFTER_MS_BY_PRIORITY.get(priority);
  const hasAged = agingAfterMs !== undefined && now - dueAt >= agingAfterMs;
  return hasAged ? AGED_CLAIM_PRIORITY : priority;
};

function getSortByPriority(definitions: TaskTypeDictionary): estypes.SortCombinations | undefined {
  if (definitions.size() === 0) return;

  return {
    _script: {
      type: 'number',
      order: 'desc',
      script: {
        lang: 'painless',
        // Instance priority wins, then the task definition, then Standard.
        // A task overdue past its tier's threshold returns the aged band; see withPriorityAging().
        source: `
          String taskType = doc['task.taskType'].value;
          long priority;
          if (doc['task.priority'].size() != 0) {
            priority = (long) doc['task.priority'].value;
          } else if (params.priority_map.containsKey(taskType)) {
            priority = (long) params.priority_map[taskType];
          } else {
            priority = ${TaskPriority.Standard}L;
          }

          long dueAt;
          if (doc['task.retryAt'].size() != 0) {
            dueAt = doc['task.retryAt'].value.toInstant().toEpochMilli();
          } else if (doc['task.runAt'].size() != 0) {
            dueAt = doc['task.runAt'].value.toInstant().toEpochMilli();
          } else {
            return priority;
          }

          String priorityKey = String.valueOf(priority);
          if (params.aging_after_ms.containsKey(priorityKey)) {
            long overdue = (long) params.now - dueAt;
            if (overdue >= (long) params.aging_after_ms[priorityKey]) {
              return ${AGED_CLAIM_PRIORITY}L;
            }
          }
          return priority;
        `,
        params: {
          now: Date.now(),
          aging_after_ms: Object.fromEntries(AGING_AFTER_MS_BY_PRIORITY),
          priority_map: definitions
            .getAllDefinitions()
            .reduce<Record<string, TaskPriority>>((acc, taskDefinition) => {
              if (taskDefinition.priority) {
                acc[taskDefinition.type] = taskDefinition.priority;
              }
              return acc;
            }, {}),
        },
      },
    },
  };
}

// Priority descending, then due time ascending. Overdue tasks join a band just below UserInteractive.
// Aligns with claimSort().
export function getClaimSort(definitions: TaskTypeDictionary): estypes.SortCombinations[] {
  const sortByPriority = getSortByPriority(definitions);
  if (!sortByPriority) return [SortByRunAtAndRetryAt];
  return [sortByPriority, SortByRunAtAndRetryAt];
}

// Sorts claim candidates with the same aging rules as getClaimSort(). Returns a copy.
export function claimSort<
  T extends Pick<ConcreteTaskInstance, 'taskType' | 'priority' | 'retryAt' | 'runAt'>,
>(definitions: TaskTypeDictionary, tasks: T[]): T[] {
  const priorityMap: Record<string, TaskPriority> = {};
  tasks.forEach((task) => {
    const taskType = task.taskType;
    const priority = getPriority(definitions, taskType);
    priorityMap[taskType] = priority;
  });

  const now = Date.now();
  return tasks.slice().sort(compare);

  function compare(a: T, b: T) {
    const dueA = dueAtMs(a);
    const dueB = dueAtMs(b);

    // Instance priority overrides the task definition, and defaults to Standard.
    const priorityA = withPriorityAging(
      a.priority ?? priorityMap[a.taskType] ?? TaskPriority.Standard,
      dueA,
      now
    );
    const priorityB = withPriorityAging(
      b.priority ?? priorityMap[b.taskType] ?? TaskPriority.Standard,
      dueB,
      now
    );

    if (priorityA > priorityB) return -1;
    if (priorityA < priorityB) return 1;

    if (dueA < dueB) return -1;
    if (dueA > dueB) return 1;

    return 0;
  }
}

function getPriority(definitions: TaskTypeDictionary, taskType: string): TaskPriority {
  return definitions.get(taskType)?.priority ?? TaskPriority.Standard;
}

export interface UpdateFieldsAndMarkAsFailedOpts {
  fieldUpdates: {
    [field: string]: string | number | Date;
  };
  claimableTaskTypes: string[];
  skippedTaskTypes: string[];
  taskMaxAttempts: { [field: string]: number };
}

export const updateFieldsAndMarkAsFailed = ({
  fieldUpdates,
  claimableTaskTypes,
  skippedTaskTypes,
  taskMaxAttempts,
}: UpdateFieldsAndMarkAsFailedOpts): ScriptClause => {
  const setScheduledAtScript = `if(ctx._source.task.retryAt != null && ZonedDateTime.parse(ctx._source.task.retryAt).toInstant().toEpochMilli() < params.now) {
    ctx._source.task.scheduledAt=ctx._source.task.retryAt;
  } else {
    ctx._source.task.scheduledAt=ctx._source.task.runAt;
  }`;
  const markAsClaimingScript = `ctx._source.task.status = "claiming"; ${Object.keys(fieldUpdates)
    .map((field) => `ctx._source.task.${field}=params.fieldUpdates.${field};`)
    .join(' ')}`;
  const setScheduledAtAndMarkAsClaimed = `${setScheduledAtScript}
    ${markAsClaimingScript}`;
  return {
    source: `
    if (params.claimableTaskTypes.contains(ctx._source.task.taskType)) {
      ${setScheduledAtAndMarkAsClaimed}
    } else {
      ctx.op = "noop";
    }`,
    lang: 'painless',
    params: {
      now: new Date().getTime(),
      fieldUpdates,
      claimableTaskTypes,
      skippedTaskTypes,
      taskMaxAttempts,
    },
  };
};

export const OneOfTaskTypes = (field: string, types: string[]): MustCondition => {
  return {
    bool: {
      must: [
        {
          terms: {
            [field]: types,
          },
        },
      ],
    },
  };
};

export function tasksWithPartitions(partitions: number[]): estypes.QueryDslQueryContainer {
  return {
    bool: {
      filter: [
        {
          bool: {
            should: [
              {
                terms: {
                  'task.partition': partitions,
                },
              },
              {
                bool: {
                  must_not: [
                    {
                      exists: {
                        field: 'task.partition',
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    },
  };
}
