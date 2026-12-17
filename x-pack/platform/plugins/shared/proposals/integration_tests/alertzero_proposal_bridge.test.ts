/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { StepCategory } from '@kbn/workflows';
import { WorkflowRunFixture } from '@kbn/workflows-execution-engine/test_helpers';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import {
  ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID,
  getManagedWorkflowDefinition,
} from '@kbn/workflows/managed';
import { z } from '@kbn/zod/v4';

/**
 * The bridge forwards its own trigger inputs on to the gate, which no other
 * managed workflow does — every other `workflow.execute` passes literals or
 * already-resolved step outputs. That hop is the part a YAML test cannot reach:
 * `{{ }}` renders an absent input as `''`, which the gate's trigger rejects for
 * `autoApprove` (boolean) and `actionInput` (object), failing the run over a
 * field the caller simply did not set. Only executing the step shows what the
 * gate would actually receive.
 *
 * The child is never resolved here — the harness has no workflow registry, so
 * `workflow.execute` fails on lookup — but the engine records the rendered
 * inputs before it gets that far, which is the whole contract under test.
 * Output relay and the WAITING_FOR_CHILD resume still need a harness that can
 * run a real child.
 */
const bridgeYaml = (): string => {
  const definition = getManagedWorkflowDefinition(ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID);
  if (!definition || !('yaml' in definition) || typeof definition.yaml !== 'string') {
    throw new Error(`Managed definition ${ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID} has no yaml`);
  }
  return definition.yaml;
};

// A stand-in for the agenticInvestigations step, which this plugin cannot
// import: only its `reopened` output matters to the forward.
const REOPEN_STEP_ID = 'investigations.reopen';
const reopenStep = (reopened: boolean) =>
  createServerStepDefinition({
    id: REOPEN_STEP_ID,
    category: StepCategory.Kibana,
    label: 'Reopen investigation (stub)',
    description: 'Reports a fixed reopened flag',
    inputSchema: z.object({ conversationId: z.string() }),
    outputSchema: z.object({ reopened: z.boolean(), title: z.string() }),
    handler: async () => ({ output: { reopened, title: 'Investigation' } }),
  });

// What a Worker's call carries: the service account it passed on with `run-as-mode: inherit`.
const WORKER_IDENTITY = {
  type: 'service_account' as const,
  id: 'alertzero_alert_triage',
  inheritedFrom: { workloadId: 'system-security-floor-alert-triage-review' },
};

interface RunOptions {
  reopened?: boolean;
  /** Runs with an inherited service account, as a Worker calls the bridge. */
  asWorker?: boolean;
}

// By default the harness runs with no inherited identity, as a user's workflow
// calls the bridge, so it reaches the forward that runs the gate as the caller.
const runForward = async (
  inputs: Record<string, unknown>,
  { reopened = false, asWorker = false }: RunOptions = {}
) => {
  const engine = new WorkflowRunFixture();
  const { getStepDefinition, hasStepDefinition } = engine.dependencies.workflowsExtensions;
  (getStepDefinition as jest.Mock).mockImplementation((id: string) =>
    id === REOPEN_STEP_ID ? reopenStep(reopened) : undefined
  );
  (hasStepDefinition as jest.Mock).mockImplementation((id: string) => id === REOPEN_STEP_ID);
  await engine.runWorkflow({
    workflowYaml: bridgeYaml(),
    inputs,
    ...(asWorker ? { effectiveIdentity: WORKER_IDENTITY } : {}),
  });

  const [execution] = [...engine.stepExecutionRepositoryMock.stepExecutions.values()].filter(
    (step) => step.stepType === 'workflow.execute'
  );
  if (!execution) {
    throw new Error('The bridge never reached its forwarding step');
  }
  return execution;
};

const runBridge = async (inputs: Record<string, unknown>, options?: RunOptions) => {
  const execution = await runForward(inputs, options);
  return (execution.input as { inputs?: Record<string, unknown> }).inputs ?? {};
};

const MINIMAL_INPUTS = { conversationId: 'conv-1', comment: 'Tune the noisy rule' };

