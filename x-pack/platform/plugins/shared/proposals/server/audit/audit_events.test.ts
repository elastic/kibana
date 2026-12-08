/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Proposal } from '@kbn/proposals-common';
import {
  ProposalActionAuditAction,
  proposalActionAuditEvent,
  proposalActionEndAuditEvent,
  proposalActionStartAuditEvent,
} from './audit_events';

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

describe('proposal action audit events', () => {
  describe('proposalActionStartAuditEvent', () => {
    it('is an unknown-outcome start event carrying the proposal and its action', () => {
      expect(
        proposalActionStartAuditEvent({
          proposalId: 'proposal-1',
          actionWorkflowId: 'isolate-host',
          decidedBy: 'analyst',
          decisionMode: 'manual',
        })
      ).toEqual({
        message: 'User is executing action [workflow=isolate-host] of proposal [id=proposal-1]',
        event: {
          action: 'proposal_action_start',
          category: ['process'],
          type: ['start'],
          outcome: 'unknown',
        },
        kibana: { saved_object: { type: 'proposal', id: 'proposal-1' } },
        labels: {
          action_workflow_id: 'isolate-host',
          decided_by: 'analyst',
          decision_mode: 'manual',
        },
      });
    });

    it('omits the decider labels rather than writing empty ones', () => {
      const event = proposalActionStartAuditEvent({
        proposalId: 'proposal-1',
        actionWorkflowId: 'isolate-host',
        decidedBy: null,
      });

      expect(event.labels).toEqual({ action_workflow_id: 'isolate-host' });
    });
  });

  describe('proposalActionEndAuditEvent', () => {
    it('is a success event naming the execution that ran', () => {
      const event = proposalActionEndAuditEvent({
        proposalId: 'proposal-1',
        actionWorkflowId: 'isolate-host',
        status: 'succeeded',
        actionExecutionId: 'action-exec-1',
      });

      expect(event).toMatchObject({
        message: 'Action [workflow=isolate-host] of proposal [id=proposal-1] succeeded',
        event: {
          action: 'proposal_action_end',
          category: ['process'],
          type: ['end'],
          outcome: 'success',
        },
        labels: { action_workflow_id: 'isolate-host', action_execution_id: 'action-exec-1' },
      });
      expect(event.error).toBeUndefined();
    });

    it('is a failure event carrying the error message', () => {
      expect(
        proposalActionEndAuditEvent({
          proposalId: 'proposal-1',
          actionWorkflowId: 'isolate-host',
          status: 'failed',
          executionError: 'action exploded',
        })
      ).toMatchObject({
        message: 'Action [workflow=isolate-host] of proposal [id=proposal-1] failed',
        event: { action: 'proposal_action_end', outcome: 'failure' },
        error: { code: 'proposal_action_failed', message: 'action exploded' },
      });
    });

    it('carries no error field when a failure left no message', () => {
      const event = proposalActionEndAuditEvent({
        proposalId: 'proposal-1',
        actionWorkflowId: 'isolate-host',
        status: 'failed',
      });

      expect(event.event?.outcome).toBe('failure');
      expect(event).not.toHaveProperty('error');
    });
  });

  describe('proposalActionAuditEvent', () => {
    it('returns a start event once an action proposal begins executing', () => {
      const event = proposalActionAuditEvent(
        proposal({
          actionWorkflowId: 'isolate-host',
          decidedBy: { username: 'analyst', fullName: null, email: null },
          decisionMode: 'manual',
        })
      );

      expect(event?.event?.action).toBe(ProposalActionAuditAction.START);
      expect(event?.labels).toEqual({
        action_workflow_id: 'isolate-host',
        decided_by: 'analyst',
        decision_mode: 'manual',
      });
    });

    it('returns an end event when the action succeeds or fails', () => {
      const succeeded = proposalActionAuditEvent(
        proposal({ status: 'succeeded', actionWorkflowId: 'isolate-host' })
      );
      const failed = proposalActionAuditEvent(
        proposal({ status: 'failed', actionWorkflowId: 'isolate-host', executionError: 'boom' })
      );

      expect(succeeded?.event).toMatchObject({
        action: 'proposal_action_end',
        outcome: 'success',
      });
      expect(failed?.event).toMatchObject({ action: 'proposal_action_end', outcome: 'failure' });
      expect(failed?.error).toEqual({ code: 'proposal_action_failed', message: 'boom' });
    });

    it.each<[string, Partial<Proposal>]>([
      ['no_action', { status: 'no_action' }],
      ['dismissed', { status: 'no_action', decision: 'dismissed' }],
      ['pending', { status: 'pending' }],
      ['expired', { status: 'expired' }],
      ['superseded', { status: 'superseded' }],
    ])('returns nothing for a proposal that ended as %s, even with an action', (_, overrides) => {
      expect(
        proposalActionAuditEvent(proposal({ ...overrides, actionWorkflowId: 'isolate-host' }))
      ).toBeUndefined();
    });

    it.each<Proposal['status']>(['executing', 'succeeded', 'failed'])(
      'returns nothing for a proposal with no action, even when %s',
      (status) => {
        expect(proposalActionAuditEvent(proposal({ status }))).toBeUndefined();
      }
    );

    it('never carries the action input', () => {
      const event = proposalActionAuditEvent(
        proposal({
          actionWorkflowId: 'isolate-host',
          actionInput: { hostId: 'prod-web-1', secret: 'hunter2' },
        })
      );

      expect(JSON.stringify(event)).not.toContain('prod-web-1');
      expect(JSON.stringify(event)).not.toContain('hunter2');
    });
  });
});
