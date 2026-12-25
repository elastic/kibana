/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { VersionedAttachment } from '@kbn/agent-builder-common';
import {
  ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID,
  ALERTZERO_ACTION_KILL_PROCESS_WORKFLOW_ID,
  ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import {
  MATCH_HOST,
  MATCH_TECHNIQUE_ID,
  findingAttachments,
  matchRunResult,
} from '../common/match_run_shapes.fixture';
import {
  DEFEND_CATALOG,
  DEFEND_IDS,
  confirmedProcess,
  enrolled,
  suspectedAt,
  withSeverity,
  withValidatedMatches,
} from '../common/match_validation.fixture';
import { decidePackageReport } from './decide_package_report';
import { readCurrentRunState, readUnconfirmedFindings } from './read_current_run_state';

const REPORT_ID = 'rpt-severity-1';
const run = matchRunResult('a confirmed technique plus a match on another');
const {
  confirmed: [confirmedFinding],
} = findingAttachments(run, REPORT_ID);
const {
  unconfirmed: [suspectedFinding],
} = findingAttachments(withValidatedMatches(run, suspectedAt('critical')), REPORT_ID);

const confirmedAt = (severity: 'medium' | 'critical'): VersionedAttachment =>
  withSeverity(severity)(confirmedFinding);

const read = (attachments: VersionedAttachment[]) =>
  readCurrentRunState({
    attachments,
    reportId: REPORT_ID,
    runId: run.run_id,
    resolveHostEnrollment: enrolled,
    rehydrateProcessSelectors: async () => [confirmedProcess],
  });

const mintedDefendActions = async (attachments: VersionedAttachment[]): Promise<string[]> => {
  const state = await read(attachments);
  if (!state) {
    return [];
  }
  const { proposals } = decidePackageReport({
    conversationId: 'conv-1',
    state,
    catalog: { ok: true, actions: DEFEND_CATALOG },
  });
  return proposals.flatMap(({ actionWorkflowId }) =>
    actionWorkflowId !== undefined && DEFEND_IDS.includes(actionWorkflowId)
      ? [actionWorkflowId]
      : []
  );
};

describe('packaging beside an unconfirmed finding at critical that carries an outcome', () => {
  const withSuspected = () => [confirmedAt('medium'), suspectedFinding];

  it('still reads the unconfirmed finding, by its technique, hosts and outcome', () => {
    expect(
      readUnconfirmedFindings({
        attachments: withSuspected(),
        reportId: REPORT_ID,
        runId: run.run_id,
      })
    ).toEqual({ [MATCH_TECHNIQUE_ID]: { hosts: [MATCH_HOST], suspectedSeverity: 'critical' } });
  });

  it('builds the run state from the confirmed finding alone, at its medium severity', async () => {
    const state = await read(withSuspected());

    expect(state?.severity).toBe('medium');
    expect(state).toEqual(await read([confirmedAt('medium')]));
  });

  it('builds no run state from the unconfirmed finding on its own', async () => {
    expect(await read([suspectedFinding])).toBeUndefined();
  });

  it('proposes no critical-severity kill or isolate for the confirmed host', async () => {
    expect(await mintedDefendActions(withSuspected())).toEqual([
      ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID,
    ]);
  });

  it('proposes the critical-severity kill and isolate when the confirmed finding itself is critical', async () => {
    expect(await mintedDefendActions([confirmedAt('critical')])).toEqual([
      ALERTZERO_ACTION_KILL_PROCESS_WORKFLOW_ID,
      ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID,
    ]);
  });
});
