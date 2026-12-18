/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';
import { MAX_RECALL_TOKEN_BUDGET, MAX_SESSION_MEMORY_FORGET_IDS } from '@kbn/context-engine-common';
import type {
  ContextEnginePluginStart,
  RememberSessionMemoryInput,
} from '@kbn/context-engine-plugin/server';
import { ContextEngineDisabledError, MemoryDisabledError } from '@kbn/context-engine-plugin/server';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import type { Proposal } from '@kbn/proposals-common';
import type { ProposalsPluginStart } from '@kbn/proposals-plugin/server';
import { ProposalNotFoundError } from '@kbn/proposals-plugin/server';
import { ALERTZERO_ACTION_CLOSE_ALERTS_FP_WORKFLOW_ID } from '@kbn/workflows/managed';
import { MAX_RECALLED_DECISION_CHARS } from '../../common/step_types/proposal_decision_memory';
import { formatClosureRecallEntities } from '../alert_triage/decision_recall_subject';

const DECISION_MEMORY_KIND = 'alertzero_proposal_decision';
const MAX_RECALLED_DECISIONS = 3;
const DECISION_SEPARATOR = '\n\n';
const MAX_CHARS_PER_DECISION = Math.floor(
  (MAX_RECALLED_DECISION_CHARS - DECISION_SEPARATOR.length * (MAX_RECALLED_DECISIONS - 1)) /
    MAX_RECALLED_DECISIONS
);
const MAX_ACTION_INPUT_CHARS = 1000;
const MAX_WORKER_COMMENT_CHARS = 1000;

const excerpt = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;

export const getClosureAlertIds = (proposal: Proposal): string[] | undefined => {
  if (proposal.actionWorkflowId !== ALERTZERO_ACTION_CLOSE_ALERTS_FP_WORKFLOW_ID) {
    return undefined;
  }
  const alertIds = proposal.actionInput?.alertIds;
  return Array.isArray(alertIds)
    ? alertIds.filter((id): id is string => typeof id === 'string' && id !== '')
    : [];
};

export const buildProposalDecisionMemory = (
  proposal: Proposal,
  closureAlerts: readonly Record<string, unknown>[] = []
): RememberSessionMemoryInput => {
  const {
    id,
    title,
    actionInput,
    actionWorkflowId,
    decision,
    dismissReason,
    rationale,
    comment,
    conversationId,
  } = proposal;
  const closureAlertIds = getClosureAlertIds(proposal);
  const entities = formatClosureRecallEntities(closureAlerts);
  const content = [
    `Proposal title: ${JSON.stringify(title)}`,
    ...(entities ? [`Closure alert entities:\n${entities}`] : []),
    `Analyst decision: ${decision}`,
    ...(dismissReason ? [`Analyst reason: ${JSON.stringify(dismissReason)}`] : []),
    ...(rationale ? [`Analyst rationale: ${JSON.stringify(rationale)}`] : []),
    ...(closureAlertIds
      ? [`Proposed closure alert count: ${closureAlertIds.length}`]
      : actionInput
        ? [
            `Proposed action input: ${JSON.stringify(excerpt(JSON.stringify(actionInput), MAX_ACTION_INPUT_CHARS))}`,
          ]
        : []),
    `Worker's claim (proposal card): ${JSON.stringify(excerpt(comment, MAX_WORKER_COMMENT_CHARS))}`,
  ].join('\n');

  return {
    sessionId: conversationId,
    content,
    attributes: {
      kind: DECISION_MEMORY_KIND,
      proposalId: id,
      ...(decision && { decision }),
      ...(actionWorkflowId && { actionWorkflowId }),
    },
    occurredAt: proposal.decidedAt,
  };
};

type DecisionStatus = 'current' | 'ineligible' | 'superseded';

export const getWorkerDecisionStatus = (proposal: Proposal, accountId: string): DecisionStatus => {
  if (
    proposal.origin !== 'alertzero' ||
    proposal.createdBy?.username !== accountId ||
    proposal.decision === undefined ||
    proposal.decisionMode !== 'manual'
  ) {
    return 'ineligible';
  }
  return proposal.supersededBy === undefined ? 'current' : 'superseded';
};

