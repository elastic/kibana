/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { evaluateKql } from '@kbn/eval-kql';
import type { CustomTrigger, TriggerQuotaUsage, WorkflowYaml } from '@kbn/workflows';
import { ExecutionStatus, FORM_TRIGGER_SOURCE, getQuotaWindow } from '@kbn/workflows';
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
  settings?: { timezone?: string };
}
type Execution = Omit<WorkflowExecutionForInputRendering, 'workflowDefinition'> & {
  workflowDefinition?: QuotaDefinition;
};

const resolveTrigger = ({ workflowDefinition, triggeredBy, metadata, context }: Execution) => {
  const triggers = workflowDefinition?.triggers;
  if (!triggers?.length) return;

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
  timezone: string | undefined,
  now: Date
) => ({
  spaceId,
  workflowId,
  workflowUid,
  key,
  max,
  window,
  ...getQuotaWindow(window, timezone, now),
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
      if (!quota || keys.has(key)) return;
      keys.add(key);
      buckets.push(
        quotaBucket(
          { spaceId, workflowId: id, workflowUid },
          { ...quota, key },
          definition.settings?.timezone,
          now
        )
      );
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
  if (execution.isTestRun || execution.isEphemeral || execution.status !== ExecutionStatus.PENDING)
    return;
  const trigger = resolveTrigger(execution);
  if (!trigger?.quota) return;
  const { quota } = trigger;
  if (quota.condition && !evaluateKql(quota.condition, { event: execution.context?.event ?? {} })) {
    return;
  }
  return { ...quota, key: quota.key ?? trigger.type };
};

const admit = (run: Execution, { key, max, window, resetsAt }: QuotaBucket, used: number) => {
  if (used < max) {
    run.quotaKey = key;
    return;
  }
  run.status = ExecutionStatus.SKIPPED;
  run.cancelRequested = true;
  run.cancelledBy = 'system';
  run.cancelledAt = new Date().toISOString();
  run.finishedAt = run.cancelledAt;
  run.cancellationReason = `Trigger quota reached (max ${max} per ${window}, key "${key}"). Resets at ${resetsAt}.`;
};

/** Hold both locks until the admission decision is searchable, including concurrency drops. */
export const withExecutionAdmission = async <T>(
  repository: QuotaReader,
  execution: Execution,
  persist: () => Promise<T>
): Promise<T> => {
  const lock = getConcurrencyGroupLock();
  const { spaceId, workflowId, concurrencyGroupKey } = execution;
  const quota = matchingQuota(execution);
  return withConcurrencyGroupLock(lock, spaceId, concurrencyGroupKey, async () => {
    if (!quota) {
      if (concurrencyGroupKey && execution.status === ExecutionStatus.PENDING) {
        execution.createdAt = new Date().toISOString();
      }
      return persist();
    }
    return withConcurrencyGroupLock(
      lock,
      spaceId,
      JSON.stringify([workflowId, quota.key]),
      async () => {
        const now = new Date();
        execution.createdAt = now.toISOString();
        const bucket = quotaBucket(
          execution,
          quota,
          execution.workflowDefinition?.settings?.timezone,
          now
        );
        const [used] = await repository.countQuotaUsage([bucket]);
        admit(execution, bucket, used);
        return persist();
      },
      'quota'
    );
  });
};

/** Runs without concurrency checks share one search and one bulk write. */
export const applyTriggerQuotas = async (
  repository: QuotaReader,
  executions: readonly Execution[]
): Promise<void> => {
  const groups = new Map<string, { bucket: QuotaBucket; runs: Execution[] }>();
  executions.forEach((execution) => {
    const quota = matchingQuota(execution);
    if (!quota) return;
    const { spaceId, workflowId, workflowUid, workflowDefinition, createdAt } = execution;
    const id = JSON.stringify([spaceId, workflowId, workflowUid, quota.key]);
    const group = groups.get(id);
    if (group) {
      group.runs.push(execution);
    } else {
      const bucket = quotaBucket(
        execution,
        quota,
        workflowDefinition?.settings?.timezone,
        new Date(createdAt)
      );
      groups.set(id, { bucket, runs: [execution] });
    }
  });
  if (!groups.size) return;
  const entries = Array.from(groups.values());
  const counts = await repository.countQuotaUsage(entries.map(({ bucket }) => bucket));
  entries.forEach(({ bucket, runs }, index) => {
    runs.forEach((run, offset) => admit(run, bucket, counts[index] + offset));
  });
};
