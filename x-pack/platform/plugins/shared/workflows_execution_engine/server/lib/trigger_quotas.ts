/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { evaluateKql } from '@kbn/eval-kql';
import type { CustomTrigger, TriggerQuotaUsage, WorkflowYaml } from '@kbn/workflows';
import {
  buildTriggerQuotaSkipReason,
  ExecutionStatus,
  FORM_TRIGGER_SOURCE,
  getQuotaWindow,
} from '@kbn/workflows';
import {
  getConcurrencyGroupLock,
  withConcurrencyGroupLock,
} from '../concurrency/concurrency_group_lock';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import { findMatchingWorkflowTrigger } from '../trigger_events/filter_workflows_by_trigger_condition';
import type { WorkflowExecutionForInputRendering } from '../workflow_context_manager/build_workflow_context';

type QuotaReader = Pick<WorkflowExecutionRepository, 'countQuotaUsage'>;
interface QuotaDefinition {
  triggers: ReadonlyArray<WorkflowYaml['triggers'][number] | CustomTrigger>;
}
type Execution = Omit<WorkflowExecutionForInputRendering, 'workflowDefinition'> & {
  workflowDefinition?: QuotaDefinition;
};

const resolveTrigger = ({ workflowDefinition, triggeredBy, metadata, context }: Execution) => {
  const triggers = workflowDefinition?.triggers;
  if (!triggers?.length) {
    return;
  }

  if (
    triggeredBy === FORM_TRIGGER_SOURCE ||
    triggeredBy === 'alert' ||
    triggeredBy === 'scheduled'
  ) {
    return triggers.find((trigger) => trigger.type === triggeredBy);
  }
  if (triggeredBy && metadata?.eventTriggerId === triggeredBy) {
    const requiresConnector = triggers.some(
      (trigger) => trigger.type === triggeredBy && 'connector-id' in trigger
    );
    return findMatchingWorkflowTrigger(
      triggers,
      triggeredBy,
      context?.event ?? {},
      requiresConnector
    );
  }
  return triggers.find((trigger) => trigger.type === 'manual');
};

const quotaBucket = (
  { spaceId, workflowId, workflowUid }: Pick<Execution, 'spaceId' | 'workflowId' | 'workflowUid'>,
  { key, max, window }: Pick<TriggerQuotaUsage, 'key' | 'max' | 'window'>,
  now: Date
) => ({
  spaceId,
  workflowId,
  workflowUid,
  key,
  max,
  window,
  ...getQuotaWindow(window, now),
});
type QuotaBucket = ReturnType<typeof quotaBucket>;

/** Use the same bucket boundaries for admission and the usage API. */
export const getTriggerQuotaUsage = async (
  repository: QuotaReader,
  workflows: ReadonlyArray<{
    id: string;
    workflowUid?: string;
    definition: QuotaDefinition | null;
  }>,
  spaceId: string
): Promise<Record<string, TriggerQuotaUsage[]>> => {
  const now = new Date();
  const result: Record<string, TriggerQuotaUsage[]> = Object.fromEntries(
    workflows.map(({ id }) => [id, []])
  );
  const buckets: QuotaBucket[] = [];
  workflows.forEach(({ id, workflowUid, definition }) => {
    const keys = new Set<string>();
    definition?.triggers?.forEach(({ type, quota }) => {
      const key = quota?.key ?? type;
      if (!quota || keys.has(key)) {
        return;
      }
      keys.add(key);
      buckets.push(quotaBucket({ spaceId, workflowId: id, workflowUid }, { ...quota, key }, now));
    });
  });
  if (buckets.length) {
    const counts = await repository.countQuotaUsage(buckets);
    buckets.forEach(({ workflowId, key, max, window, resetsAt }, index) => {
      result[workflowId].push({ key, max, window, resetsAt, used: counts[index] });
    });
  }
  return result;
};

const matchingQuota = (execution: Execution) => {
  if (
    execution.isTestRun ||
    execution.isEphemeral ||
    execution.status !== ExecutionStatus.PENDING
  ) {
    return;
  }
  const trigger = resolveTrigger(execution);
  if (!trigger?.quota) {
    return;
  }
  const { quota } = trigger;
  if (quota.condition) {
    try {
      if (!evaluateKql(quota.condition, { event: execution.context?.event ?? {} })) {
        return;
      }
    } catch (cause) {
      throw new Error('Failed to evaluate the trigger quota condition', { cause });
    }
  }
  return { ...quota, key: quota.key ?? trigger.type };
};

const admit = (run: Execution, bucket: QuotaBucket, used: number) => {
  if (used < bucket.max) {
    run.quotaKey = bucket.key;
    return;
  }
  run.status = ExecutionStatus.SKIPPED;
  run.cancelRequested = true;
  run.cancelledBy = 'system';
  run.cancelledAt = new Date().toISOString();
  run.finishedAt = run.cancelledAt;
  run.cancellationReason = buildTriggerQuotaSkipReason(bucket);
};

// A search misses a new run until the next index refresh, so this node counts its own admissions
// while they are written and for longer than a refresh after that.
const LOCAL_ADMISSION_TTL_MS = 10_000;

const bucketId = ({ spaceId, workflowId, workflowUid, key, start }: QuotaBucket) =>
  JSON.stringify([spaceId, workflowId, workflowUid, key, start]);

/**
 * Best-effort trigger quotas with no cluster lock. Admissions on one Kibana node are exact as long as
 * the index refreshes within `LOCAL_ADMISSION_TTL_MS` of a write; nodes that admit runs for the same
 * bucket at the same time can each pass the limit.
 */
