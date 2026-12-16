/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW, ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW } from '.';
import { createWorkflowLiquidEngine } from '../../../../common/utils';

// The raw `parse(yaml)` tree: the workflow schema strips the `with` fields read here.
type Templates = Record<string, string>;

interface YamlStep {
  name: string;
  if?: string;
  foreach?: string;
  with?: {
    proposal_expired?: string;
    created_count?: string;
    pending_count?: string;
    executing_count?: string;
    settled?: string;
    conversation_id?: string;
    updates?: Templates;
    query?: Record<string, string | number>;
    inputs?: Templates;
  };
  steps?: YamlStep[];
}

interface YamlWorkflow {
  steps: YamlStep[];
}

const flatten = (steps: YamlStep[]): YamlStep[] =>
  steps.flatMap((step) => [step, ...flatten(step.steps ?? [])]);

const stepOf = (workflow: YamlWorkflow, name: string): YamlStep => {
  const step = flatten(workflow.steps).find((candidate) => candidate.name === name);
  if (!step) {
    throw new Error(`No step ${name}`);
  }
  return step;
};

const proposalGate = parse(ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW.yaml) as YamlWorkflow;
const packageReport = parse(ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW.yaml) as YamlWorkflow;

const liquid = createWorkflowLiquidEngine();

const evaluateExpression = (
  expression: string | undefined,
  context: Record<string, unknown>
): unknown => {
  const trimmed = expression?.trim() ?? '';
  if (!(trimmed.startsWith('${{') && trimmed.endsWith('}}'))) {
    throw new Error(`Expected \${{ }} expression, got: ${expression}`);
  }
  return liquid.evalValueSync(trimmed.slice(3, -2).trim(), context);
};

const render = (template: string | undefined, context: Record<string, unknown>): string => {
  if (template === undefined) {
    throw new Error('Expected a template');
  }
  return liquid.parseAndRenderSync(template, context);
};

const renderEach = (templates: Templates, context: Record<string, unknown>): Templates =>
  Object.fromEntries(
    Object.entries(templates).map(([key, template]) => [key, render(template, context)])
  );

const INVESTIGATION_ID = 'conv-investigation';

/** What one gate reads once its own Proposal is decided, and what it then does. */
const runGate = ({
  closureSummary,
  expectedProposalCount,
  proposalStatus = 'succeeded',
  created,
  pending,
  executing,
}: {
  closureSummary: string;
  expectedProposalCount: number;
  proposalStatus?: string;
  /** `total` of each requery: every Proposal on the Investigation, then the pending, then the executing. */
  created: number;
  pending: number;
  executing: number;
}) => {
  const inputs = {
    investigationConversationId: INVESTIGATION_ID,
    closureSummary,
    expectedProposalCount,
  };
  const read = (total: number) => ({ output: { total } });
  const steps = {
    create_and_gate_proposal: { output: { status: proposalStatus } },
    requery_created: read(created),
    requery_created_retry: read(created),
    requery_pending: read(pending),
    requery_pending_retry: read(pending),
    requery_executing: read(executing),
    requery_executing_retry: read(executing),
  };
  const wrapperOutput = stepOf(proposalGate, 'resolve_gate_wrapper_output').with;
  const counts = stepOf(proposalGate, 'resolve_settlement_counts').with;
  const variables: Record<string, unknown> = {
    proposal_expired: evaluateExpression(wrapperOutput?.proposal_expired, { steps }),
    created_count: evaluateExpression(counts?.created_count, { steps, inputs }),
    pending_count: evaluateExpression(counts?.pending_count, { steps, inputs }),
    executing_count: evaluateExpression(counts?.executing_count, { steps, inputs }),
  };
  variables.settled = evaluateExpression(stepOf(proposalGate, 'resolve_settled').with?.settled, {
    variables,
    inputs,
  });

  const close = stepOf(proposalGate, 'close_if_settled');
  if (evaluateExpression(close.if, { variables, inputs }) !== true) {
    return { closes: false };
  }
  return {
    closes: true,
    conversationId: render(close.with?.conversation_id, { inputs }),
    updates: renderEach(close.with?.updates ?? {}, { inputs }),
  };
};

