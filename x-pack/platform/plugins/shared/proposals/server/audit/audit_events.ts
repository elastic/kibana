/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditEvent } from '@kbn/core-security-server';
import type { Proposal } from '@kbn/proposals-common';

export enum ProposalActionAuditAction {
  START = 'proposal_action_start',
  END = 'proposal_action_end',
}

const PROPOSAL_SAVED_OBJECT_TYPE = 'proposal';

export interface ProposalActionStartAuditEventParams {
  proposalId: string;
  actionWorkflowId: string;
  decidedBy?: string | null;
  decisionMode?: string;
}

/**
 * Audits an approved proposal's action starting. Outcome is `unknown` because
 * the action has not run yet; core adds the caller, the space and the request id.
 * Never carries the action input.
 */
export const proposalActionStartAuditEvent = ({
  proposalId,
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
    saved_object: { type: PROPOSAL_SAVED_OBJECT_TYPE, id: proposalId },
  },
  labels: {
    action_workflow_id: actionWorkflowId,
    ...(decidedBy ? { decided_by: decidedBy } : {}),
    ...(decisionMode ? { decision_mode: decisionMode } : {}),
  },
});

export interface ProposalActionEndAuditEventParams {
  proposalId: string;
  actionWorkflowId: string;
  status: 'succeeded' | 'failed';
  actionExecutionId?: string;
  executionError?: string;
}

/** Audits an approved proposal's action ending, as `success` or `failure`. */
export const proposalActionEndAuditEvent = ({
  proposalId,
  actionWorkflowId,
  status,
  actionExecutionId,
  executionError,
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
      saved_object: { type: PROPOSAL_SAVED_OBJECT_TYPE, id: proposalId },
    },
    labels: {
      action_workflow_id: actionWorkflowId,
      ...(actionExecutionId ? { action_execution_id: actionExecutionId } : {}),
    },
    ...(failed && executionError !== undefined
      ? { error: { code: 'proposal_action_failed', message: executionError } }
      : {}),
  };
};

/**
 * The audit event for a proposal an update just moved, or undefined when
 * nothing to audit happened: only a proposal with an action, and only the
 * moment it starts or the moment it ends. Reads the stored record, never the
 * step input, so a status the service refused or re-mapped cannot be audited.
 */
export const proposalActionAuditEvent = (proposal: Proposal): AuditEvent | undefined => {
  const { actionWorkflowId, status } = proposal;
  if (!actionWorkflowId) {
    return undefined;
  }

  if (status === 'executing') {
    return proposalActionStartAuditEvent({
      proposalId: proposal.id,
      actionWorkflowId,
      decidedBy: proposal.decidedBy?.username,
      decisionMode: proposal.decisionMode,
    });
  }

  if (status === 'succeeded' || status === 'failed') {
    return proposalActionEndAuditEvent({
      proposalId: proposal.id,
      actionWorkflowId,
      status,
      actionExecutionId: proposal.actionExecutionId,
      executionError: proposal.executionError,
    });
  }

  return undefined;
};
