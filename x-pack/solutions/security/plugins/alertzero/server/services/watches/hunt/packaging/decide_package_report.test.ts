/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionCatalogEntry } from '@kbn/alertzero-common';
import {
  ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID,
  ALERTZERO_ACTION_KILL_PROCESS_WORKFLOW_ID,
  ALERTZERO_ACTION_MEMORY_DUMP_WORKFLOW_ID,
  ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { v5 as uuidv5 } from 'uuid';
import { buildProposalSubjectKey, PROPOSAL_SUBJECT_UUID_NAMESPACE } from '../../../proposals/dedup';
import {
  buildActionInput,
  buildMatchReviewProposal,
  buildProposalSummaryBullets,
  canFillRespondAction,
  collectSubjects,
  decideMatchHandling,
  decidePackageReport,
  type MatchRunFacts,
} from './decide_package_report';
import {
  MAX_SUMMARY_BULLETS_CHARS,
  MAX_SUMMARY_PROPOSAL_BULLETS,
} from '../../../../../common/workers/continuous_threat_hunt/package_report';
import type {
  CurrentRunHost,
  CurrentRunState,
  ProcessSelector,
  Subject,
  UnconfirmedMatch,
} from './types';

// Fake ids: these exercise the generic fan-out, which governs any fillable action the
// selection table does not name.
const isolateHost: ActionCatalogEntry = {
  workflowId: 'system-security-action-isolate-host',
  approvalPolicy: 'autonomy-dependent',
  name: 'Isolate host',
  category: 'respond',
  impact: 'high',
  inputSchema: {
    type: 'object',
    properties: {
      endpoint_ids: { type: 'array', items: { type: 'string' } },
    },
    required: ['endpoint_ids'],
  },
};

const killProcess: ActionCatalogEntry = {
  workflowId: 'system-security-action-kill-process',
  approvalPolicy: 'autonomy-dependent',
  name: 'Kill process',
  category: 'respond',
  impact: 'high',
  inputSchema: {
    type: 'object',
    properties: {
      endpoint_ids: { type: 'array', items: { type: 'string' } },
      parameters: { type: 'object' },
    },
    required: ['endpoint_ids', 'parameters'],
  },
};

const suspendProcess: ActionCatalogEntry = {
  workflowId: 'system-security-action-suspend-process',
  approvalPolicy: 'autonomy-dependent',
  name: 'Suspend process',
  category: 'respond',
  impact: 'high',
  inputSchema: {
    type: 'object',
    properties: {
      endpoint_ids: { type: 'array', items: { type: 'string' } },
      parameters: { type: 'object' },
    },
    required: ['endpoint_ids', 'parameters'],
  },
};

/** Required field `buildActionInput` has no way to supply — neither endpoint_ids nor parameters. */
const quarantineFileWithJustification: ActionCatalogEntry = {
  workflowId: 'system-security-action-quarantine-file',
  approvalPolicy: 'autonomy-dependent',
  name: 'Quarantine file',
  category: 'respond',
  impact: 'medium',
  inputSchema: {
    type: 'object',
    properties: {
      endpoint_ids: { type: 'array', items: { type: 'string' } },
      justification: { type: 'string' },
    },
    required: ['endpoint_ids', 'justification'],
  },
};

const configureAction: ActionCatalogEntry = {
  workflowId: 'system-security-action-configure-something',
  approvalPolicy: 'autonomy-dependent',
  name: 'Configure',
  category: 'configure',
  inputSchema: {
    type: 'object',
    properties: {
      endpoint_ids: { type: 'array', items: { type: 'string' } },
    },
    required: ['endpoint_ids'],
  },
};

// An installed catalog can still carry the retired "Set asset criticality" action from before it
// was removed. Packaging must never fill it: criticality is the customer's to set.
const staleSetAssetCriticality: ActionCatalogEntry = {
  workflowId: 'system-alertzero-action-set-asset-criticality',
  approvalPolicy: 'autonomy-dependent',
  name: 'Set asset criticality',
  category: 'respond',
  impact: 'low',
  inputSchema: {
    type: 'object',
    properties: {
      id_field: { type: 'string', enum: ['user.name', 'service.name'] },
      id_value: { type: 'string' },
      criticality_level: { type: 'string' },
    },
    required: ['id_field', 'id_value'],
  },
};

// Real ids: these go through the selection table.
const hostSchema = isolateHost.inputSchema;
const processSchema = killProcess.inputSchema;
const defendIsolate: ActionCatalogEntry = {
  workflowId: ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID,
  approvalPolicy: 'autonomy-dependent',
  name: 'Isolate host',
  category: 'respond',
  impact: 'high',
  inputSchema: hostSchema,
};
const defendKill: ActionCatalogEntry = {
  workflowId: ALERTZERO_ACTION_KILL_PROCESS_WORKFLOW_ID,
  approvalPolicy: 'autonomy-dependent',
  name: 'Kill process',
  category: 'respond',
  impact: 'high',
  inputSchema: processSchema,
};
const defendSuspend: ActionCatalogEntry = {
  workflowId: ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID,
  approvalPolicy: 'autonomy-dependent',
  name: 'Suspend process',
  category: 'respond',
  impact: 'medium',
  inputSchema: processSchema,
};
const defendMemoryDump: ActionCatalogEntry = {
  workflowId: ALERTZERO_ACTION_MEMORY_DUMP_WORKFLOW_ID,
  approvalPolicy: 'autonomy-dependent',
  name: 'Dump memory of process',
  category: 'investigate',
  impact: 'low',
  inputSchema: processSchema,
};
const defendCatalog = [defendIsolate, defendKill, defendSuspend, defendMemoryDump];

/** The forensics handoff: `investigate`, no `endpoint_ids`, required ids of its own. */
const forensicsHandoff: ActionCatalogEntry = {
  workflowId: 'system-alertzero-action-handoff-to-forensics',
  approvalPolicy: 'autonomy-dependent',
  name: 'Run a deep forensics investigation',
  category: 'investigate',
  impact: 'medium',
  inputSchema: {
    type: 'object',
    properties: {
      ai_index_id: { type: 'string' },
      attack_discovery_id: { type: 'string' },
      investigation_id: { type: 'string' },
    },
    required: ['attack_discovery_id', 'investigation_id'],
  },
};

const enrolledHost = (
  name: string,
  agentId: string,
  capabilities: string[] = ['isolation'],
  capabilitiesSource: CurrentRunHost['capabilitiesSource'] = 'reported'
): CurrentRunHost => ({ name, enrolled: true, agentId, capabilities, capabilitiesSource });

const selector = (
  overrides: Partial<ProcessSelector> & Pick<ProcessSelector, 'processKey' | 'processName'>
): ProcessSelector => ({ hostName: 'host-a', iocMatched: false, ...overrides });

const baseHitState = (overrides: Partial<CurrentRunState> = {}): CurrentRunState => ({
  runId: 'run-1',
  reportId: 'rpt-1',
  sseCount: 1,
  hasConfirmedHit: true,
  severity: 'high',
  confidence: 0.7,
  titles: ['Shadow admin AssumeRole'],
  evidenceLines: ['Tier 1 hits in cloudtrail'],
  techniques: ['T1078.004'],
  findings: [],
  techniqueNames: {},
  users: [],
  corroboratedTechniques: ['T1078.004'],
  hosts: [enrolledHost('host-a', 'agent-a')],
  processSelectors: [],
  // Fully-covered defaults: no recommendation trigger fires unless a test overrides one.
  services: [],
  hasIocIndicator: false,
  hasUnnamedIdentityEntity: false,
  allEventsActionable: true,
  hasProcessBearingEvent: false,
  manualRemediation: [],
  evidence: { tier1HitCount: 4, tier2Confirmed: [] },
  ...overrides,
});

describe('decidePackageReport', () => {
  const conversationId = 'conv-1';

  it('dismisses a clean run with no proposals', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({ hasConfirmedHit: false, hosts: [] }),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(result.dismiss).toBe(true);
    expect(result.proposals).toEqual([]);
    expect(result.closureSummary).toContain('No confirmed hits');
  });

  it('mints one proposal per eligible host × fillable respond action', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({
        hosts: [enrolledHost('host-a', 'agent-a'), enrolledHost('host-b', 'agent-b')],
      }),
      catalog: { ok: true, actions: [isolateHost, configureAction] },
    });
    expect(result.dismiss).toBe(false);
    expect(result.proposals).toHaveLength(2);
    expect(result.proposals.map((p) => p.actionWorkflowId).sort()).toEqual([
      isolateHost.workflowId,
      isolateHost.workflowId,
    ]);
    expect(result.proposals.every((p) => p.actionInput?.endpoint_ids)).toBe(true);
    expect(new Set(result.proposals.map((p) => p.subjectKey)).size).toBe(2);
    expect(result.proposals.map((p) => p.title).sort()).toEqual([
      'Isolate host host-a',
      'Isolate host host-b',
    ]);
  });

  it('does not drop or duplicate subject keys when catalog order changes', () => {
    const state = baseHitState({
      processSelectors: [selector({ pid: 4242, processKey: 'pid:4242', processName: 'proc.exe' })],
    });
    const a = decidePackageReport({
      conversationId,
      state,
      catalog: { ok: true, actions: [isolateHost, killProcess] },
    });
    const b = decidePackageReport({
      conversationId,
      state,
      catalog: { ok: true, actions: [killProcess, isolateHost] },
    });
    expect(a.proposals.map((p) => p.subjectKey).sort()).toEqual(
      b.proposals.map((p) => p.subjectKey).sort()
    );
    expect(new Set(a.proposals.map((p) => p.subjectKey)).size).toBe(a.proposals.length);
  });

  it('mints a recommendation instead of an executable proposal when the hit is hostless', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({ hosts: [] }),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(result.dismiss).toBe(false);
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].actionWorkflowId).toBeUndefined();
    expect(result.proposals[0].title).toBe('Analyst recommendation');
    expect(result.proposals[0].confidence).toBe('medium');
    expect(result.proposals[0].comment).toContain('No respond action could be filled');
  });

  it('mints a recommendation naming unenrolled hosts', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({
        hosts: [{ name: 'ghost', enrolled: false, capabilities: [] }],
      }),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].title).toBe('Analyst recommendation');
    expect(result.proposals[0].comment).toContain('ghost');
  });

  it('mints no executable action for a run whose evidence is all on a remote cluster', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({
        hosts: [{ name: 'ubuntu', enrolled: false, capabilities: [] }],
        allEventsActionable: false,
        hasProcessBearingEvent: false,
      }),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].actionWorkflowId).toBeUndefined();
    expect(result.proposals[0].title).toBe('Analyst recommendation');
  });

  it('mints executable plus a recommendation when some hosts are unenrolled (trigger: partial enrollment)', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({
        hosts: [
          enrolledHost('host-a', 'agent-a'),
          { name: 'ghost', enrolled: false, capabilities: [] },
        ],
      }),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(result.proposals).toHaveLength(2);
    expect(result.proposals.some((p) => p.actionWorkflowId === isolateHost.workflowId)).toBe(true);
    expect(result.proposals.some((p) => p.title === 'Isolate host host-a')).toBe(true);
    const recommendation = result.proposals.find((p) => p.title === 'Analyst recommendation');
    expect(recommendation).toBeDefined();
    expect(recommendation?.comment).toContain('ghost');
    expect(recommendation?.comment).toContain('not enrolled');
  });

  it('packages a remote-only host as a recommendation naming its cluster, beside the local host action', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({
        hosts: [
          enrolledHost('host-a', 'agent-a'),
          { name: 'ubuntu', enrolled: false, capabilities: [], remoteClusters: ['infosec_zocalo'] },
        ],
      }),
      catalog: { ok: true, actions: [isolateHost] },
    });

    expect(result.proposals.map((p) => p.title).sort()).toEqual([
      'Analyst recommendation',
      'Isolate host host-a',
    ]);
    const recommendation = result.proposals.find((p) => p.title === 'Analyst recommendation');
    expect(recommendation?.comment).toContain(
      "Host ubuntu (infosec_zocalo) was seen only on a remote cluster, so response actions from this deployment can't reach it."
    );
    // It was never looked up in local Fleet, so "not enrolled" would be unchecked.
    expect(recommendation?.comment).not.toContain('not enrolled');
  });

  it('names local unenrolled and remote-only hosts on separate lines', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({
        hosts: [
          { name: 'ghost', enrolled: false, capabilities: [] },
          { name: 'ubuntu', enrolled: false, capabilities: [], remoteClusters: ['b', 'c'] },
          { name: 'db-1', enrolled: false, capabilities: [], remoteClusters: ['d'] },
        ],
      }),
      catalog: { ok: true, actions: [isolateHost] },
    });

    const [recommendation] = result.proposals;
    expect(recommendation.comment).toContain(
      'Host ghost is not enrolled, so no Defend action reaches it.'
    );
    expect(recommendation.comment).toContain(
      "Hosts ubuntu (b, c), db-1 (d) were seen only on a remote cluster, so response actions from this deployment can't reach them."
    );
  });

  it('mints a recommendation when the catalog errors (trigger: no executable proposal at all)', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState(),
      catalog: { ok: false, reason: 'catalog_error' },
    });
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].title).toBe('Analyst recommendation');
  });

  it('mints a recommendation when zero respond actions are installed (trigger: no executable proposal at all)', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState(),
      catalog: { ok: true, actions: [configureAction] },
    });
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].title).toBe('Analyst recommendation');
  });

  it('mints a recommendation when process fields are absent for the only fillable actions (trigger: no executable proposal at all)', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({ processSelectors: [] }),
      catalog: { ok: true, actions: [killProcess, suspendProcess] },
    });
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].title).toBe('Analyst recommendation');
  });

  it('treats a required field the builder cannot supply as unfillable', () => {
    // `canFillRespondAction` only checked `parameters`; a schema requiring anything else
    // (here `justification`) used to mint as executable anyway and fail after approval.
    expect(
      canFillRespondAction({
        entry: quarantineFileWithJustification,
        subject: {
          kind: 'host',
          value: 'host-a',
          reachable: true,
          host: {
            name: 'host-a',
            enrolled: true,
            agentId: 'agent-a',
            capabilities: [],
            capabilitiesSource: 'reported',
          },
        },
      })
    ).toBe(false);
  });

  it('mints a recommendation instead of an executable proposal when a required field cannot be filled (trigger: no executable proposal at all)', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState(),
      catalog: { ok: true, actions: [quarantineFileWithJustification] },
    });
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].title).toBe('Analyst recommendation');
  });

  it('mints executable isolate-host plus a recommendation when a process-bearing finding has no selector (trigger: process uncovered)', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({ hasProcessBearingEvent: true, processSelectors: [] }),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(result.proposals).toHaveLength(2);
    expect(result.proposals.some((p) => p.actionWorkflowId === isolateHost.workflowId)).toBe(true);
    const recommendation = result.proposals.find((p) => p.title === 'Analyst recommendation');
    expect(recommendation?.comment).toContain('could not be resolved to a live process');
  });

  it('mints executable plus a recommendation when evidence fell outside the actionable indices (trigger: not host-scoped)', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({ allEventsActionable: false }),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(result.proposals).toHaveLength(2);
    const recommendation = result.proposals.find((p) => p.title === 'Analyst recommendation');
    // Names what was observed; an empty actionable set is also what a degraded mapping
    // classifier leaves behind, so the line must not conclude the finding is not host-scoped.
    expect(recommendation?.comment).toContain('not known to carry a process identity');
    expect(recommendation?.comment).not.toContain('is not host-scoped');
    expect(recommendation?.comment).not.toContain('implicated');
  });

  it('mints executable plus a recommendation when evidence really is not host-scoped (trigger: ioc indicator)', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({ hasIocIndicator: true }),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(result.proposals).toHaveLength(2);
    const recommendation = result.proposals.find((p) => p.title === 'Analyst recommendation');
    expect(recommendation?.comment).toContain('not host-scoped');
  });

  it('mints executable plus a recommendation when an identity is named by a field this run cannot resolve (trigger: unnamed identity entity)', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({ hasUnnamedIdentityEntity: true }),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(result.proposals).toHaveLength(2);
    const recommendation = result.proposals.find((p) => p.title === 'Analyst recommendation');
    expect(recommendation?.comment).toContain('not host-scoped');
  });

  it('names a single implicated user in the recommendation (trigger: identity)', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({ users: ['dev-user'] }),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(result.proposals).toHaveLength(2);
    const recommendation = result.proposals.find((p) => p.title === 'Analyst recommendation');
    expect(recommendation?.comment).toContain(
      'Identity dev-user (user) is implicated; a host action does not reach it.'
    );
    expect(recommendation?.comment).not.toContain('outside the indices');
  });

  it('names users and services together in the recommendation (trigger: identity)', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({ users: ['dev-user'], services: ['escalated-role'] }),
      catalog: { ok: true, actions: [isolateHost] },
    });
    const recommendation = result.proposals.find((p) => p.title === 'Analyst recommendation');
    expect(recommendation?.comment).toContain(
      'Identities dev-user (user) and escalated-role (service) are implicated; a host action does not reach them.'
    );
  });

  it('names users and services in the closure summary after hosts', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({ users: ['dev-user'], services: ['escalated-role'] }),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(result.closureSummary).toContain(
      'Confirmed hit. Hosts: host-a. Users: dev-user. Services: escalated-role.'
    );
  });

  it('omits the Users and Services parts of the closure summary when there are none', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState(),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(result.closureSummary).toContain('Confirmed hit. Hosts: host-a. Evidence:');
    expect(result.closureSummary).not.toContain('Users:');
    expect(result.closureSummary).not.toContain('Services:');
  });

  it('mints no recommendation when every host is enrolled, covered, and host-scoped', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState(),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].actionWorkflowId).toBe(isolateHost.workflowId);
    expect(result.proposals.some((p) => p.title === 'Analyst recommendation')).toBe(false);
  });

  it('lifts manual_remediation lines into the recommendation comment', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({ hosts: [], manualRemediation: ['Rotate credentials for role X.'] }),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(result.proposals[0].comment).toContain('Rotate credentials for role X.');
  });

  it('mints the same recommendation subject key on a rerun of the same conversation', () => {
    const a = decidePackageReport({
      conversationId,
      state: baseHitState({ hosts: [] }),
      catalog: { ok: true, actions: [isolateHost] },
    });
    const b = decidePackageReport({
      conversationId,
      state: baseHitState({ hosts: [] }),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(a.proposals[0].subjectKey).toBe(b.proposals[0].subjectKey);
  });

  const processSubject = (
    processSelector: CurrentRunState['processSelectors'][number]
  ): Subject => ({
    kind: 'process',
    value: processSelector.processName,
    reachable: true,
    host: {
      name: 'host-a',
      enrolled: true,
      agentId: 'agent-a',
      capabilities: [],
      capabilitiesSource: 'reported',
    },
    processSelector,
  });

  it('treats a bare pid, without entity_id, as unfillable for a process-scoped action', () => {
    expect(
      canFillRespondAction({
        entry: killProcess,
        subject: processSubject({
          pid: 100,
          processKey: 'pid:100',
          hostName: 'host-a',
          processName: 'a.exe',
          iocMatched: false,
        }),
      })
    ).toBe(false);
  });

  it('treats entity_id as fillable for a process-scoped action', () => {
    expect(
      canFillRespondAction({
        entry: killProcess,
        subject: processSubject({
          entityId: 'ent-9',
          processKey: 'entity:ent-9',
          hostName: 'host-a',
          processName: 'b.exe',
          iocMatched: false,
        }),
      })
    ).toBe(true);
  });

  it('mints an executable kill action only for the selector carrying entity_id, not the bare-pid one', () => {
    // A bare pid is reused by the OS, so it can't safely back an executable action by the
    // time an analyst approves it (the gate's decision window is measured in days);
    // entity_id is Endpoint's durable per-process identity and doesn't have that problem.
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({
        processSelectors: [
          selector({ pid: 100, processKey: 'pid:100', processName: 'a.exe' }),
          selector({ entityId: 'ent-9', processKey: 'entity:ent-9', processName: 'b.exe' }),
        ],
      }),
      catalog: { ok: true, actions: [killProcess] },
    });
    const executable = result.proposals.filter(
      (p) => p.actionWorkflowId === killProcess.workflowId
    );
    expect(executable).toHaveLength(1);
    expect(executable[0].actionInput?.parameters).toEqual({ entity_id: 'ent-9' });
    expect(executable[0].title).toBe('Kill b.exe on host-a');
    expect(executable[0].comment).toContain('b.exe');
  });

  it('does not mint an executable action from a bare pid, even when it is the only process selector found (trigger: process uncovered, PID reuse)', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({
        hasProcessBearingEvent: true,
        processSelectors: [
          {
            pid: 100,
            processKey: 'pid:100',
            hostName: 'host-a',
            processName: 'a.exe',
            iocMatched: false,
          },
        ],
      }),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(result.proposals).toHaveLength(2);
    expect(
      result.proposals.some((p) => p.actionWorkflowId === 'system-security-action-kill-process')
    ).toBe(false);
    expect(result.proposals.some((p) => p.actionWorkflowId === isolateHost.workflowId)).toBe(true);
    const recommendation = result.proposals.find((p) => p.title === 'Analyst recommendation');
    expect(recommendation?.comment).toContain('could not be resolved to a live process');
  });

  it('never applies a process selector observed on one host to a different host', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({
        hosts: [enrolledHost('host-a', 'agent-a'), enrolledHost('host-b', 'agent-b')],
        processSelectors: [
          selector({ entityId: 'ent-1', processKey: 'entity:ent-1', processName: 'a.exe' }),
        ],
      }),
      catalog: { ok: true, actions: [killProcess] },
    });
    // host-a fills kill-process from its own selector; host-b, with no selector of its own,
    // mints nothing rather than borrowing host-a's.
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].hostName).toBe('host-a');
    expect(result.proposals[0].actionInput?.parameters).toEqual({ entity_id: 'ent-1' });
  });

  it('mints pinned host and process subject keys (frozen: a change renames every live proposal)', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({
        processSelectors: [
          {
            entityId: 'ent-4242',
            processKey: 'entity:ent-4242',
            hostName: 'host-a',
            processName: 'proc.exe',
            iocMatched: false,
          },
        ],
      }),
      catalog: { ok: true, actions: [isolateHost, killProcess] },
    });
    const byWorkflow = new Map(result.proposals.map((p) => [p.actionWorkflowId, p.subjectKey]));
    // uuidv5(`agent-a|system-security-action-isolate-host`) under the fixed namespace. No
    // Investigation in the material: that is what lets two of them share a Proposal.
    expect(byWorkflow.get(isolateHost.workflowId)).toBe('6f30494e-d19c-51d9-94b3-da6a6e4a17fd');
    // uuidv5(`agent-a|system-security-action-kill-process|entity:ent-4242`).
    expect(byWorkflow.get(killProcess.workflowId)).toBe('e7f4d23d-c0a4-57a8-804e-a1cbca13bc1c');
  });

  describe('which Investigation raised a proposal', () => {
    const decideIn = (
      investigationId: string,
      catalog: Parameters<typeof decidePackageReport>[0]['catalog']
    ) =>
      decidePackageReport({
        conversationId: investigationId,
        state: baseHitState(),
        catalog,
      });

    it('does not change the subject key of a host action: two Investigations on one host share it, so their proposals converge', () => {
      const catalog = { ok: true as const, actions: [isolateHost] };

      const first = decideIn('conv-1', catalog).proposals.map((p) => p.subjectKey);
      const second = decideIn('conv-2', catalog).proposals.map((p) => p.subjectKey);

      expect(first.length).toBeGreaterThan(0);
      expect(second).toEqual(first);
    });

    it('does change the key of the analyst recommendation, which has no host or action to share', () => {
      const catalog = { ok: false as const, reason: 'catalog_error' as const };

      const keyIn = (id: string) => decideIn(id, catalog).proposals.map((p) => p.subjectKey);

      expect(keyIn('conv-1')).toEqual(keyIn('conv-1'));
      expect(keyIn('conv-1')).not.toEqual(keyIn('conv-2'));
    });

    it('keeps one analyst recommendation key on an Investigation, whatever a run recommends', () => {
      const recommendationKey = (
        state: CurrentRunState,
        catalog: Parameters<typeof decidePackageReport>[0]['catalog']
      ) =>
        decidePackageReport({ conversationId: 'conv-1', state, catalog }).proposals.find(
          (proposal) => proposal.title === 'Analyst recommendation'
        )?.subjectKey;

      const keys = [
        recommendationKey(baseHitState({ hosts: [] }), { ok: true, actions: [isolateHost] }),
        recommendationKey(
          baseHitState({
            runId: 'run-2',
            techniques: ['T1098.004'],
            corroboratedTechniques: ['T1098.004'],
            hosts: [{ name: 'ghost', enrolled: false, capabilities: [] }],
            users: ['svc-deploy'],
          }),
          { ok: false, reason: 'catalog_error' }
        ),
      ];

      expect(keys).toEqual([expect.any(String), keys[0]]);
    });
  });

  it('carries subject and hostName on host and process mints', () => {
    const result = decidePackageReport({
      conversationId,
      state: baseHitState({
        processSelectors: [
          {
            entityId: 'ent-100',
            processKey: 'entity:ent-100',
            hostName: 'host-a',
            processName: 'a.exe',
            iocMatched: false,
          },
        ],
      }),
      catalog: { ok: true, actions: [isolateHost, killProcess] },
    });
    const isolate = result.proposals.find((p) => p.actionWorkflowId === isolateHost.workflowId);
    const kill = result.proposals.find((p) => p.actionWorkflowId === killProcess.workflowId);
    expect(isolate).toMatchObject({
      hostName: 'host-a',
      subject: { kind: 'host', value: 'host-a' },
    });
    expect(kill).toMatchObject({
      hostName: 'host-a',
      subject: { kind: 'process', value: 'a.exe' },
    });
  });

  describe('subject inference for catalog entries without `subjects`', () => {
    it('treats an entry whose schema has `parameters` as process-scoped and the rest as host-scoped', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({
          processSelectors: [
            {
              entityId: 'ent-100',
              processKey: 'entity:ent-100',
              hostName: 'host-a',
              processName: 'a.exe',
              iocMatched: false,
            },
          ],
        }),
        catalog: { ok: true, actions: [isolateHost, killProcess] },
      });
      expect(isolateHost.subjects).toBeUndefined();
      expect(killProcess.subjects).toBeUndefined();
      expect(result.proposals.map((p) => p.subject?.kind).sort()).toEqual(['host', 'process']);
    });

    it('never fills a host-inferred action from a user or service', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({ hosts: [], users: ['dev-user'], services: ['escalated-role'] }),
        catalog: { ok: true, actions: [isolateHost, killProcess] },
      });
      expect(result.proposals.map((p) => p.title)).toEqual(['Analyst recommendation']);
    });
  });

  describe('identities', () => {
    it('never mints a proposal for an implicated user or service, even from a stale catalog entry', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({
          users: ['dev-user'],
          services: ['escalated-role'],
          severity: 'critical',
        }),
        catalog: { ok: true, actions: [isolateHost, staleSetAssetCriticality] },
      });
      expect(
        result.proposals.some((p) => p.actionWorkflowId === staleSetAssetCriticality.workflowId)
      ).toBe(false);
      expect(result.proposals.every((p) => p.actionInput?.criticality_level === undefined)).toBe(
        true
      );
    });

    it('leaves a run with only identities to the analyst recommendation', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({ hosts: [], users: ['dev-user'] }),
        catalog: { ok: true, actions: [isolateHost, staleSetAssetCriticality] },
      });
      expect(result.proposals.map((p) => p.title)).toEqual(['Analyst recommendation']);
    });

    it('names the implicated identities in the recommendation without proposing to change them', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({ users: ['dev-user'], services: ['escalated-role'] }),
        catalog: { ok: true, actions: [isolateHost, staleSetAssetCriticality] },
      });
      const recommendation = result.proposals.find((p) => p.title === 'Analyst recommendation');
      expect(recommendation?.comment).toContain(
        'Identities dev-user (user) and escalated-role (service) are implicated; a host action does not reach them.'
      );
      expect(recommendation?.comment).not.toContain('Asset criticality is proposed');
    });
  });

  describe('collectSubjects', () => {
    it('yields each host, then its processes, with reachability', () => {
      const subjects = collectSubjects(
        baseHitState({
          hosts: [
            {
              name: 'host-a',
              enrolled: true,
              agentId: 'agent-a',
              capabilities: [],
              capabilitiesSource: 'reported',
            },
            { name: 'ghost', enrolled: false, capabilities: [] },
          ],
          processSelectors: [
            {
              pid: 7,
              processKey: 'pid:7',
              hostName: 'ghost',
              processName: 'g.exe',
              iocMatched: false,
            },
            {
              pid: 100,
              processKey: 'pid:100',
              hostName: 'host-a',
              processName: 'a.exe',
              iocMatched: false,
            },
          ],
        })
      );
      expect(subjects.map((s) => [s.kind, s.value, s.reachable])).toEqual([
        ['host', 'host-a', true],
        ['process', 'a.exe', true],
        ['host', 'ghost', false],
        ['process', 'g.exe', false],
      ]);
    });
  });

  describe('Defend selection table', () => {
    const ps1 = selector({
      entityId: 'ent-1',
      processKey: 'entity:ent-1',
      processName: 'powershell.exe',
    });
    const rundll = selector({
      entityId: 'ent-2',
      processKey: 'entity:ent-2',
      processName: 'rundll32.exe',
    });
    const withMemdump = enrolledHost('host-a', 'agent-a', ['isolation', 'memdump_process']);
    const kinds = (proposals: Array<{ actionWorkflowId?: string }>) =>
      proposals.map((p) => p.actionWorkflowId).sort();

    it('holds back a selected action by name when the process only has a pid', () => {
      const pidOnly = selector({ pid: 4242, processKey: 'pid:4242', processName: 'proc.exe' });
      const result = decidePackageReport({
        conversationId,
        // `ps1` has an entity_id, so `processUncovered` stays quiet: only the held-back line
        // tells the analyst the pid-only process was skipped.
        state: baseHitState({ hosts: [withMemdump], processSelectors: [ps1, pidOnly] }),
        catalog: { ok: true, actions: defendCatalog },
      });
      const recommendation = result.proposals.find((p) => !p.actionWorkflowId);
      expect(recommendation?.comment).toContain('`proc.exe` (PID 4242)');
      expect(recommendation?.comment).toContain('the process has no entity_id');
      expect(
        result.proposals.filter((p) => p.actionWorkflowId).every((p) => !p.title?.includes('4242'))
      ).toBe(true);
    });

    it('holds back kill by name when the kill action is not installed', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({
          hosts: [withMemdump],
          processSelectors: [ps1Attributed('T1486')],
          evidence: { tier1HitCount: 1, tier2Confirmed: [{ techniqueId: 'T1486', rowCount: 1 }] },
        }),
        catalog: {
          ok: true,
          actions: defendCatalog.filter(
            (a) => a.workflowId !== ALERTZERO_ACTION_KILL_PROCESS_WORKFLOW_ID
          ),
        },
      });
      const recommendation = result.proposals.find((p) => !p.actionWorkflowId);
      expect(recommendation?.comment).toContain('Kill was selected for');
      expect(recommendation?.comment).toContain('that action is not installed');
    });

    it('holds a warranted isolate back when the host does not report isolation', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({
          severity: 'critical',
          hosts: [enrolledHost('host-a', 'agent-a', [])],
          processSelectors: [ps1],
        }),
        catalog: { ok: true, actions: defendCatalog },
      });
      expect(kinds(result.proposals.filter((p) => p.actionWorkflowId))).not.toContain(
        ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID
      );
      expect(result.proposals.find((p) => !p.actionWorkflowId)?.comment).toContain(
        'does not report isolation'
      );
    });

    it('says the capabilities could not be read, not that the endpoint lacks them, when the metadata was unavailable', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({
          hosts: [enrolledHost('host-a', 'agent-a', [], 'unavailable')],
          processSelectors: [ps1, rundll],
        }),
        catalog: { ok: true, actions: defendCatalog },
      });
      const executable = result.proposals.filter((p) => p.actionWorkflowId);
      expect(kinds(executable)).toEqual([
        ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID,
        ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID,
      ]);
      expect(
        executable.every((p) =>
          p.comment.includes(
            "the endpoint's capabilities could not be read (memdump_process is not assumed)"
          )
        )
      ).toBe(true);
      const recommendation = result.proposals.find((p) => !p.actionWorkflowId);
      expect(recommendation?.comment).toContain('**Held back**');
      expect(recommendation?.comment).toContain(
        "the endpoint's capabilities could not be read (isolation is not assumed)"
      );
    });

    it('mints suspend+dump per process and isolate for two processes on a memdump-capable host, never kill', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({ hosts: [withMemdump], processSelectors: [ps1, rundll] }),
        catalog: { ok: true, actions: defendCatalog },
      });
      expect(result.proposals).toHaveLength(5);
      expect(kinds(result.proposals)).toEqual([
        ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID,
        ALERTZERO_ACTION_MEMORY_DUMP_WORKFLOW_ID,
        ALERTZERO_ACTION_MEMORY_DUMP_WORKFLOW_ID,
        ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID,
        ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID,
      ]);
      expect(result.proposals.every((p) => p.comment.includes('Rule:'))).toBe(true);
    });

    it('mints suspend only and holds back isolate for one process on a host without memdump_process', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({ processSelectors: [ps1] }),
        catalog: { ok: true, actions: defendCatalog },
      });
      const executable = result.proposals.filter((p) => p.actionWorkflowId);
      expect(kinds(executable)).toEqual([ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID]);
      const recommendation = result.proposals.find((p) => !p.actionWorkflowId);
      expect(recommendation?.comment).toContain('**Held back**');
      expect(recommendation?.comment).toContain('Isolate host host-a was not proposed');
      expect(recommendation?.comment).toContain('see Held back');
    });

    const ps1Attributed = (id: string) => selector({ ...ps1, techniqueId: id, techniqueIds: [id] });

    it('mints kill (not suspend/dump) on a confirmed destructive technique', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({
          hosts: [withMemdump],
          processSelectors: [ps1Attributed('T1486')],
          evidence: { tier1HitCount: 1, tier2Confirmed: [{ techniqueId: 'T1486', rowCount: 1 }] },
        }),
        catalog: { ok: true, actions: defendCatalog },
      });
      const executable = result.proposals.filter((p) => p.actionWorkflowId);
      expect(kinds(executable)).toEqual([ALERTZERO_ACTION_KILL_PROCESS_WORKFLOW_ID]);
    });

    it('does not kill an unattributed process on a run that confirmed a destructive technique', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({
          hosts: [withMemdump],
          processSelectors: [ps1],
          evidence: { tier1HitCount: 1, tier2Confirmed: [{ techniqueId: 'T1486', rowCount: 1 }] },
        }),
        catalog: { ok: true, actions: defendCatalog },
      });
      expect(kinds(result.proposals.filter((p) => p.actionWorkflowId))).not.toContain(
        ALERTZERO_ACTION_KILL_PROCESS_WORKFLOW_ID
      );
    });

    it('does not count stale protected processes toward the isolate threshold', () => {
      const stale = '2026-09-01T00:00:00.000Z';
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({
          severity: 'high',
          hosts: [withMemdump],
          huntWindow: { from: '2026-09-25T00:00:00.000Z', to: '2026-09-28T00:00:00.000Z' },
          processSelectors: [
            selector({
              entityId: 'ent-a',
              processKey: 'entity:ent-a',
              processName: 'lsass.exe',
              observedAt: stale,
            }),
            selector({
              entityId: 'ent-b',
              processKey: 'entity:ent-b',
              processName: 'csrss.exe',
              observedAt: stale,
            }),
          ],
        }),
        catalog: { ok: true, actions: defendCatalog },
      });
      expect(kinds(result.proposals.filter((p) => p.actionWorkflowId))).not.toContain(
        ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID
      );
    });

    it('mints kill on a critical finding whose process matched an IOC', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({
          severity: 'critical',
          processSelectors: [selector({ ...ps1, iocMatched: true })],
        }),
        catalog: { ok: true, actions: defendCatalog },
      });
      const executable = result.proposals.filter((p) => p.actionWorkflowId);
      expect(kinds(executable)).toEqual([
        ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID,
        ALERTZERO_ACTION_KILL_PROCESS_WORKFLOW_ID,
      ]);
    });

    it('only dumps a protected system process and explains the hold-back', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({
          hosts: [withMemdump],
          processSelectors: [
            selector({
              entityId: 'ent-700',
              processKey: 'entity:ent-700',
              processName: 'lsass.exe',
            }),
          ],
        }),
        catalog: { ok: true, actions: defendCatalog },
      });
      const executable = result.proposals.filter((p) => p.actionWorkflowId);
      expect(kinds(executable)).toEqual([ALERTZERO_ACTION_MEMORY_DUMP_WORKFLOW_ID]);
      const recommendation = result.proposals.find((p) => !p.actionWorkflowId);
      expect(recommendation?.comment).toContain('lsass.exe');
    });

    it('mints nothing for a stale process and does not count it toward isolate', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({
          huntWindow: { from: '2026-09-01T00:00:00Z', to: '2026-09-30T00:00:00Z' },
          processSelectors: [selector({ ...ps1, observedAt: '2026-08-15T00:00:00Z' })],
        }),
        catalog: { ok: true, actions: defendCatalog },
      });
      expect(result.proposals.filter((p) => p.actionWorkflowId)).toEqual([]);
      expect(result.proposals[0].comment).toContain('Held back');
    });

    it('mints no process action for exited processes but still counts them toward isolate', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({
          hosts: [withMemdump],
          processSelectors: [
            selector({ ...ps1, exitedAt: '2026-09-26T10:02:00.000Z' }),
            selector({ ...rundll, exitedAt: '2026-09-26T10:05:00.000Z' }),
          ],
        }),
        catalog: { ok: true, actions: defendCatalog },
      });
      const executable = result.proposals.filter((p) => p.actionWorkflowId);
      expect(kinds(executable)).toEqual([ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID]);
      expect(executable[0].comment).toContain('Rule: multiple suspicious processes');
      const recommendation = result.proposals.find((p) => !p.actionWorkflowId);
      expect(recommendation?.comment).toContain('exited at 2026-09-26T10:02:00.000Z');
      expect(recommendation?.comment).toContain('exited at 2026-09-26T10:05:00.000Z');
    });

    it('mints isolate on a confirmed lateral-movement sub-technique with one process', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({
          processSelectors: [ps1Attributed('T1021.002')],
          evidence: {
            tier1HitCount: 1,
            tier2Confirmed: [{ techniqueId: 'T1021.002', rowCount: 1 }],
          },
        }),
        catalog: { ok: true, actions: defendCatalog },
      });
      expect(kinds(result.proposals.filter((p) => p.actionWorkflowId))).toContain(
        ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID
      );
    });

    it('isolates only the host the technique is attributed to, not every enrolled host', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({
          hosts: [enrolledHost('host-a', 'agent-a'), enrolledHost('host-b', 'agent-b')],
          processSelectors: [ps1Attributed('T1071')],
          evidence: { tier1HitCount: 1, tier2Confirmed: [{ techniqueId: 'T1071', rowCount: 1 }] },
        }),
        catalog: { ok: true, actions: defendCatalog },
      });
      const isolates = result.proposals.filter(
        (p) => p.actionWorkflowId === ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID
      );
      expect(isolates.map((p) => p.hostName)).toEqual(['host-a']);
    });

    it('still mints suspend when memory dump is not installed', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({ hosts: [withMemdump], processSelectors: [ps1] }),
        catalog: { ok: true, actions: [defendIsolate, defendKill, defendSuspend] },
      });
      const executable = result.proposals.filter((p) => p.actionWorkflowId);
      expect(kinds(executable)).toEqual([ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID]);
    });

    it('does not emit isolate hold-back lines when isolate is not installed', () => {
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({ processSelectors: [ps1] }),
        catalog: { ok: true, actions: [defendSuspend] },
      });
      expect(result.proposals).toHaveLength(1);
      expect(result.proposals[0].actionWorkflowId).toBe(
        ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID
      );
    });

    it('never mints the forensics handoff: investigate without endpoint_ids is not fillable', () => {
      expect(
        canFillRespondAction({
          entry: forensicsHandoff,
          subject: {
            kind: 'host',
            value: 'host-a',
            reachable: true,
            host: enrolledHost('host-a', 'agent-a'),
          },
        })
      ).toBe(false);
      const result = decidePackageReport({
        conversationId,
        state: baseHitState({ processSelectors: [ps1] }),
        catalog: { ok: true, actions: [forensicsHandoff] },
      });
      expect(result.proposals.filter((p) => p.actionWorkflowId)).toEqual([]);
    });

    it('fills memory dump input with the process scope', () => {
      const processSubjectFor = (processSelector: ProcessSelector): Subject => ({
        kind: 'process',
        value: processSelector.processName,
        reachable: true,
        host: enrolledHost('host-a', 'agent-a'),
        processSelector,
      });
      expect(
        buildActionInput({ entry: defendMemoryDump, subject: processSubjectFor(rundll) })
      ).toEqual({
        endpoint_ids: ['agent-a'],
        parameters: { type: 'process', entity_id: 'ent-2' },
      });
      expect(
        buildActionInput({ entry: defendSuspend, subject: processSubjectFor(rundll) })
      ).toEqual({ endpoint_ids: ['agent-a'], parameters: { entity_id: 'ent-2' } });
    });

    it('pins the kill/suspend/isolate subject keys (frozen: a change renames every live proposal)', () => {
      const processKey = 'pid:4212';
      expect(
        buildProposalSubjectKey({
          subjectId: 'agent-a',
          actionWorkflowId: ALERTZERO_ACTION_KILL_PROCESS_WORKFLOW_ID,
          processKey,
        })
      ).toBe('4571fe1a-2cf5-5403-9068-fbd7fe17ac0e');
      expect(
        buildProposalSubjectKey({
          subjectId: 'agent-a',
          actionWorkflowId: ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID,
          processKey,
        })
      ).toBe('290fbfde-55da-5eca-8081-7418fa50a1f0');
      expect(
        buildProposalSubjectKey({
          subjectId: 'agent-a',
          actionWorkflowId: ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID,
        })
      ).toBe('206b47f2-780e-5992-9935-6fadb64483fd');
    });

    it('mints the same subject keys regardless of catalog order', () => {
      const state = baseHitState({ hosts: [withMemdump], processSelectors: [ps1, rundll] });
      const a = decidePackageReport({
        conversationId,
        state,
        catalog: { ok: true, actions: defendCatalog },
      });
      const b = decidePackageReport({
        conversationId,
        state,
        catalog: { ok: true, actions: [...defendCatalog].reverse() },
      });
      expect(new Set(a.proposals.map((p) => p.subjectKey))).toEqual(
        new Set(b.proposals.map((p) => p.subjectKey))
      );
    });
  });
});

