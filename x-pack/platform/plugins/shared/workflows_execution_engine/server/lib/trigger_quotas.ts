/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { evaluateKql } from '@kbn/eval-kql';
import type { CustomTrigger, TriggerQuota, TriggerQuotaUsage, WorkflowYaml } from '@kbn/workflows';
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
type QuotaLogger = Pick<Logger, 'warn'>;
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

  // Alerting v2 action policies use the same quota as v1 rule actions.
  const source = triggeredBy === 'action_policy' ? 'alert' : triggeredBy;
  if (source === FORM_TRIGGER_SOURCE || source === 'alert' || source === 'scheduled') {
    return triggers.find((trigger) => trigger.type === source);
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

const getErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const matchingQuota = (execution: Execution, logger: QuotaLogger) => {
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
  const quota: TriggerQuota = trigger.quota;
  if (quota.condition) {
    try {
      if (!evaluateKql(quota.condition, { event: execution.context?.event ?? {} })) {
        return;
      }
    } catch (error) {
      logger.warn(
        `Could not evaluate the quota condition of workflow ${execution.workflowId}, so run ${
          execution.id
        } counts toward the quota: ${getErrorMessage(error)}`
      );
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

interface QuotaGroup {
  id: string;
  bucket: QuotaBucket;
  runs: Execution[];
}

/**
 * Best-effort trigger quotas with no lock. One Kibana node does not exceed the limit as long as the
 * index refreshes within `LOCAL_ADMISSION_TTL_MS` of a write; nodes that admit runs for the same
 * bucket at the same time can each pass it. If the usage search fails, runs still start.
 */
export class TriggerQuotaAdmission {
  private readonly recent = new Map<string, { bucket: string; expiresAt: number }>();

  constructor(private readonly logger: QuotaLogger) {}

  /** Runs that this node admitted to a bucket and that a search can still miss. */
  private recentIds(bucket: string): string[] {
    const now = Date.now();
    const ids: string[] = [];
    this.recent.forEach((admission, runId) => {
      if (admission.expiresAt <= now) {
        this.recent.delete(runId);
      } else if (admission.bucket === bucket) {
        ids.push(runId);
      }
    });
    return ids;
  }

  /**
   * Writes admitted runs. They stay counted until `write` ends, so a slow write cannot expire them,
   * and also if it throws, because the document can still have been saved.
   */
  public async persist<T>(
    runs: readonly Execution[],
    write: () => Promise<T>,
    rejectedIds: (result: T) => readonly string[] = () => []
  ): Promise<T> {
    try {
      const result = await write();
      rejectedIds(result).forEach((id) => this.recent.delete(id));
      return result;
    } finally {
      const expiresAt = Date.now() + LOCAL_ADMISSION_TTL_MS;
      runs.forEach(({ id, status }) => {
        const admission = this.recent.get(id);
        if (status === ExecutionStatus.SKIPPED) {
          // Concurrency dropped it before the write, so it uses no quota.
          this.recent.delete(id);
        } else if (admission) {
          admission.expiresAt = expiresAt;
        }
      });
    }
  }

  private async admitAll(repository: QuotaReader, groups: readonly QuotaGroup[]): Promise<void> {
    const searches = groups.map(({ id, bucket }) => ({
      ...bucket,
      excludeIds: this.recentIds(id),
    }));
    // A quota that this node already filled needs no search.
    const open = searches.filter(({ excludeIds, max }) => excludeIds.length < max);
    let counts: number[] = [];
    if (open.length) {
      try {
        counts = await repository.countQuotaUsage(open);
      } catch (error) {
        const workflowIds = [...new Set(open.map(({ workflowId }) => workflowId))].join(', ');
        this.logger.warn(
          `Could not read the quota usage of workflows [${workflowIds}], so their runs can exceed the quota: ${getErrorMessage(
            error
          )}`
        );
      }
    }
    const searchAgain: QuotaGroup[] = [];
    // No await in this loop: other runs were admitted during the search and must be counted too.
    groups.forEach((group, index) => {
      const { id, bucket, runs } = group;
      const search = searches[index];
      const found = counts[open.indexOf(search)] ?? 0;
      const local = new Set([...search.excludeIds, ...this.recentIds(id)]);
      const used = found + local.size;
      // The search may have found runs admitted while it was open, so they can be in both counts.
      // Before that skips a run, search again without them.
      const mayCountTwice = found > 0 && local.size > search.excludeIds.length;
      if (mayCountTwice && local.size < bucket.max && used + runs.length > bucket.max) {
        searchAgain.push(group);
        return;
      }
      runs.forEach((run, offset) => {
        admit(run, bucket, used + offset);
        if (run.quotaKey) {
          this.recent.set(run.id, { bucket: id, expiresAt: Infinity });
        }
      });
    });
    if (searchAgain.length) {
      await this.admitAll(repository, searchAgain);
    }
  }

  /** Decides the quota inside the concurrency lock, then runs `write` in the same lock. */
  public async withExecutionAdmission<T>(
    repository: QuotaReader,
    execution: Execution,
    write: () => Promise<T>,
    lockOptions?: { contended?: boolean }
  ): Promise<T> {
    const { spaceId, concurrencyGroupKey } = execution;
    const quota = matchingQuota(execution, this.logger);
    return withConcurrencyGroupLock(
      getConcurrencyGroupLock(),
      spaceId,
      concurrencyGroupKey,
      async () => {
        const now = new Date();
        // Stamp inside the lock so cancel-in-progress order matches admission order.
        if (quota || (concurrencyGroupKey && execution.status === ExecutionStatus.PENDING)) {
          execution.createdAt = now.toISOString();
        }
        if (quota) {
          const bucket = quotaBucket(execution, quota, now);
          await this.admitAll(repository, [{ id: bucketId(bucket), bucket, runs: [execution] }]);
        }
        return this.persist([execution], write);
      },
      lockOptions
    );
  }

  /** Runs without concurrency checks share one search and one bulk write. */
  public async applyTriggerQuotas(
    repository: QuotaReader,
    executions: readonly Execution[]
  ): Promise<void> {
    const groups = new Map<string, QuotaGroup>();
    executions.forEach((execution) => {
      const quota = matchingQuota(execution, this.logger);
      if (!quota) {
        return;
      }
      const bucket = quotaBucket(execution, quota, new Date(execution.createdAt));
      const id = bucketId(bucket);
      const group = groups.get(id);
      if (group) {
        group.runs.push(execution);
      } else {
        groups.set(id, { id, bucket, runs: [execution] });
      }
    });
    await this.admitAll(repository, [...groups.values()]);
  }
}
