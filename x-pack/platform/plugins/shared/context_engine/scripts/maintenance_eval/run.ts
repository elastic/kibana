/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';
import type { Client } from '@elastic/elasticsearch';
import {
  destOf,
  logLine,
  readJson,
  restoreDreamedKis,
  runWorkflow,
  waitForIdle,
  writeJson,
  type DumpedKi,
  type KibanaCall,
  type WorkflowRunSummary,
} from './helpers';
import { configureMaintenance } from './seed';
import { changedIds, dumpStore } from './store';

const RUN_TIMEOUT_MS = 60 * 60_000;
const EVERYTHING = '1970-01-01T00:00:00.000Z';

export interface ConflictKnobInputs {
  conflictResolution?: string;
  conflictPolicy?: string;
  conflictWinner?: string;
  minConfidence?: string;
  onTie?: string;
}

export interface MaintenancePass {
  mode: string;
  conflictResolution?: string;
  batches: WorkflowRunSummary[];
  changedIds: string[];
}

export interface MaintenanceRunLog {
  aiIndexId: string;
  dest: string;
  ranAt: string;
  conflictResolution?: string;
  conflictKnobs?: ConflictKnobInputs;
  passes: MaintenancePass[];
}

const assertStatus = (
  summary: WorkflowRunSummary,
  label: string,
  expectedStatus: 'completed' | 'cancelled' = 'completed'
): void => {
  if (summary.status !== expectedStatus) {
    throw new Error(
      `${label} ended with status "${summary.status}" (expected "${expectedStatus}"): ${summary.error ?? 'no error'}`
    );
  }
};

const runOneExecution = async (
  kibana: KibanaCall,
  workflowId: string,
  inputs: Record<string, string | boolean | undefined>,
  label: string,
  expectedStatus: 'completed' | 'cancelled' = 'completed'
): Promise<WorkflowRunSummary> => {
  await waitForIdle(kibana, workflowId, RUN_TIMEOUT_MS);
  const summary = await runWorkflow(kibana, workflowId, inputs, RUN_TIMEOUT_MS);
  const out = summary.output ?? {};
  logLine(
    `  ${label}: ${summary.status} in ${Math.round(summary.durationMs / 1000)}s ` +
      `(reviewed=${out.reviewed ?? 0}, written=${out.written ?? 0}, ` +
      `merged=${out.merged ?? 0}, superseded=${out.superseded ?? 0}, ` +
      `rewritten=${out.rewritten ?? 0}, summarized=${out.summarized ?? 0}, ` +
      `tombstoned=${out.tombstoned ?? 0}, needs_review=${out.needs_review ?? 0}, ` +
      `rejected=${out.rejected ?? 0})`
  );
  assertStatus(summary, label, expectedStatus);
  return summary;
};

const workflowConflictInputs = (
  knobs?: ConflictKnobInputs
): Record<string, string | boolean | undefined> => ({
  ...(knobs?.conflictResolution && { conflict_resolution: knobs.conflictResolution }),
  ...(knobs?.conflictPolicy && { conflict_policy: knobs.conflictPolicy }),
  ...(knobs?.conflictWinner && { conflict_winner: knobs.conflictWinner }),
  ...(knobs?.minConfidence && { min_confidence: knobs.minConfidence }),
  ...(knobs?.onTie && { on_tie: knobs.onTie }),
});