describe('Hunt Watch proposal gate: closing the Investigation', () => {
  const SUMMARY = 'Hunt for report rpt-1: Confirmed hit.';

  it.each(['succeeded', 'failed', 'no_action', 'expired', 'aborted'])(
    'closes the Investigation as resolved, with the summary packaging wrote, when its Proposal ended %s and none is pending or executing',
    (proposalStatus) => {
      expect(
        runGate({
          closureSummary: SUMMARY,
          expectedProposalCount: 1,
          proposalStatus,
          created: 1,
          pending: 0,
          executing: 0,
        })
      ).toEqual({
        closes: true,
        conversationId: INVESTIGATION_ID,
        updates: { status: 'closed', close_reason: 'resolved', summary: SUMMARY },
      });
    }
  );

  it('asks for every Proposal on the Investigation, and counts only the pending and executing ones as open', () => {
    const queries = [
      'requery_created',
      'requery_created_retry',
      'requery_pending',
      'requery_pending_retry',
      'requery_executing',
      'requery_executing_retry',
    ].map((name) => stepOf(proposalGate, name).with?.query);

    const onInvestigation = {
      conversationId: '{{ inputs.investigationConversationId }}',
      size: 1,
    };
    expect(queries).toEqual([
      onInvestigation,
      onInvestigation,
      { ...onInvestigation, status: 'pending' },
      { ...onInvestigation, status: 'pending' },
      { ...onInvestigation, status: 'executing' },
      { ...onInvestigation, status: 'executing' },
    ]);
  });
});

describe('Hunt Watch packaging: one gate per Proposal', () => {
  it("starts one gate per Proposal packaging returned, each carrying the run's closure summary and expected count", () => {
    const gates = stepOf(packageReport, 'start_proposal_gates');
    const dispatch = stepOf(packageReport, 'dispatch_gate').with?.inputs ?? {};
    const packaged = {
      status: 'packaged',
      proposals: [
        { proposalId: 'proposal-1', conversationId: INVESTIGATION_ID },
        { proposalId: 'proposal-2', conversationId: INVESTIGATION_ID },
      ],
      closureSummary: 'This run summary.',
      expectedProposalCount: 3,
    };
    const context = {
      inputs: { investigationConversationId: INVESTIGATION_ID },
      steps: { decide_and_package: { output: packaged } },
    };

    const items =
      evaluateExpression(gates.if, context) === true
        ? (evaluateExpression(gates.foreach, context) as Array<Record<string, string>>)
        : [];

    expect(
      items.map((item) => ({
        proposalId: render(dispatch.proposalId, { ...context, foreach: { item } }),
        closureSummary: render(dispatch.closureSummary, { ...context, foreach: { item } }),
        expectedProposalCount: evaluateExpression(dispatch.expectedProposalCount, {
          ...context,
          foreach: { item },
        }),
      }))
    ).toEqual([
      { proposalId: 'proposal-1', closureSummary: 'This run summary.', expectedProposalCount: 3 },
      { proposalId: 'proposal-2', closureSummary: 'This run summary.', expectedProposalCount: 3 },
    ]);
  });

  describe('when an earlier run still has a Proposal open on the Investigation', () => {
    // Each run's gate carries its own summary. The later run counts the earlier Proposal in its
    // expected count; both Proposals exist when either gate reads.
    const earlier = { closureSummary: 'Earlier run summary.', expectedProposalCount: 1 };
    const later = { closureSummary: 'Later run summary.', expectedProposalCount: 2 };

    it.each([
      ["the later run's", earlier, later],
      ["the earlier run's", later, earlier],
    ])(
      'closes with %s summary when that Proposal is decided last',
      (_label, decidedFirst, decidedLast) => {
        const outcomes = [
          runGate({ ...decidedFirst, created: 2, pending: 1, executing: 0 }),
          runGate({ ...decidedLast, created: 2, pending: 0, executing: 0 }),
        ];

        expect(outcomes).toEqual([
          { closes: false },
          {
            closes: true,
            conversationId: INVESTIGATION_ID,
            updates: {
              status: 'closed',
              close_reason: 'resolved',
              summary: decidedLast.closureSummary,
            },
          },
        ]);
      }
    );
  });
});
