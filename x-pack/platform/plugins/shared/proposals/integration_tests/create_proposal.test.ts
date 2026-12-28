/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-internal/mocks';
import { ExecutionStatus } from '@kbn/workflows';
import type { ProposalGateFixture } from './proposal_gate_fixture';
import { createProposalGateFixture } from './proposal_gate_fixture';

const ACTION_WORKFLOW_ID = 'system-alertzero-action-create-rule';

/**
 * Drives the shipped gate workflow through the real execution engine, with
 * Elasticsearch replaced by a Map.
 *
 * The YAML-shape unit tests assert how the loop is wired; these assert what it
 * does. That distinction matters because the loop's correctness rests on engine
 * semantics a shape test cannot see — that a parked gate re-parks on a fresh
 * step execution, that `data.set` variables survive a resume, and that every
 * decision/status pair the workflow writes is one the service will accept.
 */
/**
 * Hours between `from` and the proposal's recorded deadline. Approximate by
 * construction: the service stamps `expiresAt` from its own clock a few
 * milliseconds after the caller reads one, so assertions compare to a
 * precision, not to an exact boundary.
 */
const hoursUntilDeadline = (fixture: ProposalGateFixture, from: number): number =>
  (Date.parse(fixture.onlyProposal().expiresAt!) - from) / 3_600_000;