export const warnOnMemoryFailure = (logger: Logger, operation: string, error: unknown): void => {
  if (error instanceof ContextEngineDisabledError || error instanceof MemoryDisabledError) {
    return;
  }
  logger.warn(`AlertZero could not ${operation} proposal decision memory`, {
    error: {
      type: error instanceof Error ? error.name : 'UnknownError',
      ...(error instanceof Error && !isResponseError(error) && { message: error.message }),
    },
    ...(isResponseError(error) && { http: { response: { status_code: error.statusCode } } }),
  });
};

interface RecallProposalDecisionsArgs {
  contextEngine: ContextEnginePluginStart;
  proposals: Pick<ReturnType<ProposalsPluginStart['getProposalsService']>, 'get'>;
  request: KibanaRequest;
  spaceId: string;
  accountId: string;
  input: { subject: string; decision?: Proposal['decision']; actionWorkflowId?: string };
  logger: Logger;
}

export const recallProposalDecisionMemories = async ({
  contextEngine,
  proposals,
  request,
  spaceId,
  accountId,
  input: { subject, decision, actionWorkflowId },
  logger,
}: RecallProposalDecisionsArgs): Promise<string> => {
  const { results } = await contextEngine.getRecallClient(request).recall({
    query: subject,
    include: ['session_memory'],
    // Context Engine ranks and packs results before the proposal-specific filters run.
    tokenBudget: MAX_RECALL_TOKEN_BUDGET,
  });
  const checked = new Map<string, Proposal | undefined>();
  const decisions = new Map<string, string>();
  const superseded = new Set<string>();
  for (const result of results) {
    if (result.source !== 'session_memory') {
      continue;
    }
    const { attributes } = result;
    const proposalId = attributes?.proposalId;
    if (attributes?.kind !== DECISION_MEMORY_KIND || !proposalId || decisions.has(proposalId)) {
      continue;
    }

    // Memories saved before these attributes were added are checked against the live proposal.
    if (
      !checked.has(proposalId) &&
      ((decision && attributes.decision && attributes.decision !== decision) ||
        (actionWorkflowId &&
          attributes.actionWorkflowId &&
          attributes.actionWorkflowId !== actionWorkflowId))
    ) {
      continue;
    }
    if (!checked.has(proposalId)) {
      const proposal = await proposals.get(proposalId, spaceId, request).catch((error) => {
        if (!(error instanceof ProposalNotFoundError)) {
          warnOnMemoryFailure(logger, 'verify recalled', error);
        }
        return undefined;
      });
      checked.set(proposalId, proposal);
    }
    const proposal = checked.get(proposalId);
    if (!proposal || proposal.conversationId !== result.session_id) {
      continue;
    }
    const status = getWorkerDecisionStatus(proposal, accountId);
    if (status === 'superseded') {
      superseded.add(result.id);
      continue;
    }
    if (
      status === 'current' &&
      (!decision || proposal.decision === decision) &&
      (!actionWorkflowId || proposal.actionWorkflowId === actionWorkflowId)
    ) {
      decisions.set(
        proposalId,
        excerpt(`Decision date: ${result.date}\n${result.content}`, MAX_CHARS_PER_DECISION)
      );
      if (decisions.size === MAX_RECALLED_DECISIONS) {
        break;
      }
    }
  }

  // Superseded decisions are forgotten when a recall reads them.
  for (const ids of chunk([...superseded], MAX_SESSION_MEMORY_FORGET_IDS)) {
    try {
      const outcomes = await contextEngine.getSessionMemoryClient(request).forget({ ids });
      if (outcomes.some(({ outcome }) => outcome === 'failed')) {
        logger.warn('AlertZero could not forget superseded proposal decision memory');
      }
    } catch (error) {
      warnOnMemoryFailure(logger, 'forget superseded', error);
    }
  }
  return [...decisions.values()].join(DECISION_SEPARATOR);
};
