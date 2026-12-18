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
import type { WorkerFeatureFlag } from '../workers/types';

export const PROPOSAL_DECISION_MEMORY_FLAG: WorkerFeatureFlag<boolean> = {
  key: 'alertzero.proposalDecisionMemory',
  fallback: false,
};

const DECISION_MEMORY_KIND = 'alertzero_proposal_decision';
const MAX_RECALLED_DECISIONS = 3;
// Keep enough ranked candidates to validate after Context Engine packs its response.
const RECALL_TOKEN_BUDGET = 6000;
const DECISION_SEPARATOR = '\n\n';
const MAX_CHARS_PER_DECISION = Math.floor(
  (MAX_RECALLED_DECISION_CHARS - DECISION_SEPARATOR.length * (MAX_RECALLED_DECISIONS - 1)) /
    MAX_RECALLED_DECISIONS
);
const MAX_ACTION_INPUT_CHARS = 1000;
const MAX_WORKER_COMMENT_CHARS = 1000;

export const isMemoryUnavailableError = (error: unknown): boolean =>
  error instanceof ContextEngineDisabledError || error instanceof MemoryDisabledError;

const excerpt = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;

export const buildProposalDecisionMemory = (proposal: Proposal): RememberSessionMemoryInput => {
  const { id, title, actionInput, decision, dismissReason, rationale, comment, conversationId } =
    proposal;
  const content = [
    `Proposal title: ${JSON.stringify(title)}`,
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

const isManualAlertZeroDecision = (proposal: Proposal): boolean =>
  proposal.origin === 'alertzero' &&
  proposal.decision !== undefined &&
  proposal.decisionMode === 'manual';

type DecisionStatus = 'current' | 'skip' | 'superseded';

export const getWorkerDecisionStatus = (proposal: Proposal, accountId: string): DecisionStatus => {
  if (!isManualAlertZeroDecision(proposal) || proposal.createdBy?.username !== accountId) {
    return 'skip';
  }
  return proposal.supersededBy === undefined ? 'current' : 'superseded';
};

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
    !isManualAlertZeroDecision(proposal) ||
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
    if (!isMemoryUnavailableError(error)) {
      throw error;
    }
  }
};

export const recallProposalDecisionMemories = async (
  client: ReturnType<ContextEnginePluginStart['getRecallClient']>,
  subject: string,
  sessionId: string | undefined,
  getDecisionStatus: (decision: {
    proposalId: string;
    investigationId: string;
  }) => Promise<DecisionStatus>,
  forgetSupersededMemory: (memoryId: string) => Promise<void>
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
    const proposalId = attributes?.proposalId;
    if (attributes?.kind !== DECISION_MEMORY_KIND || !proposalId || decisions.has(proposalId)) {
      continue;
    }

    const status = await getDecisionStatus({ proposalId, investigationId: result.session_id });
    if (status === 'superseded') {
      await forgetSupersededMemory(result.id);
    }
    if (status === 'current') {
      decisions.set(
        proposalId,
        excerpt(`Decision date: ${result.date}\n${result.content}`, MAX_CHARS_PER_DECISION)
      );
      if (decisions.size === MAX_RECALLED_DECISIONS) {
        break;
      }
    }
  }
  return [...decisions.values()].join(DECISION_SEPARATOR);
};
