/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW, ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW } from '.';
import type { YamlStep } from '../worker_reports.test_helpers';
import {
  allSteps,
  evalGuard,
  renderValue,
  stepNamed,
  stepsOf,
} from '../worker_reports.test_helpers';

const gateSteps = allSteps(stepsOf(ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW));
const packageSteps = allSteps(stepsOf(ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW));

type Templates = Record<string, unknown>;

const withOf = (steps: typeof gateSteps, name: string): Templates =>
  stepNamed(steps, name).with ?? {};

const renderEach = (templates: Templates, context: Templates): Templates =>
  Object.fromEntries(
    Object.entries(templates).map(([key, template]) => [key, renderValue(template, context)])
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
  const variables: Templates = renderEach(
    {
      proposal_expired: withOf(gateSteps, 'resolve_gate_wrapper_output').proposal_expired,
      ...withOf(gateSteps, 'resolve_settlement_counts'),
    },
    { steps, inputs }
  );
  variables.settled = renderValue(withOf(gateSteps, 'resolve_settled').settled, {
    variables,
    inputs,
  });

  const close = stepNamed(gateSteps, 'close_if_settled');
  if (evalGuard(close, { variables, inputs }) !== true) {
    return { closes: false };
  }
  return {
    closes: true,
    conversationId: renderValue(close.with?.conversation_id, { inputs }),
    updates: renderEach(close.with?.updates as Templates, { inputs }),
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
    ].map((name) => withOf(gateSteps, name).query);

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
    const gates = stepNamed(packageSteps, 'start_proposal_gates') as YamlStep & {
      foreach?: string;
    };
    const dispatch = withOf(packageSteps, 'dispatch_gate').inputs as Templates;
    const context = {
      inputs: { investigationConversationId: INVESTIGATION_ID },
      steps: {
        decide_and_package: {
          output: {
            status: 'packaged',
            proposals: [
              { proposalId: 'proposal-1', conversationId: INVESTIGATION_ID },
              { proposalId: 'proposal-2', conversationId: INVESTIGATION_ID },
            ],
            closureSummary: 'This run summary.',
            expectedProposalCount: 3,
          },
        },
      },
    };
    const items =
      evalGuard(gates, context) === true
        ? (renderValue(gates.foreach, context) as Array<Record<string, string>>)
        : [];

    expect(
      items.map((item) =>
        renderEach(
          {
            proposalId: dispatch.proposalId,
            closureSummary: dispatch.closureSummary,
            expectedProposalCount: dispatch.expectedProposalCount,
          },
          { ...context, foreach: { item } }
        )
      )
    ).toEqual([
      { proposalId: 'proposal-1', closureSummary: 'This run summary.', expectedProposalCount: 3 },
      { proposalId: 'proposal-2', closureSummary: 'This run summary.', expectedProposalCount: 3 },
    ]);
  });

  describe('when an earlier run still has a Proposal open on the Investigation', () => {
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
