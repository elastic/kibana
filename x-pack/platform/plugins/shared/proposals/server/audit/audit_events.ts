/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditEvent } from '@kbn/core-security-server';
import type { Proposal, ProposalStatus } from '@kbn/proposals-common';

export enum ProposalActionAuditAction {
  START = 'proposal_action_start',
  END = 'proposal_action_end',
}

/** Which write ended the action: a workflow step, or the read that found its gate gone. */
export enum ProposalActionEndedBy {
  STEP = 'workflow',
  ORPHAN_SETTLE = 'orphan_settle',
}

const PROPOSAL_SAVED_OBJECT_TYPE = 'proposal';

/** Who approved the action and how. Read from the stored record on start and on end, so the two agree. */
const deciderLabels = ({
  decidedBy,
  decisionMode,
}: {
  decidedBy?: string | null;
  decisionMode?: string;
}) => ({
  ...(decidedBy ? { decided_by: decidedBy } : {}),
  ...(decisionMode ? { decision_mode: decisionMode } : {}),
});

export interface ProposalActionStartAuditEventParams {
  proposalId: string;
  spaceId: string;
  actionWorkflowId: string;
  decidedBy?: string | null;
  decisionMode?: string;
}

/**
 * Audits an approved proposal's action starting. Outcome is `unknown` because
 * the action has not run yet; core adds the caller and the request id.
 * Never carries the action input.
 */
export const proposalActionStartAuditEvent = ({
  proposalId,
  spaceId,
  actionWorkflowId,
  decidedBy,
  decisionMode,
}: ProposalActionStartAuditEventParams): AuditEvent => ({
  message: `User is executing action [workflow=${actionWorkflowId}] of proposal [id=${proposalId}]`,
  event: {
    action: ProposalActionAuditAction.START,
    category: ['process'],
    type: ['start'],
    outcome: 'unknown',
  },
  kibana: {
    space_id: spaceId,
    saved_object: { type: PROPOSAL_SAVED_OBJECT_TYPE, id: proposalId },
  },
  labels: {
    action_workflow_id: actionWorkflowId,
    ...deciderLabels({ decidedBy, decisionMode }),
  },
});

export interface ProposalActionEndAuditEventParams {
  proposalId: string;
  spaceId: string;
  actionWorkflowId: string;
  status: 'succeeded' | 'failed';
  /** The execution that ran the action, when the writer could resolve it. */
  actionExecutionId?: string;
  endedBy: ProposalActionEndedBy;
  decidedBy?: string | null;
  decisionMode?: string;
}

/**
 * Audits an approved proposal's action ending, as `success` or `failure`.
 *
 * A failure carries a fixed error code and no message: the stored
 * `executionError` is whatever the action or its workflow reported, so it can
 * quote the action input back.
 */
export const proposalActionEndAuditEvent = ({
  proposalId,
  spaceId,
  actionWorkflowId,
  status,
  actionExecutionId,
  endedBy,
  decidedBy,
  decisionMode,
}: ProposalActionEndAuditEventParams): AuditEvent => {
  const failed = status === 'failed';
  return {
    message: failed
      ? `Action [workflow=${actionWorkflowId}] of proposal [id=${proposalId}] failed`
      : `Action [workflow=${actionWorkflowId}] of proposal [id=${proposalId}] succeeded`,
    event: {
      action: ProposalActionAuditAction.END,
      category: ['process'],
      type: ['end'],
      outcome: failed ? 'failure' : 'success',
    },
    kibana: {
      space_id: spaceId,
      saved_object: { type: PROPOSAL_SAVED_OBJECT_TYPE, id: proposalId },
    },
    labels: {
      action_workflow_id: actionWorkflowId,
      ...(actionExecutionId ? { action_execution_id: actionExecutionId } : {}),
      ended_by: endedBy,
      ...deciderLabels({ decidedBy, decisionMode }),
    },
    ...(failed ? { error: { code: 'proposal_action_failed' } } : {}),
  };
};

/** The start or end event a move to this status is, before it names who acted. */
const eventForStatus = (
  proposal: Proposal,
  actionWorkflowId: string,
  endedBy: ProposalActionEndedBy
): AuditEvent | undefined => {
  if (proposal.status === 'executing') {
    return proposalActionStartAuditEvent({
      proposalId: proposal.id,
      spaceId: proposal.spaceId,
      actionWorkflowId,
      decidedBy: proposal.decidedBy?.username,
      decisionMode: proposal.decisionMode,
    });
  }

  if (proposal.status === 'succeeded' || proposal.status === 'failed') {
    return proposalActionEndAuditEvent({
      proposalId: proposal.id,
      spaceId: proposal.spaceId,
      actionWorkflowId,
      status: proposal.status,
      actionExecutionId: proposal.actionExecutionId,
      endedBy,
      decidedBy: proposal.decidedBy?.username,
      decisionMode: proposal.decisionMode,
    });
  }

  return undefined;
};

/**
 * The audit event for the move a completed write made, or undefined when there
 * is none to audit. Takes the status before and after the write, because only a
 * change counts: a settled action may be written `failed` a second time, and
 * that is not a second end.
 *
 * A step runs under a fake request that names no user, and core keeps an
 * event's own user only when its request names none, so the event names the
 * approver a write acts for. `actsForDecider` says whether it does, which only
 * the writer knows: a privileged workflow may write a record it does not own,
 * and the approver did not take that step. A settle a read triggered is
 * nobody's act and names no one, even when passed as acting for the approver.
 */
export const proposalActionAuditEvent = ({
  previousStatus,
  proposal,
  endedBy,
  actsForDecider = false,
}: {
  previousStatus: ProposalStatus;
  proposal: Proposal;
  endedBy: ProposalActionEndedBy;
  actsForDecider?: boolean;
}): AuditEvent | undefined => {
  const { actionWorkflowId, decidedBy } = proposal;
  if (!actionWorkflowId || previousStatus === proposal.status) {
    return undefined;
  }
  const event = eventForStatus(proposal, actionWorkflowId, endedBy);
  const approver = actsForDecider && endedBy === ProposalActionEndedBy.STEP ? decidedBy : undefined;
  return event && approver?.username
    ? {
        ...event,
        user: {
          name: approver.username,
          ...(approver.profileUid ? { id: approver.profileUid } : {}),
        },
      }
    : event;
};