describe('buildProposalSummaryBullets', () => {
  // journal_note.yaml caps `message` at this; the conclusion embeds the bullets verbatim.
  const JOURNAL_NOTE_MESSAGE_MAX = 8000;

  it('bounds the bullets for a 50-host, 2-action finding and states how many were omitted', () => {
    const hosts = Array.from({ length: 50 }, (_, i) =>
      enrolledHost(`a-fairly-long-host-name-number-${i}.corp.example.com`, `agent-${i}`)
    );
    const { proposals } = decidePackageReport({
      conversationId: 'conv-1',
      state: baseHitState({ hosts }),
      catalog: {
        ok: true,
        actions: [
          isolateHost,
          configureAction,
          { ...isolateHost, workflowId: 'system-security-action-second' },
        ],
      },
    });
    expect(proposals).toHaveLength(100);

    const { bullets, omittedCount } = buildProposalSummaryBullets(proposals);

    expect(bullets).toHaveLength(MAX_SUMMARY_PROPOSAL_BULLETS);
    expect(omittedCount).toBe(100 - MAX_SUMMARY_PROPOSAL_BULLETS);
    expect(bullets.join('\n').length).toBeLessThan(JOURNAL_NOTE_MESSAGE_MAX);
    expect(bullets[0]).toBe(
      '- **Isolate host a-fairly-long-host-name-number-0.corp.example.com** on `a-fairly-long-host-name-number-0.corp.example.com`: runs `system-security-action-isolate-host` on approval'
    );
  });

  it('stays under the character cap with very long host names and counts what it drops', () => {
    const hosts = Array.from({ length: 50 }, (_, i) =>
      enrolledHost(`${i}-${'h'.repeat(2000)}`, `agent-${i}`)
    );
    const { proposals } = decidePackageReport({
      conversationId: 'conv-1',
      state: baseHitState({ hosts }),
      catalog: { ok: true, actions: [isolateHost] },
    });

    const { bullets, omittedCount } = buildProposalSummaryBullets(proposals);

    // Each host segment is cut to 253 characters and marked as cut. Without that cut a 2,000-char
    // host fits only ~2 bullets in the budget, so the floor below only holds when it is applied.
    const hostSegments = bullets.map((bullet) => /on `([^`]*)`/.exec(bullet)![1]);
    expect(hostSegments.every((host) => host.length <= 253 && host.endsWith('…'))).toBe(true);
    expect(bullets.length).toBeGreaterThanOrEqual(5);
    expect(bullets.length).toBeLessThan(MAX_SUMMARY_PROPOSAL_BULLETS);
    expect(bullets.join('\n').length).toBeLessThanOrEqual(MAX_SUMMARY_BULLETS_CHARS);
    expect(bullets.join('\n').length).toBeLessThan(JOURNAL_NOTE_MESSAGE_MAX);
    expect(bullets.length + omittedCount).toBe(proposals.length);
  });

  it('lists everything and omits nothing at or under the cap', () => {
    const { proposals } = decidePackageReport({
      conversationId: 'conv-1',
      state: baseHitState(),
      catalog: { ok: true, actions: [isolateHost] },
    });
    expect(buildProposalSummaryBullets(proposals)).toEqual({
      bullets: [expect.stringContaining('`host-a`')],
      omittedCount: 0,
    });
  });
});

describe('decideMatchHandling', () => {
  const facts = (overrides: Partial<MatchRunFacts>): MatchRunFacts => ({
    huntStatus: 'retired_incomplete',
    hasConfirmedHit: false,
    confirmedFindingsMissing: false,
    matchCount: 1,
    reviewFindingsMissing: false,
    ...overrides,
  });

  it.each([
    [
      'a retired run with a hit and a match opens a review beside the hit',
      { hasConfirmedHit: true },
      'review_beside_hit',
    ],
    [
      'a retired run with no hit and a match opens a review without a hit',
      {},
      'review_without_hit',
    ],
    [
      'a retired hit run whose review finding is missing packages as today',
      { hasConfirmedHit: true, reviewFindingsMissing: true },
      'as_today',
    ],
    [
      'a retired no-hit run whose review finding is missing still reviews without a hit',
      { reviewFindingsMissing: true },
      'review_without_hit',
    ],
    [
      'a missing confirmed finding packages as today',
      { hasConfirmedHit: true, confirmedFindingsMissing: true },
      'as_today',
    ],
    ['a partial run packages as today', { huntStatus: 'partial' }, 'as_today'],
    ['a retired run with no match packages as today', { matchCount: 0 }, 'as_today'],
  ] as Array<[string, Partial<MatchRunFacts>, string]>)('%s', (_name, overrides, handling) => {
    expect(decideMatchHandling(facts(overrides))).toBe(handling);
  });
});

describe('buildMatchReviewProposal', () => {
  const match = (overrides: Partial<UnconfirmedMatch> = {}): UnconfirmedMatch => ({
    techniqueId: 'T1053.003',
    rowCount: 2,
    rowLimitReached: false,
    ...overrides,
  });
  const keyOf = (matches: UnconfirmedMatch[]) =>
    buildMatchReviewProposal({ conversationId: 'conv-1', matches }).subjectKey;

  it('keeps one recommendation for a rerun that reads every match the same way', () => {
    expect(keyOf([match(), match({ techniqueId: 'T1003.001' })])).toBe(
      keyOf([match({ techniqueId: 'T1003.001' }), match()])
    );
  });

  it('keys matches that need review by their techniques alone, as before a model checked them', () => {
    expect(keyOf([match({ techniqueId: 'T1003.001' }), match()])).toBe(
      uuidv5('conv-1|match_review|T1003.001,T1053.003', PROPOSAL_SUBJECT_UUID_NAMESPACE)
    );
  });

  it.each([
    ['needs review becomes a Suspected hit', {}, { suspectedSeverity: 'high' as const }],
    [
      'a Suspected hit changes severity',
      { suspectedSeverity: 'high' as const },
      { suspectedSeverity: 'critical' as const },
    ],
  ])('opens its own recommendation when %s', (_, before, after) => {
    expect(keyOf([match(before)])).not.toBe(keyOf([match(after)]));
  });
});
