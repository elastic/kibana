/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { conflict } from '@hapi/boom';
import { schema, type TypeOf } from '@kbn/config-schema';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import {
  TaskCost,
  TaskPriority,
  TaskStatus,
  type ConcreteTaskInstance,
  type TaskManagerSetupContract,
  type TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import {
  KNOWLEDGE_PURGE_SCOPES,
  KNOWLEDGE_PURGE_TASK_TIMEOUT_MINUTES,
  MAX_PURGE_SINCE_LENGTH,
  type KnowledgePurgeResult,
  type KnowledgePurgeStatus,
} from '../../common/purge';
import {
  getPurgeAlreadyRunningMessage,
  getPurgeFailedMessage,
  getPurgeNoCredentialsMessage,
  getPurgeStoppedMessage,
} from './purge_messages';
import type { KnowledgePurgeClient } from './purge_client';

/** Runs the purge in the background so a large space cannot outlive the HTTP request. */
export interface KnowledgePurgeTasks {
  /** Starts a purge for the space in the background, as the requesting user. */
  start: (request: KibanaRequest, spaceId: string, since: string) => Promise<KnowledgePurgeStatus>;
  /** `undefined` when the space has no purge to report. */
  getStatus: (spaceId: string) => Promise<KnowledgePurgeStatus | undefined>;
}

export const KNOWLEDGE_PURGE_TASK_TYPE = 'nightshiftInvestigations:knowledgePurge';
const TASK_TIMEOUT = `${KNOWLEDGE_PURGE_TASK_TIMEOUT_MINUTES}m`;
/** How long a finished purge keeps its result readable before the task deletes itself. */
export const RESULT_RETENTION_MS = 60 * 60 * 1000;
/** A task that never finished (timed out or lost) is treated like a finished one after this. */
const ORPHAN_EXPIRY_MS = KNOWLEDGE_PURGE_TASK_TIMEOUT_MINUTES * 60 * 1000 + RESULT_RETENTION_MS;

/**
 * Task Manager declares `paramsSchema` but never validates against it, so `start` validates the
 * params itself before it schedules.
 */
const paramsSchema = schema.object({
  // The same bound as the route that produces it.
  since: schema.string({ minLength: 1, maxLength: MAX_PURGE_SINCE_LENGTH }),
  spaceId: schema.spaceId(),
});

type KnowledgePurgeTaskParams = TypeOf<typeof paramsSchema>;

/**
 * The stored state is the status the route returns. Every key is optional because a finished
 * task is rescheduled with `{}` once its result has been read for the retention window.
 */
const stateSchemaV1 = schema.object({
  status: schema.maybe(
    schema.oneOf([schema.literal('running'), schema.literal('completed'), schema.literal('failed')])
  ),
  result: schema.maybe(
    schema.object({
      since: schema.string(),
      deleted: schema.object({
        memory_pages: schema.number(),
        wiki_pages: schema.number(),
        decision_trees: schema.number(),
        investigations: schema.number(),
      }),
      failures: schema.arrayOf(
        schema.object({ scope: schema.string(), message: schema.string() }),
        { maxSize: KNOWLEDGE_PURGE_SCOPES.length }
      ),
    })
  ),
  error: schema.maybe(schema.string()),
});

/**
 * One live task per space, held in one of two slots. A new purge is scheduled in the slot the
 * current task does not hold, so two operators starting at once race on the same id and the
 * loser gets a conflict. The old task is removed by its own id, never the new one's.
 */
const SLOTS = [0, 1] as const;
type Slot = (typeof SLOTS)[number];
const getTaskId = (spaceId: string, slot: Slot) =>
  `nightshift-investigations:knowledge-purge:${spaceId}:${slot}`;
const otherSlot = (slot: Slot): Slot => (slot === 0 ? 1 : 0);

const LIVE_TASK_STATUSES: readonly TaskStatus[] = [
  TaskStatus.Idle,
  TaskStatus.Claiming,
  TaskStatus.Running,
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The browser reads `deleted` and `failures` straight off the result, so check both are there. */
const isPurgeResult = (value: unknown): value is KnowledgePurgeResult =>
  isRecord(value) &&
  typeof value.since === 'string' &&
  Array.isArray(value.failures) &&
  isRecord(value.deleted) &&
  KNOWLEDGE_PURGE_SCOPES.every(
    (scope) => typeof (value.deleted as Record<string, unknown>)[scope] === 'number'
  );

/**
 * The task stores the same shape the status route returns. `undefined` for a state this code did
 * not write, such as an empty or malformed one.
 */
const parseState = (raw: unknown): KnowledgePurgeStatus | undefined => {
  if (!isRecord(raw)) return undefined;
  const { status, result, error } = raw;
  if (status === 'running') return { status };
  if (status === 'completed' && isPurgeResult(result)) return { status, result };
  if (status === 'failed' && typeof error === 'string') return { status, error };
  return undefined;
};

export const registerKnowledgePurgeTask = ({
  taskManager,
  createClient,
  logger,
}: {
  taskManager: TaskManagerSetupContract;
  createClient: (args: {
    request: KibanaRequest;
    spaceId: string;
    signal: AbortSignal;
  }) => Promise<KnowledgePurgeClient>;
  logger: Logger;
}): void => {
  taskManager.registerTaskDefinitions({
    [KNOWLEDGE_PURGE_TASK_TYPE]: {
      title: 'Nightshift - knowledge purge',
      description:
        'Deletes the knowledge Nightshift learned after a cutoff, outside the HTTP request so a large space cannot hit the proxy timeout.',
      timeout: TASK_TIMEOUT,
      paramsSchema,
      stateSchemaByVersion: { 1: { schema: stateSchemaV1, up: (state) => state } },
      // A purge deletes irreversibly, so a retry after a crash is left to the operator.
      maxAttempts: 1,
      // The work waits on Elasticsearch, so it should not hold a node's whole capacity.
      cost: TaskCost.Large,
      // A purge can run for the whole timeout, so it yields to regular tasks instead of holding
      // the regular pool.
      priority: TaskPriority.Deferrable,
      createTaskRunner: ({ taskInstance, fakeRequest, signal }) => ({
        run: async () => {
          // The finished run reschedules itself once, only to keep the result readable.
          if (parseState(taskInstance.state)?.status !== 'running') {
            return { state: {}, shouldDeleteTask: true };
          }

          const { since, spaceId } = taskInstance.params as KnowledgePurgeTaskParams;
          const finish = (next: KnowledgePurgeStatus) => ({
            state: { ...next },
            runAt: new Date(Date.now() + RESULT_RETENTION_MS),
          });

          if (!fakeRequest) {
            return finish({ status: 'failed', error: getPurgeNoCredentialsMessage() });
          }

          try {
            const client = await createClient({ request: fakeRequest, spaceId, signal });
            const result = await client.purge(since);
            return finish({ status: 'completed', result });
          } catch (error) {
            logger.error(`Nightshift knowledge purge failed for space [${spaceId}]: ${error}`);
            // The cause stays in the server log; Elasticsearch errors can carry internal names.
            return finish({ status: 'failed', error: getPurgeFailedMessage() });
          }
        },
      }),
    },
  });
};

const toStatus = ({
  status,
  state,
}: Pick<ConcreteTaskInstance, 'status' | 'state'>): KnowledgePurgeStatus => {
  const parsed = parseState(state);
  if (parsed && parsed.status !== 'running') return parsed;
  if (LIVE_TASK_STATUSES.includes(status) && parsed) return parsed;
  // Timed out, lost or malformed; the deletes it ran before stopping are not rolled back.
  return { status: 'failed', error: getPurgeStoppedMessage() };
};

/** Not live and never wrote a final state: timed out or lost, so nothing will ever delete it. */
const isOrphaned = ({ status, state }: Pick<ConcreteTaskInstance, 'status' | 'state'>): boolean => {
  const parsed = parseState(state);
  return !LIVE_TASK_STATUSES.includes(status) && (!parsed || parsed.status === 'running');
};

export const createKnowledgePurgeTasks = (
  getTaskManager: () => TaskManagerStartContract,
  logger: Logger
): KnowledgePurgeTasks => {
  /** Only a missing task means "no purge"; any other failure must not look like an idle space. */
  const getSlotTask = async (spaceId: string, slot: Slot) => {
    try {
      return await getTaskManager().get(getTaskId(spaceId, slot));
    } catch (error) {
      if (SavedObjectsErrorHelpers.isNotFoundError(error)) return undefined;
      throw error;
    }
  };

  /** The newest task of the space and its slot; an older leftover in the other slot is ignored. */
  const getCurrent = async (spaceId: string) => {
    const tasks = await Promise.all(SLOTS.map((slot) => getSlotTask(spaceId, slot)));
    const held = SLOTS.flatMap((slot, index) => {
      const task = tasks[index];
      return task ? [{ slot, task }] : [];
    });
    const [current, stale] = held.sort(
      (a, b) => new Date(b.task.scheduledAt).getTime() - new Date(a.task.scheduledAt).getTime()
    );
    return { current, stale };
  };

  /**
   * Removes a leftover only while it is still the task that was read. A concurrent starter that
   * already replaced it has put a new, running task under the same id, which must survive.
   */
  const removeIfUnchanged = async (spaceId: string, slot: Slot, read: ConcreteTaskInstance) => {
    const latest = await getSlotTask(spaceId, slot);
    if (latest && latest.scheduledAt.getTime() === read.scheduledAt.getTime()) {
      await getTaskManager().removeIfExists(read.id);
    }
  };

  return {
    async start(request, spaceId, since) {
      // Before any slot is read or removed, so bad params change nothing.
      const params: KnowledgePurgeTaskParams = paramsSchema.validate({ since, spaceId });
      const taskManager = getTaskManager();
      const { current, stale } = await getCurrent(spaceId);
      if (current && toStatus(current.task).status === 'running') {
        throw conflict(getPurgeAlreadyRunningMessage());
      }

      // The slot the current task does not hold. A leftover older task in it can only be there
      // because an earlier cleanup failed, and it would block the slot forever, so it goes first.
      // In the normal case the slot is free and two racing starts both aim at it.
      const slot = current ? otherSlot(current.slot) : SLOTS[0];
      if (stale) await removeIfUnchanged(spaceId, stale.slot, stale.task);

      try {
        // `schedule`, not `ensureScheduled`: that one answers success for an id that already
        // exists without applying these params, which would drop a concurrent caller's cutoff.
        await taskManager.schedule(
          {
            id: getTaskId(spaceId, slot),
            taskType: KNOWLEDGE_PURGE_TASK_TYPE,
            scope: ['nightshift'],
            state: { status: 'running' } satisfies KnowledgePurgeStatus,
            params,
          },
          { request }
        );
      } catch (error) {
        if (SavedObjectsErrorHelpers.isConflictError(error)) {
          throw conflict(getPurgeAlreadyRunningMessage());
        }
        throw error;
      }

      // Its result is replaced by this run's. Removed by its own id, so the task just scheduled
      // is never touched, and only after the schedule won the slot. The purge is already running,
      // so a failed cleanup is logged, not reported; the next start removes the leftover.
      if (current) {
        try {
          await taskManager.removeIfExists(current.task.id);
        } catch (error) {
          logger.warn(`Could not remove the previous knowledge purge task: ${error}`);
        }
      }
      return { status: 'running' };
    },

    async getStatus(spaceId) {
      const { current } = await getCurrent(spaceId);
      if (!current) return undefined;
      const { task } = current;
      // A timed-out task never reaches its own retention delete, so expire it here.
      if (isOrphaned(task) && Date.now() - task.scheduledAt.getTime() > ORPHAN_EXPIRY_MS) {
        try {
          await getTaskManager().removeIfExists(task.id);
        } catch (error) {
          logger.warn(`Could not remove the expired knowledge purge task: ${error}`);
        }
        return undefined;
      }
      return toStatus(task);
    },
  };
};