export class TriggerQuotaAdmission {
  private readonly lines = new Map<string, Promise<void>>();
  private readonly recent = new Map<string, Map<string, number>>();
  private readonly writing = new Map<string, string>();

  /** Runs `fn` after every earlier call that shares one of `ids`. */
  private inLine<T>(ids: readonly string[], fn: () => Promise<T>): Promise<T> {
    const result = Promise.all(ids.map((id) => this.lines.get(id))).then(fn);
    const tail = result.then(
      () => undefined,
      () => undefined
    );
    ids.forEach((id) => this.lines.set(id, tail));
    void tail.then(() =>
      ids.forEach((id) => {
        if (this.lines.get(id) === tail) {
          this.lines.delete(id);
        }
      })
    );
    return result;
  }

  private prune() {
    const now = Date.now();
    for (const [key, admissions] of this.recent) {
      for (const [runId, expiresAt] of admissions) {
        if (expiresAt <= now) {
          admissions.delete(runId);
        }
      }
      if (!admissions.size) {
        this.recent.delete(key);
      }
    }
  }

  /** Admitted runs stay counted until their write ends, so a slow write cannot expire them. */
  private remember(id: string, runs: readonly Execution[]) {
    const admissions = this.recent.get(id) ?? new Map<string, number>();
    runs.forEach((run) => {
      if (run.quotaKey) {
        admissions.set(run.id, Infinity);
        this.writing.set(run.id, id);
      }
    });
    if (admissions.size) {
      this.recent.set(id, admissions);
    }
  }

  /** Starts the expiry of written runs and forgets the runs that Elasticsearch rejected. */
  private settle(runs: readonly Execution[], rejectedIds: ReadonlySet<string>) {
    const expiresAt = Date.now() + LOCAL_ADMISSION_TTL_MS;
    runs.forEach(({ id }) => {
      const bucket = this.writing.get(id);
      if (bucket === undefined) {
        return;
      }
      this.writing.delete(id);
      const admissions = this.recent.get(bucket);
      if (!admissions) {
        return;
      }
      if (rejectedIds.has(id)) {
        admissions.delete(id);
      } else {
        admissions.set(id, expiresAt);
      }
      if (!admissions.size) {
        this.recent.delete(bucket);
      }
    });
  }

  /**
   * Writes admitted runs. A run stays counted if the write throws, because the document can still
   * have been saved.
   */
  public async persist<T>(
    runs: readonly Execution[],
    write: () => Promise<T>,
    rejectedIds: (result: T) => readonly string[] = () => []
  ): Promise<T> {
    let rejected = new Set<string>();
    try {
      const result = await write();
      rejected = new Set(rejectedIds(result));
      return result;
    } finally {
      this.settle(runs, rejected);
    }
  }

  private admitAll(
    repository: QuotaReader,
    groups: ReadonlyArray<{ bucket: QuotaBucket; runs: Execution[] }>
  ): Promise<void> {
    const ids = groups.map(({ bucket }) => bucketId(bucket));
    return this.inLine(ids, async () => {
      this.prune();
      const excluded = ids.map((id) => [...(this.recent.get(id)?.keys() ?? [])]);
      const counts = await repository.countQuotaUsage(
        groups.map(({ bucket }, index) => ({ ...bucket, excludeIds: excluded[index] }))
      );
      groups.forEach(({ bucket, runs }, index) => {
        const used = counts[index] + excluded[index].length;
        runs.forEach((run, offset) => admit(run, bucket, used + offset));
        this.remember(ids[index], runs);
      });
    });
  }

  /** Decides the quota inside the concurrency lock, then writes the run. */
  public async withExecutionAdmission<T>(
    repository: QuotaReader,
    execution: Execution,
    create: () => Promise<void>,
    afterCreate: () => Promise<T>
  ): Promise<T> {
    const { spaceId, concurrencyGroupKey } = execution;
    const quota = matchingQuota(execution);
    return withConcurrencyGroupLock(
      getConcurrencyGroupLock(),
      spaceId,
      concurrencyGroupKey,
      async () => {
        if (quota) {
          const now = new Date();
          execution.createdAt = now.toISOString();
          await this.admitAll(repository, [
            { bucket: quotaBucket(execution, quota, now), runs: [execution] },
          ]);
        } else if (concurrencyGroupKey && execution.status === ExecutionStatus.PENDING) {
          execution.createdAt = new Date().toISOString();
        }
        await this.persist([execution], create);
        return afterCreate();
      }
    );
  }

  /** Runs without concurrency checks share one search and one bulk write. */
  public async applyTriggerQuotas(
    repository: QuotaReader,
    executions: readonly Execution[]
  ): Promise<Map<Execution, string>> {
    const errors = new Map<Execution, string>();
    const groups = new Map<string, { bucket: QuotaBucket; runs: Execution[] }>();
    executions.forEach((execution) => {
      try {
        const quota = matchingQuota(execution);
        if (!quota) {
          return;
        }
        const bucket = quotaBucket(execution, quota, new Date(execution.createdAt));
        const id = bucketId(bucket);
        const group = groups.get(id);
        if (group) {
          group.runs.push(execution);
        } else {
          groups.set(id, { bucket, runs: [execution] });
        }
      } catch (error) {
        errors.set(execution, error instanceof Error ? error.message : String(error));
      }
    });
    if (!groups.size) {
      return errors;
    }
    const entries = Array.from(groups.values());
    try {
      await this.admitAll(repository, entries);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      for (const { runs } of entries) {
        for (const run of runs) {
          errors.set(run, message);
        }
      }
    }
    return errors;
  }
}