export const runMaintenancePasses = async ({
  esClient,
  kibana,
  aiIndexId,
  space,
  connectorId,
  batchSize,
  outDir,
  seededSnapshotPath,
  skipReadOnlyChecks,
  existingApplyWorkflowId,
  knobs,
}: {
  esClient: Client;
  kibana: KibanaCall;
  aiIndexId: string;
  space: string;
  connectorId?: string;
  batchSize: number;
  outDir: string;
  seededSnapshotPath?: string;
  skipReadOnlyChecks?: boolean;
  existingApplyWorkflowId?: string;
  knobs?: ConflictKnobInputs;
}): Promise<{ log: MaintenanceRunLog; applyWorkflowId: string }> => {
  const dest = destOf(aiIndexId);
  if (seededSnapshotPath) {
    const raw = readJson<DumpedKi[] | { kis: DumpedKi[] }>(seededSnapshotPath);
    const kis = Array.isArray(raw) ? raw : raw.kis;
    logLine(
      `Restoring ${kis.length} seeded KIs before ${knobs?.conflictResolution ?? 'default'} run...`
    );
    await restoreDreamedKis(esClient, dest, kis, space);
  }

  const before = await dumpStore(esClient, dest);
  writeJson(path.join(outDir, 'before.json'), {
    aiIndexId,
    dest,
    dumpedAt: new Date().toISOString(),
    kis: before,
  });

  const passes: MaintenancePass[] = [];
  const conflictInputs = workflowConflictInputs(knobs);

  if (!skipReadOnlyChecks) {
    const { maintenanceWorkflowId: reportWorkflowId } = await configureMaintenance(
      kibana,
      aiIndexId,
      connectorId,
      { mode: 'report', batchSize, ...knobs }
    );
    logLine('Running report pass (must not write)...');
    const reportBatch = await runOneExecution(
      kibana,
      reportWorkflowId,
      { since: EVERYTHING, ...conflictInputs },
      'report'
    );
    const afterReport = await dumpStore(esClient, dest);
    passes.push({
      mode: 'report',
      conflictResolution: knobs?.conflictResolution,
      batches: [reportBatch],
      changedIds: changedIds(before, afterReport),
    });

    logLine('Running dry_run pass (must not write)...');
    const dryRunBatch = await runOneExecution(
      kibana,
      reportWorkflowId,
      { since: EVERYTHING, dry_run: true, ...conflictInputs },
      'dry_run',
      'cancelled'
    );
    const afterDryRun = await dumpStore(esClient, dest);
    passes.push({
      mode: 'dry_run',
      conflictResolution: knobs?.conflictResolution,
      batches: [dryRunBatch],
      changedIds: changedIds(afterReport, afterDryRun),
    });
  }

  const maintenanceWorkflowId =
    existingApplyWorkflowId ??
    (
      await configureMaintenance(kibana, aiIndexId, connectorId, {
        mode: 'apply',
        batchSize,
        ...knobs,
      })
    ).maintenanceWorkflowId;

  const labelSuffix = knobs?.conflictResolution ? ` (${knobs.conflictResolution})` : '';
  logLine(`Running apply pass 1${labelSuffix}...`);
  const pass1Batch = await runOneExecution(
    kibana,
    maintenanceWorkflowId,
    { since: EVERYTHING, ...conflictInputs },
    `apply-1${labelSuffix}`
  );
  const afterPass1 = await dumpStore(esClient, dest);
  writeJson(path.join(outDir, 'after_pass1.json'), {
    aiIndexId,
    dest,
    dumpedAt: new Date().toISOString(),
    kis: afterPass1,
  });
  passes.push({
    mode: 'apply-1',
    conflictResolution: knobs?.conflictResolution,
    batches: [pass1Batch],
    changedIds: changedIds(before, afterPass1),
  });

  logLine(`Running apply pass 2 (convergence)${labelSuffix}...`);
  const pass2Batch = await runOneExecution(
    kibana,
    maintenanceWorkflowId,
    { ...conflictInputs },
    `apply-2${labelSuffix}`
  );
  const afterPass2 = await dumpStore(esClient, dest);
  writeJson(path.join(outDir, 'after_pass2.json'), {
    aiIndexId,
    dest,
    dumpedAt: new Date().toISOString(),
    kis: afterPass2,
  });
  passes.push({
    mode: 'apply-2',
    conflictResolution: knobs?.conflictResolution,
    batches: [pass2Batch],
    changedIds: changedIds(afterPass1, afterPass2),
  });

  const log: MaintenanceRunLog = {
    aiIndexId,
    dest,
    ranAt: new Date().toISOString(),
    conflictResolution: knobs?.conflictResolution,
    conflictKnobs: knobs,
    passes,
  };
  writeJson(path.join(outDir, 'runs.json'), log);
  return { log, applyWorkflowId: maintenanceWorkflowId };
};
