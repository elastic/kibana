/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ContextEnginePluginStart,
  RememberSessionMemoryInput,
  SessionMemoryClient,
} from '@kbn/context-engine-plugin/server';
import { ContextEngineDisabledError, MemoryDisabledError } from '@kbn/context-engine-plugin/server';
import type { Proposal } from '@kbn/proposals-common';
import type { WorkflowsExecutionEnginePluginStart } from '@kbn/workflows-execution-engine/server';
import { CREATE_PROPOSAL_WORKFLOW_ID } from '@kbn/workflows/managed';
import { MAX_RECALLED_DECISION_CHARS } from '../../common/step_types/proposal_decision_memory';

export const PROPOSAL_DECISION_MEMORY_FLAG = {
  key: 'alertzero.proposalDecisionMemory',
  fallback: false,
} as const;

const DECISION_MEMORY_KIND = 'alertzero_proposal_decision';
const MAX_DECISIONS = 3;
const RECALL_TOKEN_BUDGET = 1500;
const MAX_ACTION_INPUT_CHARS = 1000;
const MAX_WORKER_COMMENT_CHARS = 1000;

const excerpt = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;

export const buildProposalDecisionMemory = (proposal: Proposal): RememberSessionMemoryInput => {
  const { id, title, actionInput, decision, dismissReason, rationale, comment, conversationId } =
    proposal;
  const content = [
    `Proposal subject: ${JSON.stringify(title)}`,
    `Analyst decision: ${decision}`,
    ...(dismissReason ? [`Analyst reason: ${JSON.stringify(dismissReason)}`] : []),
    ...(rationale ? [`Analyst rationale: ${JSON.stringify(rationale)}`] : []),
    ...(actionInput
      ? [
          `Proposed action input: ${JSON.stringify(excerpt(JSON.stringify(actionInput), MAX_ACTION_INPUT_CHARS))}`,
        ]
      : []),
    `Worker's claim (proposal card): ${JSON.stringify(excerpt(comment, MAX_WORKER_COMMENT_CHARS))}`,
  ].join('\n');

  return {
    sessionId: conversationId,
    content,
    attributes: { kind: DECISION_MEMORY_KIND, proposalId: id, investigationId: conversationId },
    occurredAt: proposal.decidedAt,
  };
};

export const isCurrentWorkerDecision = (proposal: Proposal, accountId: string): boolean =>
  proposal.origin === 'alertzero' &&
  proposal.createdBy?.username === accountId &&
  proposal.decision !== undefined &&
  proposal.decisionMode === 'manual' &&
  proposal.supersededBy === undefined;

const forgetProposalDecisionMemories = async (
  client: SessionMemoryClient,
  { id: proposalId, conversationId: sessionId }: Pick<Proposal, 'id' | 'conversationId'>
): Promise<void> => {
  const memories = await client.listMemories({ sessionId });
  const ids = memories
    .filter(
      ({ attributes }) =>
        attributes.kind === DECISION_MEMORY_KIND && attributes.proposalId === proposalId
    )
    .map(({ id }) => id);
  if (ids.length > 0) {
    const results = await client.forget({ ids });
    if (results.some(({ outcome }) => outcome === 'failed')) {
      throw new Error('Context Engine could not forget one or more proposal decision memories');
    }
  }
};

export const forgetReopenedProposalDecision = async ({
  proposal,
  spaceId,
  contextEngine,
  workflowsExecutionEngine,
  isEnabled,
}: {
  proposal: Proposal;
  spaceId: string;
  contextEngine: ContextEnginePluginStart;
  workflowsExecutionEngine: Pick<
    WorkflowsExecutionEnginePluginStart,
    'withManagedExecutionServiceAccount'
  >;
  isEnabled: () => boolean;
}): Promise<void> => {
  const { workflowExecutionId, createdBy } = proposal;
  if (
    !workflowExecutionId ||
    !createdBy?.username ||
    !isCurrentWorkerDecision(proposal, createdBy.username) ||
    !isEnabled()
  ) {
    return;
  }
  try {
    await workflowsExecutionEngine.withManagedExecutionServiceAccount(
      {
        id: workflowExecutionId,
        workflowId: CREATE_PROPOSAL_WORKFLOW_ID,
        spaceId,
        serviceAccountId: createdBy.username,
      },
      (request) =>
        forgetProposalDecisionMemories(contextEngine.getSessionMemoryClient(request), proposal)
    );
  } catch (error) {
    if (!(error instanceof ContextEngineDisabledError || error instanceof MemoryDisabledError)) {
      throw error;
    }
  }
};

export const recallProposalDecisionMemories = async (
  client: ReturnType<ContextEnginePluginStart['getRecallClient']>,
  subject: string,
  sessionId: string | undefined,
  isCurrent: (proposalId: string, investigationId: string, memoryId: string) => Promise<boolean>
): Promise<string> => {
  const { results } = await client.recall({
    query: subject,
    include: ['session_memory'],
    ...(sessionId && { sessionIds: [sessionId] }),
    tokenBudget: RECALL_TOKEN_BUDGET,
  });
  const decisions = new Map<string, string>();
  for (const result of results) {
    if (result.source !== 'session_memory') {
      continue;
    }
    const { attributes } = result;
    if (
      attributes?.kind === DECISION_MEMORY_KIND &&
      attributes.proposalId &&
      !decisions.has(attributes.proposalId) &&
      (await isCurrent(attributes.proposalId, result.session_id, result.id))
    ) {
      decisions.set(attributes.proposalId, result.content);
      if (decisions.size === MAX_DECISIONS) {
        break;
      }
    }
  }
  return excerpt([...decisions.values()].join('\n\n'), MAX_RECALLED_DECISION_CHARS);
};
