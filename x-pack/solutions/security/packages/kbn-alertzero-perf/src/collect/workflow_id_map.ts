/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Legacy workflow ids → the id that replaced them for Worker-path comparisons.
 *
 * Alert Triage used to call the standalone Alert Analysis workflow; that path now
 * runs `system-security-floor-alert-analysis` (#309493). Baseline collects that still
 * emit the old id should be remapped before lining up per-Worker rates with current runs.
 */
export const LEGACY_WORKFLOW_IDS_TO_CURRENT: Readonly<Record<string, string>> = {
  'system-security-alert-analysis': 'system-security-floor-alert-analysis',
};

/** Returns the current canonical workflow id, or the input when it is already current. */
export const canonicalizeWorkflowId = (workflowId: string): string =>
  LEGACY_WORKFLOW_IDS_TO_CURRENT[workflowId] ?? workflowId;

export interface WorkflowRunsCompareRow {
  workflowId: string;
  /** Present when the row was remapped from a legacy id. */
  workflowIdSource?: string;
  runs: number;
  completed: number;
  failed: number;
  skipped: number;
  cancelled?: number;
  running?: number;
}

type NumericField = 'runs' | 'completed' | 'failed' | 'skipped' | 'cancelled' | 'running';

const addOptional = (
  target: WorkflowRunsCompareRow,
  field: NumericField,
  value: number | undefined
): void => {
  if (value === undefined) return;
  target[field] = (target[field] ?? 0) + value;
};

/**
 * Groups `workflow_runs` rows onto canonical ids so a November baseline that still
 * recorded `system-security-alert-analysis` lines up with today's floor analysis id.
 * When both a legacy and a current id appear in the same set, their counts are summed.
 */
export const mergeWorkflowRunsByCanonicalId = (
  rows: ReadonlyArray<{
    workflowId: string;
    runs: number;
    completed: number;
    failed: number;
    skipped: number;
    cancelled?: number;
    running?: number;
  }>
): WorkflowRunsCompareRow[] => {
  const byId = new Map<string, WorkflowRunsCompareRow>();

  for (const row of rows) {
    const canonical = canonicalizeWorkflowId(row.workflowId);
    const existing = byId.get(canonical);
    if (!existing) {
      byId.set(canonical, {
        workflowId: canonical,
        ...(canonical !== row.workflowId ? { workflowIdSource: row.workflowId } : {}),
        runs: row.runs,
        completed: row.completed,
        failed: row.failed,
        skipped: row.skipped,
        ...(row.cancelled !== undefined ? { cancelled: row.cancelled } : {}),
        ...(row.running !== undefined ? { running: row.running } : {}),
      });
    } else {
      existing.runs += row.runs;
      existing.completed += row.completed;
      existing.failed += row.failed;
      existing.skipped += row.skipped;
      addOptional(existing, 'cancelled', row.cancelled);
      addOptional(existing, 'running', row.running);
      if (canonical !== row.workflowId && !existing.workflowIdSource) {
        existing.workflowIdSource = row.workflowId;
      }
    }
  }

  return [...byId.values()].sort((a, b) => b.runs - a.runs);
};

/** Adds `workflow_id_canonical` on every `workflow_runs` result row that has a workflowId. */
export const withCanonicalWorkflowIds = <T extends Record<string, unknown>>(
  docs: readonly T[]
): Array<T & { workflow_id_canonical?: string }> =>
  docs.map((doc) => {
    if (doc.metric !== 'workflow_runs' || typeof doc.workflowId !== 'string') {
      return doc;
    }
    return {
      ...doc,
      workflow_id_canonical: canonicalizeWorkflowId(doc.workflowId),
    };
  });