describe('create-investigation-proposal workflow execution', () => {
  let fixture: ProposalGateFixture;

  beforeEach(() => {
    fixture = createProposalGateFixture();
  });

  describe('parking on the gate', () => {
    it('should create an undecided proposal and wait for a human', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });

      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
      const proposal = fixture.onlyProposal();
      expect(proposal.status).toBe('pending');
      expect(proposal.decision).toBeUndefined();
    });

    it('should record the deadline it will hold every attempt to', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });

      expect(fixture.onlyProposal().expiresAt).toEqual(expect.any(String));
    });

    it('should default that deadline to 72h when the caller does not ask for one', async () => {
      const before = Date.now();
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });

      expect(hoursUntilDeadline(fixture, before)).toBeCloseTo(72, 1);
    });

    it('should honour a deadline the caller does ask for', async () => {
      // The gate parks against whatever this resolves to, so a worker that
      // knows its decision is urgent can shorten the window without the queue
      // and the gate disagreeing about when it expires.
      const before = Date.now();
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID, expiresIn: '4h' });

      expect(hoursUntilDeadline(fixture, before)).toBeCloseTo(4, 1);
    });

    it('should park the gate for that deadline, not for the default', async () => {
      // The recorded `expiresAt` and the duration the gate is actually held
      // for are two different values, and only the second one decides when an
      // unanswered proposal expires. This reads the rendered `dynamicTimeout`
      // the engine froze at wait-entry, which is what the idle wake-up and the
      // resume check both consult.
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID, expiresIn: '4h' });

      const parkedSeconds = Number(String(fixture.gateTimeout()).replace(/s$/, ''));
      expect(parkedSeconds).toBeGreaterThan(3.9 * 3600);
      expect(parkedSeconds).toBeLessThanOrEqual(4 * 3600);
    });

    it('should expire at that deadline rather than holding for 72h', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID, expiresIn: '4h' });
      await fixture.timeOutGate(5 * 60 * 60 * 1000);

      expect(fixture.onlyProposal().status).toBe('expired');
    });

    it('should record the execution so approving resumes the run that created it', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });

      expect(fixture.onlyProposal().workflowExecutionId).toBe('fake_workflow_execution_id');
    });

    it('should fill the grouping and ranking fields a caller left out', async () => {
      // The caller passes only what it knows, and the YAML renders every other
      // input as `''` — Liquid has no way to omit a key. Left as empty strings
      // these reach the queue, which groups by category and silently drops
      // whatever it cannot group, so the proposal never appears at all.
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });

      const proposal = fixture.onlyProposal();
      // Resolved from the action workflow's own declared metadata, which an
      // empty-string category would have taken precedence over.
      expect(proposal.category).toBe('tune');
      expect(proposal.impact).toBe('low');
      expect(proposal.confidence).toBe('medium');
    });
  });

  describe('a caller-supplied proposalId', () => {
    const ID = '6f1a8c2e-2f47-5c4b-9a33-7d2a1b4e6c50';

    it('should create the proposal under that id and park on it', async () => {
      await fixture.start({ proposalId: ID });

      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
      expect(fixture.onlyProposal().id).toBe(ID);
    });

    it.each([
      ['live', undefined],
      ['dismissed', false],
    ])(
      'should fail the run, gate nothing and touch nothing when the id belongs to a %s proposal',
      async (_label, answer) => {
        // The service refuses a duplicate id and says nothing more, and the
        // workflow does not interpret it. It fails at the create step, before any
        // proposal id is held, so the failure handler has nothing to settle and
        // no gate is ever parked.
        await fixture.start({ proposalId: ID });
        if (answer !== undefined) {
          await fixture.resume(answer);
        }
        const existing = fixture.onlyProposal();
        const cardsBefore = fixture.attachedProposalIds().length;

        await fixture.start({ proposalId: ID });

        expect(fixture.executionStatus()).toBe(ExecutionStatus.FAILED);
        expect(fixture.proposals()).toHaveLength(1);
        expect(fixture.onlyProposal()).toEqual(existing);
        expect(fixture.attachedProposalIds()).toHaveLength(cardsBefore);
      }
    );

    it('should refuse an id another execution already created, without parking', async () => {
      await fixture.seedProposal({ id: ID });

      await fixture.start({ proposalId: ID });

      expect(fixture.executionStatus()).toBe(ExecutionStatus.FAILED);
      expect(fixture.stepExecutions('await_decision')).toHaveLength(0);
      expect(fixture.onlyProposal().status).toBe('pending');
    });

    it('should create and park normally under a different id', async () => {
      await fixture.seedProposal({ id: '0c5d1b9e-3a47-5f2b-8d61-9e4a7c2b1f08' });

      await fixture.start({ proposalId: ID });

      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
      expect(fixture.proposals()).toHaveLength(2);
    });

    it('should leave a proposal with no id unaffected: every run mints its own', async () => {
      await fixture.seedProposal({});

      await fixture.start({});

      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
      expect(fixture.proposals()).toHaveLength(2);
    });
  });

  describe('a proposal deleted while the gate is parked', () => {
    it('should let the gate end cleanly when its deadline passes', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });
      fixture.deleteProposals();

      await fixture.timeOutGate();

      expect(fixture.executionStatus()).toBe(ExecutionStatus.COMPLETED);
    });
  });

  describe('dismissal', () => {
    it('should settle as dismissed with no action and complete', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });

      await fixture.resume(false);

      const proposal = fixture.onlyProposal();
      expect(proposal.decision).toBe('dismissed');
      expect(proposal.status).toBe('no_action');
      expect(proposal.decidedAt).toEqual(expect.any(String));
      expect(fixture.executionStatus()).toBe(ExecutionStatus.COMPLETED);
    });

    it('should attribute the dismissal to whoever answered the gate', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });

      await fixture.resume(false, 'dismissing-analyst');

      expect(fixture.onlyProposal().decidedBy?.username).toBe('dismissing-analyst');
    });
  });

  describe('attributing a decision', () => {
    const approver = {
      username: 'analyst',
      fullName: 'Alice Analyst',
      email: 'alice@example.com',
      profileUid: 'u_analyst',
    };

    it('should record the profile of the user the resolution runs as', async () => {
      await fixture.start();
      fixture.setExecutingUser(approver);

      await fixture.resume(true, 'analyst');

      expect(fixture.onlyProposal().decidedBy).toEqual(approver);
      expect(fixture.onlyProposal().decisionMode).toBe('manual');
    });

    it('should fall back to the responder when the resolution runs as no user', async () => {
      await fixture.start();
      fixture.setExecutingUser(undefined);

      await fixture.resume(true, 'analyst');

      expect(fixture.onlyProposal().decidedBy).toEqual({
        username: 'analyst',
        fullName: null,
        email: null,
      });
    });
  });

  describe('a resolution that fails', () => {
    it('should park again for a human when it failed before deciding', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });
      fixture.failNextRead();

      await fixture.resume(true);

      const proposal = fixture.onlyProposal();
      expect(proposal.decision).toBeUndefined();
      expect(proposal.status).toBe('pending');
      expect(fixture.stepExecutions('await_decision', 'waitForApproval')).toHaveLength(2);
      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
    });

    it('should let the next answer decide the proposal it parked again on', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });
      fixture.failNextRead();
      await fixture.resume(true);

      await fixture.resume(false, 'second-analyst');

      expect(fixture.onlyProposal()).toMatchObject({
        decision: 'dismissed',
        status: 'no_action',
        decidedBy: { username: 'second-analyst' },
      });
      expect(fixture.executionStatus()).toBe(ExecutionStatus.COMPLETED);
    });

    it('should park for a human when an auto-approval failed before deciding', async () => {
      fixture.failNextRead();

      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID, autoApprove: true });

      // Nothing was written, so the proposal is not re-offered: the same one
      // waits for a human.
      const proposal = fixture.onlyProposal();
      expect(proposal.decision).toBeUndefined();
      expect(proposal.status).toBe('pending');
      expect(fixture.stepExecutions('await_decision', 'waitForApproval')).toHaveLength(1);
      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
    });

    it('should record an approval caught mid-action as failed and re-offer it', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });
      fixture.failNextStatusWrite('failed');

      await fixture.resume(true);

      const [original, clone] = fixture.proposals();
      expect(original).toMatchObject({
        decision: 'approved',
        status: 'failed',
        supersededBy: clone.id,
      });
      expect(original.executionError).toEqual(expect.stringContaining('may have run'));
      expect(clone.status).toBe('pending');
      expect(clone.workflowExecutionId).toBe('fake_workflow_execution_id');
      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
    });
  });

  describe('approving a proposal with no action', () => {
    it('should settle as approved with no action rather than staying awaiting', async () => {
      // Approval is the whole lifecycle when there is nothing to run, so
      // without `no_action` this would sit at `pending` forever.
      await fixture.start();

      await fixture.resume(true);

      const proposal = fixture.onlyProposal();
      expect(proposal.decision).toBe('approved');
      expect(proposal.status).toBe('no_action');
      expect(fixture.executionStatus()).toBe(ExecutionStatus.COMPLETED);
    });
  });

  describe('an unprivileged resumer', () => {
    it('should write nothing and park again for someone who can decide', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });
      fixture.setCanDecide(false);

      await fixture.resume(true);

      // The gate is spent, but the record is untouched — which is the whole
      // reason the privilege check precedes every write.
      const proposal = fixture.onlyProposal();
      expect(proposal.decision).toBeUndefined();
      expect(proposal.status).toBe('pending');
      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
    });

    it('should park on a new gate step execution, so a second answer can be claimed', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });
      fixture.setCanDecide(false);

      await fixture.resume(true);

      const gates = fixture.stepExecutions('await_decision', 'waitForApproval');
      expect(gates).toHaveLength(2);
      expect(gates[0].status).toBe(ExecutionStatus.COMPLETED);
      expect(gates[1].status).toBe(ExecutionStatus.WAITING_FOR_INPUT);
    });

    it('should let a privileged approver decide the re-parked proposal', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });
      fixture.setCanDecide(false);
      await fixture.resume(true);

      fixture.setCanDecide(true);
      await fixture.resume(false, 'privileged-analyst');

      const proposal = fixture.onlyProposal();
      expect(proposal.decision).toBe('dismissed');
      expect(proposal.decidedBy?.username).toBe('privileged-analyst');
      expect(fixture.executionStatus()).toBe(ExecutionStatus.COMPLETED);
    });

    it('should carry the proposal id across the park, proving variables survive a resume', async () => {
      // `data.set` is the only eviction-exempt step type, which is why the loop
      // keeps everything it carries in variables rather than step outputs.
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });
      const createdId = fixture.onlyProposal().id;
      fixture.setCanDecide(false);
      await fixture.resume(true);

      fixture.setCanDecide(true);
      await fixture.resume(false);

      expect(fixture.onlyProposal().id).toBe(createdId);
      expect(fixture.onlyProposal().decision).toBe('dismissed');
    });
  });

  describe('a proposal revised while its gate is parked', () => {
    it("runs the action against the revised actionInput, not the trigger's original", async () => {
      await fixture.start({
        actionWorkflowId: ACTION_WORKFLOW_ID,
        actionInput: { name: 'original-name' },
      });

      await fixture.revise({ actionInput: { name: 'analyst-corrected-name' } });
      await fixture.resume(true);

      const executions = fixture.stepExecutions('execute_as_approver', 'workflow.execute');
      expect(executions).toHaveLength(1);
      // The trigger's static `inputs.actionInput` still reads `original-name`;
      // asserting on the executed step's own recorded input, not on the
      // proposal record, is what actually proves the revision reached the
      // action rather than the workflow's original static trigger input.
      const input = executions[0].input as { inputs?: { actionInput?: Record<string, unknown> } };
      expect(input?.inputs?.actionInput).toEqual({ name: 'analyst-corrected-name' });
    });

    it('marks the pre-revision proposal superseded and settles the outcome on the revision', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });
      const original = fixture.onlyProposal();

      await fixture.revise({ comment: 'clarified per analyst request' });
      await fixture.resume(true);

      const [supersededOriginal, revision] = fixture.proposals();
      expect(fixture.attachedProposalIds()).toEqual(fixture.proposals().map(({ id }) => id));
      expect(supersededOriginal.id).toBe(original.id);
      expect(supersededOriginal.status).toBe('superseded');
      expect(supersededOriginal.supersededBy).toBe(revision.id);
      expect(revision.decision).toBe('approved');
    });

    // The loop no longer re-checks the clock after the gate. The engine's own
    // timeout task settles anything the deadline caught, and the release route
    // refuses an expired decision, so the only thing that reached the old
    // post-gate check was a resume landing in the seconds before Task Manager
    // claimed the timeout task. That decision is now honoured, and — the part
    // worth pinning — it is honoured against the revision, not the row it
    // replaced.
    it('honours a decision resumed after the deadline, against the live revision', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });
      const original = fixture.onlyProposal();

      await fixture.revise({ comment: 'clarified per analyst request' });
      await fixture.resumeAfterDeadline(true);

      const [predecessor, revision] = fixture.proposals();
      expect(predecessor.id).toBe(original.id);
      // Untouched: the decision has to land on the head, not resurrect the row
      // it replaced.
      expect(predecessor.status).toBe('superseded');
      expect(revision.decision).toBe('approved');
    });
  });

  describe('an external resume', () => {
    // Carries no request, so the engine wakes the pre-scheduled task under the
    // workflow runner's own API key. That identity always holds
    // `manage_proposals` — it had to, to create the proposal — so checking it
    // would authorize every click on a magic link as the Worker, and record the
    // Worker as the decider.
    const EXTERNAL_PRINCIPAL = 'external_resume:step-exec-1';

    it('should be refused and re-parked rather than decided as the Worker', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });

      await fixture.resume(true, EXTERNAL_PRINCIPAL);

      const proposal = fixture.onlyProposal();
      expect(proposal.decision).toBeUndefined();
      expect(proposal.status).toBe('pending');
      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
    });

    it('should be refused even though the execution identity is privileged', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });
      // Privileges are wide open, so only the responder check can refuse this.
      fixture.setCanDecide(true);

      await fixture.resume(true, EXTERNAL_PRINCIPAL);

      expect(fixture.onlyProposal().decision).toBeUndefined();
    });

    it('should still let an authenticated approver decide afterwards', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });
      await fixture.resume(true, EXTERNAL_PRINCIPAL);

      await fixture.resume(false, 'analyst');

      const proposal = fixture.onlyProposal();
      expect(proposal.decision).toBe('dismissed');
      expect(proposal.decidedBy?.username).toBe('analyst');
    });
  });

  describe('a failing action', () => {
    // The action workflow does not exist in this harness, so `workflow.execute`
    // fails — which is the branch worth exercising, because a successful action
    // needs no recovery.
    it('should settle the attempt as approved and failed', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });

      await fixture.resume(true);

      const failed = fixture.proposals()[0];
      expect(failed.decision).toBe('approved');
      expect(failed.status).toBe('failed');
      expect(failed.executionError).toEqual(expect.any(String));
    });

    it('should re-offer the subject as a fresh proposal and park again', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });

      await fixture.resume(true);

      const [original, clone] = fixture.proposals();
      expect(fixture.attachedProposalIds()).toEqual([original.id, clone.id]);
      expect(clone).toBeDefined();
      expect(original.supersededBy).toBe(clone.id);
      expect(clone.decision).toBeUndefined();
      expect(clone.status).toBe('pending');
      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
    });

    it('should inherit the deadline so a chain of retries cannot outlive it', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });

      await fixture.resume(true);

      const [original, clone] = fixture.proposals();
      expect(clone.expiresAt).toBe(original.expiresAt);
      expect(clone.createdAt).toBe(original.createdAt);
    });

    it('should point the clone at the same parked execution', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });

      await fixture.resume(true);

      const [, clone] = fixture.proposals();
      expect(clone.workflowExecutionId).toBe('fake_workflow_execution_id');
    });

    it('should leave no retry and end the gate when the conversation was deleted meanwhile', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });
      fixture.deleteConversation();

      await fixture.resume(true);

      const proposals = fixture.proposals();
      expect(proposals).toHaveLength(1);
      expect(proposals[0].decision).toBe('approved');
      expect(proposals[0].status).toBe('failed');
      expect(proposals[0].executionError).toEqual(expect.any(String));
      expect(proposals[0].supersededBy).toBeUndefined();
      expect(fixture.attachedProposalIds()).toEqual([proposals[0].id]);
      expect(fixture.executionStatus()).toBe(ExecutionStatus.FAILED);
    });

    it('should let the clone be dismissed on the next answer', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });
      await fixture.resume(true);

      await fixture.resume(false);

      const [original, clone] = fixture.proposals();
      // The original keeps the outcome it already settled on.
      expect(original.status).toBe('failed');
      expect(clone.decision).toBe('dismissed');
      expect(clone.status).toBe('no_action');
      expect(fixture.executionStatus()).toBe(ExecutionStatus.COMPLETED);
    });
  });

  // A failed auto-approved attempt is re-offered to a human, and the retry runs from
  // the other execute step. A step that did not run on a pass keeps its previous
  // output, so the retry must settle on its own result, never the worker's stale one.
  // This harness has no workflow registry, so both attempts fail; each error names the
  // step that ran, which is what shows whose result was adopted.
  describe('an auto-approved action that fails, then a human retry', () => {
    beforeEach(async () => {
      fixture.setActionMetadata({
        name: 'Close alerts',
        category: 'respond',
        approvalPolicy: 'autonomy-dependent',
      });
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID, autoApprove: true });
    });

    it('runs the first attempt as the worker and parks the clone for a human', () => {
      const [first, clone] = fixture.proposals();

      expect(fixture.stepExecutions('execute_as_worker', 'workflow.execute')).toHaveLength(1);
      expect(fixture.stepExecutions('execute_as_approver', 'workflow.execute')).toHaveLength(0);
      expect(first.status).toBe('failed');
      expect(first.executionError).toContain('"execute_as_worker"');
      expect(clone.status).toBe('pending');
      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
    });

    it('runs the retry as the approver without re-running the worker step', async () => {
      await fixture.resume(true);

      expect(fixture.stepExecutions('execute_as_worker', 'workflow.execute')).toHaveLength(1);
      expect(fixture.stepExecutions('execute_as_approver', 'workflow.execute')).toHaveLength(1);
      // Only the first pass adopted a worker result.
      expect(fixture.stepExecutions('adopt_worker_result', 'data.set')).toHaveLength(1);
    });

    it("settles the retry on the approver's own result, not the worker's stale error", async () => {
      await fixture.resume(true);

      const [, retry] = fixture.proposals();
      expect(retry.decision).toBe('approved');
      expect(retry.status).toBe('failed');
      expect(retry.executionError).toContain('"execute_as_approver"');
      expect(retry.executionError).not.toContain('"execute_as_worker"');
    });
  });

  describe('a gate nobody answers', () => {
    it('should settle as expired once the gate times out', async () => {
      await fixture.start();
      await fixture.timeOutGate();

      const proposal = fixture.onlyProposal();
      expect(proposal.status).toBe('expired');
      // Nobody answered, so there is no decision to record — `expired` is the
      // only terminal status an undecided proposal has.
      expect(proposal.decision).toBeUndefined();
      expect(proposal.decidedBy).toBeUndefined();
    });

    it('should complete rather than fail, since a timeout is an expected end', async () => {
      await fixture.start();
      await fixture.timeOutGate();

      // The step-level handler on the gate is what makes this `completed`:
      // without it the workflow-level handler settles the record but ends the
      // run as `failed` and skips the output step.
      expect(fixture.executionStatus()).toBe(ExecutionStatus.COMPLETED);
    });

    it('should not read a timed-out gate as a dismissal', async () => {
      await fixture.start();
      await fixture.timeOutGate();

      // A timed-out gate answers blank, which the dismissal branch would
      // otherwise record as a decision nobody made.
      expect(fixture.onlyProposal().dismissReason).toBeUndefined();
      expect(fixture.stepExecutions('record_dismissal')).toHaveLength(0);
    });

    it('should carry the timeout onto the record, so the queue can say why', async () => {
      await fixture.start();
      await fixture.timeOutGate();

      expect(fixture.onlyProposal().executionError).toContain('timeout');
    });
  });

  // A cancelled gate runs no handler, so the workflow never settles its record;
  // the service has to, the next time the proposal is read or decided.
  describe('a cancelled gate', () => {
    const SPACE_ID = 'fake_space_id';

    it('should settle the proposal as aborted on the next read', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });
      fixture.cancelGate();

      const proposal = await fixture.service.get(
        fixture.onlyProposal().id,
        SPACE_ID,
        httpServerMock.createKibanaRequest()
      );

      expect(proposal.status).toBe('aborted');
      expect(fixture.onlyProposal()).toMatchObject({
        status: 'aborted',
        executionError: expect.stringContaining('cancelled'),
      });
      expect(fixture.onlyProposal().decision).toBeUndefined();
    });

    it('should refuse a decision on it and settle the proposal instead', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });
      fixture.cancelGate();

      await expect(
        fixture.service.releaseGate(fixture.onlyProposal().id, {
          approved: true,
          spaceId: SPACE_ID,
          request: httpServerMock.createKibanaRequest(),
        })
      ).rejects.toThrow(/can no longer be decided/);

      expect(fixture.onlyProposal().status).toBe('aborted');
      expect(fixture.stepExecutions('execute_action', 'workflow.execute')).toHaveLength(0);
    });

    it('should leave a proposal whose gate is still parked to the gate', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID });

      await fixture.service.get(
        fixture.onlyProposal().id,
        SPACE_ID,
        httpServerMock.createKibanaRequest()
      );

      expect(fixture.onlyProposal().status).toBe('pending');
      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
    });
  });

  describe('autonomy', () => {
    it('should skip the gate for an action the caller already authorised', async () => {
      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID, autoApprove: true });

      // Never parked: the first proposal was decided without a human, and its
      // action failed, so it was re-offered — this time gated.
      const [first, retry] = fixture.proposals();
      expect(first.decision).toBe('approved');
      expect(first.decisionMode).toBe('auto');
      expect(retry.decisionMode).toBeUndefined();
      expect(fixture.stepExecutions('await_decision', 'waitForApproval')).toHaveLength(1);
      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
    });

    it('should still gate a proposal with no action, whatever the flag says', async () => {
      await fixture.start({ autoApprove: true });

      // Approval is the entire lifecycle here, so there is no autonomy to
      // resolve and the flag is deliberately ignored.
      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
      expect(fixture.onlyProposal().decision).toBeUndefined();
    });

    it('should still gate an always-gate action the caller tried to authorise', async () => {
      fixture.setActionMetadata({
        name: 'Create rule',
        category: 'tune',
        approvalPolicy: 'always-gate',
      });

      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID, autoApprove: true });

      // The action's own declaration outranks whatever autonomy the caller
      // resolved, so a Worker cannot auto-approve it by mistake.
      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
      expect(fixture.onlyProposal().decision).toBeUndefined();
    });

    it('should gate when the action metadata could not be read at all', async () => {
      fixture.failActionLookup();

      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID, autoApprove: true });

      // Creation swallows the read failure, so an unreadable policy is
      // indistinguishable from a permissive one — a transient outage must not
      // be what lets an action run unattended.
      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
      expect(fixture.onlyProposal().decision).toBeUndefined();
    });

    it('should skip the gate for an autonomy-dependent action', async () => {
      fixture.setActionMetadata({
        name: 'Create rule',
        category: 'tune',
        approvalPolicy: 'autonomy-dependent',
      });

      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID, autoApprove: true });

      // Only `always-gate` overrides the caller.
      expect(fixture.proposals()[0].decision).toBe('approved');
    });

    it('should gate an action that declares no approval policy', async () => {
      fixture.setActionMetadata({ name: 'Create rule', category: 'tune' });

      await fixture.start({ actionWorkflowId: ACTION_WORKFLOW_ID, autoApprove: true });

      // The policy is required, so metadata without one is invalid and reads
      // as unresolved: an action whose author never said it may run unattended
      // waits for a human.
      expect(fixture.executionStatus()).toBe(ExecutionStatus.WAITING_FOR_INPUT);
      expect(fixture.onlyProposal().decision).toBeUndefined();
    });
  });
});
