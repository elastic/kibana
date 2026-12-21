/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { VersionedAttachment } from '@kbn/agent-builder-common';
import type { ActionCatalogEntry } from '@kbn/alertzero-common';
import {
  ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID,
  ALERTZERO_ACTION_KILL_PROCESS_WORKFLOW_ID,
  ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { MATCH_HOST, MATCH_TECHNIQUE_ID, matchRunResult } from '../common/match_run_shapes.fixture';
import { buildSseData, buildUnconfirmedSseData, type SseEntry } from '../common/sse_mapper';
import { decidePackageReport } from './decide_package_report';
import { readCurrentRunState, readUnconfirmedFindings } from './read_current_run_state';
import type { ProcessSelector } from './types';

const REPORT_ID = 'rpt-severity-1';
const run = matchRunResult('a confirmed technique plus a match on another');
const [confirmedEntry] = buildSseData(run, REPORT_ID, { spaceId: 'default' });
const [unconfirmedEntry] = buildUnconfirmedSseData(run, REPORT_ID, { spaceId: 'default' });

const asAttachment = ({ attachment_id: id, data }: SseEntry): VersionedAttachment => ({
  id,
  type: 'security.significant_security_event',
  current_version: 1,
  versions: [{ version: 1, created_at: '2026-07-30T15:00:00.000Z', content_hash: id, data }],
});

const confirmedAt = (severity: SseEntry['data']['severity']): VersionedAttachment =>
  asAttachment({ ...confirmedEntry, data: { ...confirmedEntry.data, severity } });

const suspectedAtCritical = (): VersionedAttachment => {
  const { data } = unconfirmedEntry;
  const [behavior] = data.hunt_result?.tier2?.behaviors ?? [];
  const unlinkedMatch = {
    ...behavior.unlinked_match,
    validation: { outcome: 'suspected', severity: 'critical', reason_code: 'attack' } as const,
  };
  return asAttachment({
    ...unconfirmedEntry,
    data: {
      ...data,
      severity: 'critical',
      hunt_result: data.hunt_result && {
        ...data.hunt_result,
        tier2: {
          status: 'behaviors_proposed',
          behaviors: [{ ...behavior, unlinked_match: unlinkedMatch }],
        },
      },
    },
  });
};

const [confirmedHost] = confirmedEntry.data.entities
  .filter(({ field }) => field === 'host.name')
  .map(({ value }) => value);

const iocMatchedProcess: ProcessSelector = {
  processKey: 'proc-1',
  processName: 'payload-runner',
  entityId: 'entity-1',
  hostName: confirmedHost,
  iocMatched: true,
};

const read = (attachments: VersionedAttachment[]) =>
  readCurrentRunState({
    attachments,
    reportId: REPORT_ID,
    runId: run.run_id,
    resolveHostEnrollment: async () => ({
      enrolled: true as const,
      agentId: 'agent-1',
      capabilities: ['isolation'],
      capabilitiesSource: 'reported' as const,
    }),
    rehydrateProcessSelectors: async () => [iocMatchedProcess],
  });

const hostInput: ActionCatalogEntry['inputSchema'] = {
  type: 'object',
  properties: { endpoint_ids: { type: 'array', items: { type: 'string' } } },
  required: ['endpoint_ids'],
};
const processInput: ActionCatalogEntry['inputSchema'] = {
  type: 'object',
  properties: {
    endpoint_ids: { type: 'array', items: { type: 'string' } },
    parameters: { type: 'object' },
  },
  required: ['endpoint_ids', 'parameters'],
};
const defendEntry = (
  workflowId: string,
  inputSchema: ActionCatalogEntry['inputSchema']
): ActionCatalogEntry => ({
  workflowId,
  approvalPolicy: 'autonomy-dependent',
  name: workflowId,
  category: 'respond',
  impact: 'high',
  inputSchema,
});
const DEFEND_CATALOG = [
  defendEntry(ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID, hostInput),
  defendEntry(ALERTZERO_ACTION_KILL_PROCESS_WORKFLOW_ID, processInput),
  defendEntry(ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID, processInput),
];
const DEFEND_IDS = DEFEND_CATALOG.map(({ workflowId }) => workflowId);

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
  const withSuspected = () => [confirmedAt('medium'), suspectedAtCritical()];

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
    expect(await read([suspectedAtCritical()])).toBeUndefined();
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