describe('system-create-alertzero-proposal forwarding', () => {
  it('supplies the origin the caller cannot set', async () => {
    await expect(runBridge(MINIMAL_INPUTS)).resolves.toMatchObject({ origin: 'alertzero' });
  });

  // `run-as-mode: inherit` from a run with no service account is refused by
  // the engine, so this is what lets a user's workflow raise a proposal.
  it('runs the gate as the caller when the bridge has no service account to pass on', async () => {
    const execution = await runForward(MINIMAL_INPUTS);

    expect(execution.stepId).toBe('create_proposal_as_caller');
    expect(execution.input).not.toHaveProperty('run-as-mode');
  });

  it('passes the inherited service account on to the gate when a Worker calls it', async () => {
    const execution = await runForward(MINIMAL_INPUTS, { asWorker: true });

    expect(execution.stepId).toBe('create_proposal_as_worker');
    expect(execution.input).toMatchObject({ 'run-as-mode': 'inherit' });
  });

  it('passes the caller values it was given straight through', async () => {
    const forwarded = await runBridge({
      ...MINIMAL_INPUTS,
      title: 'Tune noisy rule',
      actionInput: { ruleId: 'rule-1', nested: { enabled: true } },
    });

    expect(forwarded.conversationId).toBe('conv-1');
    expect(forwarded.title).toBe('Tune noisy rule');
    // The type survives the hop: the gate declares it `object`.
    expect(forwarded.actionInput).toEqual({ ruleId: 'rule-1', nested: { enabled: true } });
  });

  it('forwards a proposal id to the gate, next to the origin the bridge stamps', async () => {
    const forwarded = await runBridge({
      ...MINIMAL_INPUTS,
      proposalId: '6f1a8c2e-2f47-5c4b-9a33-7d2a1b4e6c50',
    });

    expect(forwarded.proposalId).toBe('6f1a8c2e-2f47-5c4b-9a33-7d2a1b4e6c50');
    expect(forwarded.origin).toBe('alertzero');
  });

  // The failure this is really guarding: `''` reaching a `boolean` or `object`
  // field fails the gate's trigger validation, so an omitted optional input
  // would take down a run that has nothing wrong with it.
  it.each(['actionInput', 'title', 'impact', 'confidence', 'expiresIn', 'proposalId'])(
    'leaves an omitted %s unset rather than blank',
    async (field) => {
      const forwarded = await runBridge(MINIMAL_INPUTS);

      expect(forwarded[field]).toBeUndefined();
      expect(forwarded[field]).not.toBe('');
    }
  );

  // `autoApprove` is the one forward that is not passed through, so an omitted
  // one arrives as a real boolean, never `''`.
  describe('autoApprove', () => {
    describe('from a Worker', () => {
      it('forwards false when the caller omits it', async () => {
        await expect(runBridge(MINIMAL_INPUTS, { asWorker: true })).resolves.toMatchObject({
          autoApprove: false,
        });
      });

      it('forwards the caller value when the investigation was already open', async () => {
        await expect(
          runBridge({ ...MINIMAL_INPUTS, autoApprove: true }, { asWorker: true, reopened: false })
        ).resolves.toMatchObject({ autoApprove: true });
      });

      it('forwards false when the investigation had to be reopened, even if the caller asked for true', async () => {
        await expect(
          runBridge({ ...MINIMAL_INPUTS, autoApprove: true }, { asWorker: true, reopened: true })
        ).resolves.toMatchObject({ autoApprove: false });
      });
    });

    // Approving unattended runs the action with an inherited service account,
    // which a caller's run does not have, so the bridge never asks for it.
    describe('from a user’s workflow', () => {
      it('forwards false when the caller omits it', async () => {
        await expect(runBridge(MINIMAL_INPUTS)).resolves.toMatchObject({ autoApprove: false });
      });

      it('forwards false even if the caller asked for true on an open investigation', async () => {
        await expect(
          runBridge({ ...MINIMAL_INPUTS, autoApprove: true }, { reopened: false })
        ).resolves.toMatchObject({ autoApprove: false });
      });
    });
  });
});
