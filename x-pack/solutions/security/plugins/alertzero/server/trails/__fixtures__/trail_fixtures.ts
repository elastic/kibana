/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailAlertInput } from '../group_alerts';
import type {
  InvestigationRecord,
  ProposalCreationRecord,
  ProposalSummary,
  TrailSource,
} from '../build_trail';
import type { EvidenceRecord } from '../readers/evidence_reader';

/**
 * Hand-written from the floor alert triage batch and review workflows. A minted proposal tags its
 * alerts `az:proposal:<id>` and `az:triage_investigation:<conversation id>` and its Investigation
 * lists the batch execution id; a join is tagged with the owner's ids; a batch with no proposal
 * records its alerts in a home Investigation. The review (not the batch) creates the proposal.
 */

const BATCH_ID = 'batch-1';

const batch = (overrides: Partial<TrailSource['batch']> = {}): TrailSource['batch'] => ({
  executionId: BATCH_ID,
  status: 'completed',
  startedAt: '2026-11-20T10:00:00.000Z',
  durationMs: 42_000,
  confidenceFloor: 0.85,
  autonomy: 'supervised',
  ruleName: 'Suspicious PowerShell Download',
  ruleId: 'rule-1',
  ...overrides,
});

const falsePositive = (
  id: string,
  confidenceScore: number,
  tags: string[],
  severity = 'high'
): TrailAlertInput => ({
  id,
  tags,
  severity,
  verdict: { classification: 'false_positive', confidenceScore, rationale: `rationale ${id}` },
});

const proposal = (overrides: Partial<ProposalSummary> = {}): ProposalSummary => ({
  id: 'p1',
  rootProposalId: 'p1',
  revision: 1,
  status: 'pending',
  category: 'alert_closure',
  confidence: 'high',
  expiresAt: '2026-11-23T10:00:00.000Z',
  actionWorkflowId: 'close-alerts',
  workflowExecutionId: 'review-1',
  conversationId: 'conv-1',
  alertIds: ['a1', 'a2'],
  ...overrides,
});

const ownInvestigation = (executionId = BATCH_ID): InvestigationRecord => ({
  status: 'ok',
  title: 'Closure proposal investigation',
  investigationStatus: 'open',
  workflowExecutionIds: [executionId],
});

const MINTED_TAGS = ['az:false_positive', 'az:proposal:p1', 'az:triage_investigation:conv-1'];

/**
 * What the classify run recorded, as the evidence reader returns it (the shapes of the real run
 * `6621e532…`): the rule, prevalence, noise and entities, and three related alerts for `a1`.
 */
export const okEvidence = (
  overrides: Partial<Extract<EvidenceRecord, { status: 'ok' }>> = {}
): EvidenceRecord => ({
  status: 'ok',
  details: {
    rule: { name: 'gcp processes', severity: 'high', type: 'query' },
    prevalence: {
      totalAlerts: 4,
      uniqueSources: 1,
      uniqueActors: 1,
      topSources: [{ name: 'gke-prod-cluster-billing-api-7f3a', alerts: 4 }],
    },
    noise: { totalAlerts: 4, uniqueSources: 1, uniqueActors: 1 },
    closeHistory: { totalClosed: 0, falsePositives: 0 },
    entities: [{ id: 'host:gke-prod-1', name: 'gke-prod-1', type: 'host' }],
  },
  related: new Map([['a1', { count: 3, summary: 'three alerts on the same host' }]]),
  ...overrides,
});

/** Two confident false positives that minted proposal `p1`; the review is waiting for a human. */
export const mintedProposal: TrailSource = {
  batch: batch(),
  alerts: [falsePositive('a1', 0.9, MINTED_TAGS), falsePositive('a2', 0.95, MINTED_TAGS, 'medium')],
  investigations: new Map([['conv-1', ownInvestigation()]]),
  proposals: new Map([['p1', { status: 'ok', proposal: proposal() }]]),
  reviews: new Map([['review-1', { status: 'ok', executionStatus: 'waiting_for_input' }]]),
  evidence: okEvidence(),
  alertEvidenceFields: new Map([
    ['a1', [{ key: 'event_code', value: '4688' }]],
    [
      'a2',
      [
        { key: 'event_code', value: '4624' },
        { key: 'host_name', value: 'web-1' },
      ],
    ],
  ]),
  focusAlertId: 'a1',
};

