/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditEvent } from '@kbn/core-security-server';
import type { Proposal, ProposalStatus } from '@kbn/proposals-common';
import {
  ProposalActionAuditAction,
  ProposalActionEndedBy,
  proposalActionAuditEvent,
  proposalActionEndAuditEvent,
  proposalActionStartAuditEvent,
} from './audit_events';

const ACTION_WORKFLOW_ID = 'isolate-host';

const proposal = (overrides: Partial<Proposal>): Proposal =>
  ({
    id: 'proposal-1',
    spaceId: 'space-a',
    conversationId: 'conv-1',
    title: 'Isolate the host',
    comment: 'The host looks compromised',
    status: 'executing',
    impact: 'medium',
    confidence: 'high',
    origin: 'alertzero',
    createdAt: '2026-12-08T10:00:00.000Z',
    ...overrides,
  }) as Proposal;

/** The action proposal an approved write leaves behind. */
const executing = (overrides: Partial<Proposal> = {}) =>
  proposal({
    status: 'executing',
    decision: 'approved',
    decidedBy: { username: 'analyst', fullName: 'Ana List', email: null },
    decisionMode: 'manual',
    actionWorkflowId: ACTION_WORKFLOW_ID,
    actionInput: { hostId: 'prod-web-1', secret: 'hunter2' },
    ...overrides,
  });

/** The event of the write that moved an action proposal to `status`. */
const transition = (
  status: Partial<Proposal>,
  previousStatus: ProposalStatus = 'pending',
  actsForDecider = false
) =>
  proposalActionAuditEvent({
    previousStatus,
    proposal: executing(status),
    endedBy: ProposalActionEndedBy.STEP,
    actsForDecider,
  });

