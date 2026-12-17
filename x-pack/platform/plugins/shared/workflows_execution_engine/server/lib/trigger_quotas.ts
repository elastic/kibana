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

const withQuotaLock = (
  { spaceId, workflowId }: Execution,
  key: string,
  create: () => Promise<void>
) =>
  withConcurrencyGroupLock(
    getConcurrencyGroupLock(),
    spaceId,
    JSON.stringify([workflowId, key]),
    create,
    'quota'
  );

/** Only the count and the searchable admission write need the shared quota lock. */
export const withExecutionAdmission = async <T>(
  repository: QuotaReader,
  execution: Execution,
  create: () => Promise<void>,
  afterCreate: () => Promise<T>
): Promise<T> => {
  const { spaceId, concurrencyGroupKey } = execution;
  const quota = matchingQuota(execution);
  return withConcurrencyGroupLock(
    getConcurrencyGroupLock(),
    spaceId,
    concurrencyGroupKey,
    async () => {
      if (quota) {
        await withQuotaLock(execution, quota.key, async () => {
          const now = new Date();
          execution.createdAt = now.toISOString();
          const bucket = quotaBucket(execution, quota, now);
          const [used] = await repository.countQuotaUsage([bucket]);
          admit(execution, bucket, used);
          if (execution.quotaKey) {
            await create();
          }
        });
      } else if (concurrencyGroupKey && execution.status === ExecutionStatus.PENDING) {
        execution.createdAt = new Date().toISOString();
      }
      // A skipped execution never reserves a slot, so its write need not block other alerts.
      if (!quota || !execution.quotaKey) {
        await create();
      }
      return afterCreate();
    }
  );
};

/** Runs without concurrency checks share one search and one bulk write. */
export const applyTriggerQuotas = async (
  repository: QuotaReader,
  executions: readonly Execution[]
): Promise<Map<Execution, string>> => {
  const errors = new Map<Execution, string>();
  const groups = new Map<string, { bucket: QuotaBucket; runs: Execution[] }>();
  executions.forEach((execution) => {
    try {
      const quota = matchingQuota(execution);
      if (!quota) {
        return;
      }
      const { spaceId, workflowId, workflowUid, createdAt } = execution;
      const groupId = JSON.stringify([spaceId, workflowId, workflowUid, quota.key]);
      const group = groups.get(groupId);
      if (group) {
        group.runs.push(execution);
      } else {
        const bucket = quotaBucket(execution, quota, new Date(createdAt));
        groups.set(groupId, { bucket, runs: [execution] });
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
    const counts = await repository.countQuotaUsage(entries.map(({ bucket }) => bucket));
    entries.forEach(({ bucket, runs }, index) => {
      runs.forEach((run, offset) => admit(run, bucket, counts[index] + offset));
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    for (const { runs } of entries) {
      for (const run of runs) {
        errors.set(run, message);
      }
    }
  }
  return errors;
};