/** A confident false positive that joined the open proposal an earlier batch (batch-0) opened. */
export const joinedProposal: TrailSource = {
  batch: batch({ executionId: 'batch-2' }),
  alerts: [
    falsePositive('j1', 0.92, [
      'az:false_positive',
      'az:proposal:p-owner',
      'az:triage_investigation:conv-owner',
    ]),
  ],
  investigations: new Map([['conv-owner', ownInvestigation('batch-0')]]),
  proposals: new Map([
    [
      'p-owner',
      {
        status: 'ok',
        proposal: proposal({
          id: 'p-owner',
          rootProposalId: 'p-owner',
          conversationId: 'conv-owner',
          workflowExecutionId: 'review-owner',
          alertIds: ['o1', 'o2', 'j1'],
        }),
      },
    ],
  ]),
  reviews: new Map([['review-owner', { status: 'ok', executionStatus: 'waiting_for_input' }]]),
  focusAlertId: 'j1',
};

/** A false positive at 0.57 under the 0.85 floor: no proposal, the alert goes to a home Investigation. */
export const belowFloor: TrailSource = {
  batch: batch({ executionId: 'batch-3' }),
  alerts: [
    falsePositive('b1', 0.57, [
      'az:inconclusive',
      'az:model_fp',
      'az:triage_investigation:conv-home',
    ]),
  ],
  investigations: new Map([['conv-home', ownInvestigation('batch-3')]]),
  proposals: new Map(),
  reviews: new Map(),
  focusAlertId: 'b1',
};

/** A true positive: recorded in a home Investigation, no proposal. */
export const truePositive: TrailSource = {
  batch: batch({ executionId: 'batch-4' }),
  alerts: [
    {
      id: 't1',
      tags: ['az:true_positive', 'az:triage_investigation:conv-tp'],
      severity: 'critical',
      verdict: { classification: 'true_positive', confidenceScore: 0.97 },
    },
  ],
  investigations: new Map([['conv-tp', ownInvestigation('batch-4')]]),
  proposals: new Map(),
  reviews: new Map(),
  focusAlertId: 't1',
};

/** The alert is tagged `az:proposal:p1` but the review has not created the proposal record yet. */
export const pendingCreation: TrailSource = {
  batch: batch(),
  alerts: [falsePositive('a1', 0.9, MINTED_TAGS)],
  investigations: new Map([['conv-1', ownInvestigation()]]),
  proposals: new Map(),
  reviews: new Map(),
  focusAlertId: 'a1',
};

/** The batch failed: its alerts are marked `az:triage_failed` and nothing was classified. */
export const batchFailed: TrailSource = {
  batch: batch({ executionId: 'batch-5', status: 'failed' }),
  alerts: [
    { id: 'f1', tags: ['az:triage_failed'], severity: 'low' },
    { id: 'f2', tags: ['az:triage_failed'], severity: 'low' },
  ],
  investigations: new Map(),
  proposals: new Map(),
  reviews: new Map(),
};

/** The batch is still running: its alerts still carry `az:triage_pending`. */
export const batchRunning: TrailSource = {
  batch: batch({ executionId: 'batch-6', status: 'running', durationMs: undefined }),
  alerts: [{ id: 'r1', tags: ['az:triage_pending', 'az:triage_exec:batch-6'], severity: 'low' }],
  investigations: new Map(),
  proposals: new Map(),
  reviews: new Map(),
};

/** The Investigation and the review execution could not be read; the proposal could. */
export const unavailableHops: TrailSource = {
  batch: batch(),
  alerts: [falsePositive('a1', 0.9, MINTED_TAGS)],
  investigations: new Map([
    ['conv-1', { status: 'unavailable', reason: 'investigation_unreadable' }],
  ]),
  proposals: new Map([['p1', { status: 'ok', proposal: proposal({ alertIds: ['a1'] }) }]]),
  reviews: new Map([['review-1', { status: 'unavailable', reason: 'review_not_found' }]]),
  focusAlertId: 'a1',
};

