/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionStatus } from '@kbn/workflows';
import type { FakeExecution } from './fake_trail_deps';

/**
 * Captured read-only from a live stack (`.kibana-proposals*` and `.workflows-executions`, `_search`
 * by ids), 2026-11-22. Field names and shapes are the engine's own. Only these values were changed:
 * the alert id in `inputs.actionInput.alertIds`, the host of the URLs (`execution.url`,
 * `kibanaUrl`), and the length of the coverage proposal's `inputs.comment` (a long report excerpt).
 * Execution documents are kept as `FakeExecution`s: the fields the Workflows management API returns
 * in an execution (`getWorkflowExecution`, with its `context`) or in a list item (`getExecutionsByIds`,
 * no `context`); the definition, YAML and step lists are left out because the trail never reads them.
 *
 * The chain of an alert trail (proposal 9d6c3c5f…):
 *   proposal.workflowExecutionId -> b5271079… (`system-create-proposal`, the Review node)
 *   its context.parentWorkflowExecutionId -> 1e010eb6… (`system-create-alertzero-proposal`, the creator)
 * The chain of a coverage worker proposal (54462fde…, no alert, so no alert trail) has the same shape:
 *   aa863c3a… (Review) -> ac0153ae… (creator, still `waiting_for_child`, no `duration` yet).
 */

export const CREATION_PROPOSAL_ID = '9d6c3c5f-83c4-41b0-86bb-6de781c83ab2';
export const CREATION_REVIEW_EXECUTION_ID = 'b5271079-c8b3-45c3-bdbb-68de841d83e4';
export const CREATION_EXECUTION_ID = '1e010eb6-24c8-4f52-8d32-01406c5a3235';
export const CREATION_INVESTIGATION_ID = 'cb26b686-3cbe-4d0b-bf36-86bc329faf75';

export const COVERAGE_PROPOSAL_ID = '54462fde-e1ce-4fa4-a72d-044927ac083d';
export const COVERAGE_REVIEW_EXECUTION_ID = 'aa863c3a-4a4c-4e61-8594-781946bff6ec';
export const COVERAGE_CREATION_EXECUTION_ID = 'ac0153ae-0e07-48ee-a256-e58a321785a4';

const KIBANA_URL = 'http://kibana.example/bwm';

/** The `system-create-proposal` run of the alert trail's proposal: its Review node. */
export const alertReviewExecution = (): FakeExecution => ({
  id: CREATION_REVIEW_EXECUTION_ID,
  workflowId: 'system-create-proposal',
  status: ExecutionStatus.COMPLETED,
  startedAt: '2026-11-22T10:23:12.797Z',
  duration: 67505053,
  triggeredBy: 'workflow-step',
  context: {
    spaceId: 'default',
    inputs: {
      conversationId: CREATION_INVESTIGATION_ID,
      title:
        'Close alert on gke-prod-cluster-billing-api-7f3a (liveness-probe@prod-billing-project.i...) as false positive',
      comment:
        '1 alert from rule "gcp processes" was classified as false positives at or above the configured confidence floor (0.5).\nApproving this proposal will close them with workflow_reason=false_positive.\n\n1 alert · 1 host · 1 user · 1 distinct program\nThese alerts matched no other alert of their batch, so they are pooled.',
      actionWorkflowId: 'system-alertzero-action-close-alerts-fp',
      actionInput: { alertIds: ['alert-id-1'], reason: 'false_positive' },
      impact: 'high',
      confidence: 'high',
      autoApprove: false,
      proposalId: CREATION_PROPOSAL_ID,
      origin: 'alertzero',
    },
    triggeredBy: 'workflow-step',
    parentWorkflowInvocation: 'sync',
    parentWorkflowId: 'system-create-alertzero-proposal',
    parentWorkflowExecutionId: CREATION_EXECUTION_ID,
    parentStepId: 'create_proposal',
    parentDepth: 3,
    executionChain: [
      {
        executionId: '258a486d-82de-493f-b042-0ede56fa8334',
        invocation: 'async',
        workflowId: 'system-security-floor-alert-triage-default',
      },
      {
        executionId: 'aaf43342-2152-4c72-a95f-7e184a453ca3',
        invocation: 'async',
        workflowId: 'system-security-floor-alert-triage-batch',
      },
      {
        executionId: 'b519fe59-ab64-47a9-a1a6-8787744b08db',
        invocation: 'sync',
        workflowId: 'system-security-floor-alert-triage-review',
      },
      {
        executionId: CREATION_EXECUTION_ID,
        invocation: 'sync',
        workflowId: 'system-create-alertzero-proposal',
      },
    ],
    parentEventChain: {
      eventChainVisitedWorkflowIds: [
        'system-security-floor-alert-triage-default',
        'system-security-floor-alert-triage-batch',
        'system-security-floor-alert-triage-review',
        'system-create-alertzero-proposal',
      ],
    },
    inheritParentIdentity: true,
    parentStepName: 'create_proposal',
    resumeInput: null,
    pendingInteractiveResume: false,
    resumedAt: '2026-11-23T05:07:56.165Z',
    resumedBy: 'u_EWATCHX9oIEsmcXj8aA1FkcaY3DE-XEpsiGTjrR2PmM_0',
    resumeInputTakenFor: null,
    output: { decision: 'approved', proposalId: CREATION_PROPOSAL_ID, status: 'succeeded' },
    execution: {
      executedBy: 'u_EWATCHX9oIEsmcXj8aA1FkcaY3DE-XEpsiGTjrR2PmM_0',
      effectiveIdentity: {
        id: 'kibana/alertzero_alert_triage',
        type: 'service_account',
        inheritedFrom: { workloadId: 'system-security-floor-alert-triage-default' },
      },
      isTestRun: false,
      startedAt: '2026-11-22T10:23:12.797Z',
      id: CREATION_REVIEW_EXECUTION_ID,
      url: `${KIBANA_URL}/app/workflows/system-create-proposal?executionId=${CREATION_REVIEW_EXECUTION_ID}&tab=executions`,
      triggeredBy: 'workflow-step',
    },
    parent: {
      executionId: CREATION_EXECUTION_ID,
      depth: 4,
      workflowId: 'system-create-alertzero-proposal',
    },
    workflow: {
      spaceId: 'default',
      name: 'Create proposal',
      id: 'system-create-proposal',
      version: 1,
      enabled: true,
    },
    kibanaUrl: KIBANA_URL,
    now: '2026-11-23T05:08:17.850Z',
    consts: {},
  },
});