describe('proposal action audit events', () => {
  describe('proposalActionStartAuditEvent', () => {
    it('is an unknown-outcome start event carrying the proposal and its action', () => {
      expect(
        proposalActionStartAuditEvent({
          proposalId: 'proposal-1',
          spaceId: 'space-a',
          actionWorkflowId: ACTION_WORKFLOW_ID,
          decidedBy: 'analyst',
          decisionMode: 'manual',
        })
      ).toEqual({
        message: `User is executing action [workflow=${ACTION_WORKFLOW_ID}] of proposal [id=proposal-1]`,
        event: {
          action: 'proposal_action_start',
          category: ['process'],
          type: ['start'],
          outcome: 'unknown',
        },
        kibana: { space_id: 'space-a', saved_object: { type: 'proposal', id: 'proposal-1' } },
        labels: {
          action_workflow_id: ACTION_WORKFLOW_ID,
          decided_by: 'analyst',
          decision_mode: 'manual',
        },
      });
    });

    it('omits the decider labels rather than writing empty ones', () => {
      const event = proposalActionStartAuditEvent({
        proposalId: 'proposal-1',
        spaceId: 'space-a',
        actionWorkflowId: ACTION_WORKFLOW_ID,
        decidedBy: null,
      });

      expect(event.labels).toEqual({ action_workflow_id: ACTION_WORKFLOW_ID });
    });
  });

  describe('proposalActionEndAuditEvent', () => {
    it('is a success event naming the execution that ran', () => {
      const event = proposalActionEndAuditEvent({
        proposalId: 'proposal-1',
        spaceId: 'space-a',
        actionWorkflowId: ACTION_WORKFLOW_ID,
        status: 'succeeded',
        actionExecutionId: 'action-exec-1',
        endedBy: ProposalActionEndedBy.STEP,
        decidedBy: 'analyst',
        decisionMode: 'manual',
      });

      expect(event).toMatchObject({
        message: `Action [workflow=${ACTION_WORKFLOW_ID}] of proposal [id=proposal-1] succeeded`,
        event: {
          action: 'proposal_action_end',
          category: ['process'],
          type: ['end'],
          outcome: 'success',
        },
        kibana: { space_id: 'space-a', saved_object: { type: 'proposal', id: 'proposal-1' } },
        labels: {
          action_workflow_id: ACTION_WORKFLOW_ID,
          action_execution_id: 'action-exec-1',
          ended_by: 'workflow',
          decided_by: 'analyst',
          decision_mode: 'manual',
        },
      });
      expect(event.error).toBeUndefined();
    });

    it('is a failure event carrying a fixed error code and no message', () => {
      expect(
        proposalActionEndAuditEvent({
          proposalId: 'proposal-1',
          spaceId: 'space-a',
          actionWorkflowId: ACTION_WORKFLOW_ID,
          status: 'failed',
          endedBy: ProposalActionEndedBy.ORPHAN_SETTLE,
        })
      ).toEqual({
        message: `Action [workflow=${ACTION_WORKFLOW_ID}] of proposal [id=proposal-1] failed`,
        event: {
          action: 'proposal_action_end',
          category: ['process'],
          type: ['end'],
          outcome: 'failure',
        },
        kibana: { space_id: 'space-a', saved_object: { type: 'proposal', id: 'proposal-1' } },
        labels: {
          action_workflow_id: ACTION_WORKFLOW_ID,
          ended_by: 'orphan_settle',
        },
        error: { code: 'proposal_action_failed' },
      });
    });
  });

  describe('proposalActionAuditEvent', () => {
    it('returns a start event once an action proposal begins executing', () => {
      const event = transition({ status: 'executing' });

      expect(event?.event).toEqual({
        action: ProposalActionAuditAction.START,
        category: ['process'],
        type: ['start'],
        outcome: 'unknown',
      });
      expect(event?.labels).toEqual({
        action_workflow_id: ACTION_WORKFLOW_ID,
        decided_by: 'analyst',
        decision_mode: 'manual',
      });
    });

    it.each<[string, Proposal]>([
      ['succeeds', executing({ status: 'succeeded', actionExecutionId: 'action-exec-1' })],
      ['fails', executing({ status: 'failed', actionExecutionId: 'action-exec-1' })],
    ])('returns an end event naming who approved the action when it %s', (_, ended) => {
      const event = proposalActionAuditEvent({
        previousStatus: 'executing',
        proposal: ended,
        endedBy: ProposalActionEndedBy.STEP,
      });

      expect(event?.event).toMatchObject({
        action: ProposalActionAuditAction.END,
        type: ['end'],
        outcome: ended.status === 'succeeded' ? 'success' : 'failure',
      });
      expect(event?.labels).toEqual({
        action_workflow_id: ACTION_WORKFLOW_ID,
        action_execution_id: 'action-exec-1',
        ended_by: 'workflow',
        // The end line has to stand on its own: an entry that says something
        // failed is no use without saying who approved it.
        decided_by: ended.decidedBy?.username,
        decision_mode: ended.decisionMode,
      });
    });

    it.each<[string, Partial<Proposal>, ProposalStatus]>([
      ['start', { status: 'executing' }, 'pending'],
      ['end', { status: 'succeeded' }, 'executing'],
    ])(
      'names the approver as the user of a %s a step wrote for the approver, since its request names nobody',
      (_, status, previousStatus) => {
        const event = proposalActionAuditEvent({
          previousStatus,
          proposal: executing({
            ...status,
            decidedBy: { username: 'analyst', fullName: null, email: null, profileUid: 'uid-1' },
          }),
          endedBy: ProposalActionEndedBy.STEP,
          actsForDecider: true,
        });

        expect(event?.user).toEqual({ name: 'analyst', id: 'uid-1' });
      }
    );

    it.each<[string, Partial<Proposal>, ProposalStatus]>([
      ['start', { status: 'executing' }, 'pending'],
      ['end', { status: 'succeeded' }, 'executing'],
    ])(
      'names no user on a %s a step wrote for somebody else, though the record has an approver',
      (_, status, previousStatus) => {
        // A privileged workflow may write a record it does not own: the approver
        // did not take that step, so the event must not say they did.
        const event = transition(status, previousStatus);

        expect(event).toBeDefined();
        expect(event?.user).toBeUndefined();
        // The label still says who approved the action.
        expect(event?.labels).toMatchObject({ decided_by: 'analyst' });
      }
    );

    it('names the approver only when the write acts for them, whichever the transition', () => {
      expect(transition({ status: 'succeeded' }, 'executing', true)?.user).toMatchObject({
        name: 'analyst',
      });
      expect(transition({ status: 'succeeded' }, 'executing', false)?.user).toBeUndefined();
    });

    it('names no user when the write does not say it acts for the approver', () => {
      const event = proposalActionAuditEvent({
        previousStatus: 'executing',
        proposal: executing({ status: 'succeeded' }),
        endedBy: ProposalActionEndedBy.STEP,
      });

      expect(event?.user).toBeUndefined();
      expect(event?.labels).toMatchObject({ decided_by: 'analyst' });
    });

    it('names no user on the end a read settled, since the reader did not end the action', () => {
      const event = proposalActionAuditEvent({
        previousStatus: 'executing',
        proposal: executing({ status: 'failed' }),
        endedBy: ProposalActionEndedBy.ORPHAN_SETTLE,
        // Even a caller that claims to act for the approver cannot make a read's settle theirs.
        actsForDecider: true,
      });

      expect(event?.user).toBeUndefined();
    });

    it('names no user when the record has no decider', () => {
      expect(transition({ status: 'executing', decidedBy: undefined })?.user).toBeUndefined();
    });

    it('leaves the decider labels off the end event when the record has none', () => {
      const event = proposalActionAuditEvent({
        previousStatus: 'executing',
        proposal: executing({ status: 'failed', decidedBy: undefined, decisionMode: undefined }),
        endedBy: ProposalActionEndedBy.STEP,
      });

      expect(event?.labels).toEqual({
        action_workflow_id: ACTION_WORKFLOW_ID,
        ended_by: 'workflow',
      });
    });

    it.each<[string, Partial<Proposal>]>([
      ['no_action', { status: 'no_action' }],
      ['dismissed', { status: 'no_action', decision: 'dismissed' }],
      ['expired', { status: 'expired' }],
      ['superseded', { status: 'superseded' }],
    ])('returns nothing for a proposal that ended as %s, even with an action', (_, overrides) => {
      expect(transition(overrides)).toBeUndefined();
    });

    it.each<[string, ProposalStatus, Partial<Proposal>]>([
      ['is executed again', 'executing', { status: 'executing' }],
      ['is written failed a second time', 'failed', { status: 'failed' }],
      ['is written succeeded a second time', 'succeeded', { status: 'succeeded' }],
    ])(
      'returns nothing when an action that %s does not change status',
      (_, previous, overrides) => {
        expect(transition(overrides, previous)).toBeUndefined();
      }
    );

    it.each<Proposal['status']>(['executing', 'succeeded', 'failed'])(
      'returns nothing for a proposal with no action, even when %s',
      (status) => {
        expect(transition({ status, actionWorkflowId: undefined })).toBeUndefined();
      }
    );

    it('returns nothing for a write that only annotates a record', () => {
      expect(
        transition({ executionError: 'boom', rationale: 'wrong host' }, 'executing')
      ).toBeUndefined();
    });

    it('reports an end even when the same write annotates the record', () => {
      const event = transition({
        status: 'failed',
        executionError: 'boom',
        decidedAt: '2026-12-08T11:00:00.000Z',
      });

      expect(event?.event).toMatchObject({ action: 'proposal_action_end', outcome: 'failure' });
    });

    it.each([
      ['a start', { status: 'executing' }],
      ['a successful end', { status: 'succeeded' }],
      ['a failed end', { status: 'failed', executionError: 'host prod-web-1 not found' }],
    ] as Array<[string, Partial<Proposal>]>)(
      'never carries the action input on %s',
      (_, overrides) => {
        const event = transition(overrides);

        expect(event).toBeDefined();
        expect(JSON.stringify(event)).not.toContain('prod-web-1');
        expect(JSON.stringify(event)).not.toContain('hunter2');
      }
    );

    it('never carries the stored failure text, which can quote the action input', () => {
      const event = transition({
        status: 'failed',
        actionExecutionId: 'action-exec-1',
        executionError: 'Cannot isolate prod-web-1: secret hunter2 rejected',
      });

      expect(event).toBeDefined();
      expect(JSON.stringify(event)).not.toContain('prod-web-1');
      expect(JSON.stringify(event)).not.toContain('hunter2');
      expect(JSON.stringify(event)).not.toContain('Cannot isolate');
      expect(event?.error).toEqual({ code: 'proposal_action_failed' });
    });
  });

  describe('every event', () => {
    const events: Array<[string, AuditEvent | undefined]> = [
      ['start', transition({ status: 'executing' })],
      ['success end', transition({ status: 'succeeded' })],
      ['failure end', transition({ status: 'failed' })],
    ];

    it.each(events)('%s names the proposal as the saved object it is about', (_, event) => {
      expect(event?.kibana?.saved_object).toEqual({ type: 'proposal', id: 'proposal-1' });
    });

    it.each(events)('%s names the space the proposal lives in', (_, event) => {
      expect(event?.kibana?.space_id).toBe('space-a');
    });

    it('names the space on an end the orphan settle wrote, which core cannot add without a request', () => {
      const event = proposalActionAuditEvent({
        previousStatus: 'executing',
        proposal: executing({ status: 'failed', spaceId: 'space-b' }),
        endedBy: ProposalActionEndedBy.ORPHAN_SETTLE,
      });

      expect(event?.kibana?.space_id).toBe('space-b');
    });

    it.each(events)('%s classifies as a process event', (_, event) => {
      expect(event?.event?.category).toEqual(['process']);
    });
  });
});