/** The alert was triaged twice: `p-old` expired and the latest batch minted `p-new`. */
export const reTriaged: TrailSource = {
  batch: batch({ executionId: 'batch-7' }),
  alerts: [
    falsePositive('r1', 0.9, [
      'az:false_positive',
      'az:proposal:p-old',
      'az:triage_investigation:conv-old',
      'az:proposal:p-new',
      'az:triage_investigation:conv-new',
    ]),
  ],
  investigations: new Map([['conv-new', ownInvestigation('batch-7')]]),
  proposals: new Map([
    [
      'p-new',
      {
        status: 'ok',
        proposal: proposal({
          id: 'p-new',
          rootProposalId: 'p-new',
          conversationId: 'conv-new',
          workflowExecutionId: 'review-new',
          alertIds: ['r1'],
        }),
      },
    ],
  ]),
  reviews: new Map([['review-new', { status: 'ok', executionStatus: 'waiting_for_input' }]]),
  focusAlertId: 'r1',
};

/**
 * One batch with a minted proposal and a true positive that share the proposal's Investigation:
 * the Investigation node is shared by two groups.
 */
export const sharedInvestigation: TrailSource = {
  batch: batch(),
  alerts: [
    falsePositive('a1', 0.9, MINTED_TAGS),
    {
      id: 't1',
      tags: ['az:true_positive', 'az:triage_investigation:conv-1'],
      severity: 'critical',
      verdict: { classification: 'true_positive', confidenceScore: 0.97 },
    },
  ],
  investigations: new Map([['conv-1', ownInvestigation()]]),
  proposals: new Map([['p1', { status: 'ok', proposal: proposal({ alertIds: ['a1'] }) }]]),
  reviews: new Map([['review-1', { status: 'ok', executionStatus: 'waiting_for_input' }]]),
};

/**
 * Two confident false positives on one shared Investigation that minted different proposals
 * (`p1` and `p2`): two candidate groups, one Investigation, two proposals.
 */
export const twoCandidateGroups: TrailSource = {
  batch: batch(),
  alerts: [
    falsePositive('a1', 0.9, [
      'az:false_positive',
      'az:proposal:p1',
      'az:triage_investigation:conv-1',
    ]),
    falsePositive('a2', 0.95, [
      'az:false_positive',
      'az:proposal:p2',
      'az:triage_investigation:conv-1',
    ]),
  ],
  investigations: new Map([['conv-1', ownInvestigation()]]),
  proposals: new Map([
    ['p1', { status: 'ok', proposal: proposal({ alertIds: ['a1'] }) }],
    [
      'p2',
      {
        status: 'ok',
        proposal: proposal({
          id: 'p2',
          rootProposalId: 'p2',
          workflowExecutionId: 'review-2',
          alertIds: ['a2'],
        }),
      },
    ],
  ]),
  reviews: new Map([
    ['review-1', { status: 'ok', executionStatus: 'waiting_for_input' }],
    ['review-2', { status: 'ok', executionStatus: 'waiting_for_input' }],
  ]),
  focusAlertId: 'a2',
};

/** The run of the creator workflow of a proposal, as the creation reader returns it. */
export const creationRecord = (
  executionId = 'creation-1',
  overrides: Partial<Extract<ProposalCreationRecord, { status: 'ok' }>> = {}
): ProposalCreationRecord => ({
  status: 'ok',
  executionId,
  workflowId: 'system-create-alertzero-proposal',
  executionStatus: 'completed',
  startedAt: '2026-11-20T10:04:00.000Z',
  durationMs: 1_500,
  triggeredBy: 'workflow-step',
  ...overrides,
});

/** The minted proposal `p1`, also acted on by the run `creation-1` of the create-proposal workflow. */
export const mintedProposalWithCreation: TrailSource = {
  ...mintedProposal,
  creations: new Map([['p1', creationRecord()]]),
};

/** Two proposals on one Investigation, both created by the same run `creation-1`. */
export const twoProposalsOneCreator: TrailSource = {
  ...twoCandidateGroups,
  creations: new Map([
    ['p1', creationRecord()],
    ['p2', creationRecord()],
  ]),
};