/** The `system-create-alertzero-proposal` run that created the alert trail's proposal. */
export const alertCreationExecution = (): FakeExecution => ({
  id: CREATION_EXECUTION_ID,
  workflowId: 'system-create-alertzero-proposal',
  status: ExecutionStatus.COMPLETED,
  startedAt: '2026-11-22T10:23:09.757Z',
  duration: 67514052,
  triggeredBy: 'workflow-step',
});

/** The `system-create-proposal` run of the coverage worker's proposal, still waiting for a human. */
export const coverageReviewExecution = (): FakeExecution => ({
  id: COVERAGE_REVIEW_EXECUTION_ID,
  workflowId: 'system-create-proposal',
  status: ExecutionStatus.WAITING_FOR_INPUT,
  startedAt: '2026-11-22T23:53:04.287Z',
  duration: null,
  triggeredBy: 'workflow-step',
  context: {
    spaceId: 'default',
    inputs: {
      conversationId: '99ac88cf-3d51-4d29-b97b-42a0341df0da',
      title: 'Review detection gap',
      comment:
        '**Review this detection gap?**\n\n**Investigation:** [Detection coverage](/s/default/app/agent_builder/conversations/99ac88cf-3d51-4d29-b97b-42a0341df0da)',
      impact: 'low',
      category: 'configure',
      autoApprove: false,
      origin: 'alertzero',
    },
    triggeredBy: 'workflow-step',
    parentWorkflowInvocation: 'sync',
    parentWorkflowId: 'system-create-alertzero-proposal',
    parentWorkflowExecutionId: COVERAGE_CREATION_EXECUTION_ID,
    parentStepId: 'create_proposal',
    parentDepth: 3,
    executionChain: [
      {
        executionId: '3bc80765-a9ec-47bd-948c-e3fc2a29399a',
        invocation: 'sync',
        workflowId: 'system-security-detection-rule-coverage-default',
      },
      {
        executionId: '58c0f54c-3526-4c85-9028-0c9a4809d843',
        invocation: 'async',
        workflowId: 'system-security-coverage-worker',
      },
      {
        executionId: 'fd5d7c77-0833-4425-ab34-96fd06dc34cd',
        invocation: 'sync',
        workflowId: 'system-security-coverage-review',
      },
      {
        executionId: COVERAGE_CREATION_EXECUTION_ID,
        invocation: 'sync',
        workflowId: 'system-create-alertzero-proposal',
      },
    ],
    parentEventChain: {
      eventChainVisitedWorkflowIds: [
        'system-security-detection-rule-coverage-default',
        'system-security-coverage-worker',
        'system-security-coverage-review',
        'system-create-alertzero-proposal',
      ],
    },
    inheritParentIdentity: true,
    parentStepName: 'create_proposal',
  },
});

/** The creator run of the coverage proposal: no `duration` yet, `waiting_for_child`. */
export const coverageCreationExecution = (): FakeExecution => ({
  id: COVERAGE_CREATION_EXECUTION_ID,
  workflowId: 'system-create-alertzero-proposal',
  status: ExecutionStatus.WAITING_FOR_CHILD,
  startedAt: '2026-11-22T23:53:01.236Z',
  duration: null,
  triggeredBy: 'workflow-step',
});
