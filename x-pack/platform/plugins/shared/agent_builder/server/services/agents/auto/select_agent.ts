/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import type { BaseMessageLike } from '@langchain/core/messages';
import type { Logger } from '@kbn/logging';
import type { InferenceChatModel } from '@kbn/inference-langchain';
import { ElasticGenAIAttributes, withActiveInferenceSpan } from '@kbn/inference-tracing';
import { agentBuilderDefaultAgentId } from '@kbn/agent-builder-common';

/** An agent the selection can pick. */
export interface AgentCandidate {
  id: string;
  name: string;
  description?: string;
}

export interface AgentSelection {
  agentId: string;
  reason: string;
}

const MAX_DESCRIPTION_LENGTH = 1000;

const SYSTEM_PROMPT = `You route a new conversation to the agent that should handle it.

You get the user's first message and the agents they can use. Pick the one agent that is best
suited to handle the request. The conversation stays with that agent, so also consider which agent
can best handle the likely follow-up questions.

- Prefer ${agentBuilderDefaultAgentId} for general questions, questions about this Elastic
  deployment's own data and configuration, and whenever no other agent clearly fits better.
- Pick another agent when the request clearly needs what that agent has and the default agent
  lacks: systems, data sources, tools or expertise its description lists.
- Judge only by the agents' descriptions. Do not answer the user's message.

Call the 'select_agent' tool with your choice.`;

const formatCandidates = (candidates: AgentCandidate[]): string =>
  candidates
    .map(
      ({ id, name, description }) =>
        `- id: ${id}\n  name: ${name}\n  description: ${(description ?? '(none)').slice(
          0,
          MAX_DESCRIPTION_LENGTH
        )}`
    )
    .join('\n');

/**
 * Picks the agent that handles a conversation from its first message. Falls back to the default
 * agent when it is a candidate, else the first candidate, when the model fails or answers with an
 * id that is not a candidate.
 */
export const selectAgent = async ({
  message,
  candidates,
  chatModel,
  logger,
}: {
  message: string;
  candidates: AgentCandidate[];
  chatModel: InferenceChatModel;
  logger: Logger;
}): Promise<AgentSelection> => {
  if (candidates.length === 0) {
    return { agentId: agentBuilderDefaultAgentId, reason: 'No agent is available.' };
  }
  const fallbackId = candidates.some(({ id }) => id === agentBuilderDefaultAgentId)
    ? agentBuilderDefaultAgentId
    : candidates[0].id;
  if (candidates.length === 1) {
    return { agentId: candidates[0].id, reason: 'It is the only agent available.' };
  }

  const ids = candidates.map(({ id }) => id) as [string, ...string[]];

  try {
    return await withActiveInferenceSpan(
      'select_agent',
      { attributes: { [ElasticGenAIAttributes.InferenceSpanKind]: 'CHAIN' } },
      async () => {
        const structuredModel = chatModel.withStructuredOutput(
          z
            .object({
              agent_id: z.enum(ids).describe('Id of the agent that should handle the conversation'),
              reason: z
                .string()
                .describe('One short sentence, shown to the user, on why this agent fits'),
            })
            .describe('Selects the agent that handles the conversation'),
          { name: 'select_agent' }
        );
        const prompt: BaseMessageLike[] = [
          ['system', SYSTEM_PROMPT],
          [
            'user',
            `Agents:\n${formatCandidates(candidates)}\n\nThe user's first message:\n<message>\n${message}\n</message>`,
          ],
        ];
        const { agent_id: agentId, reason } = await structuredModel.invoke(prompt);
        if (!ids.includes(agentId)) {
          return { agentId: fallbackId, reason: 'The selection named an unknown agent.' };
        }
        return { agentId, reason };
      }
    );
  } catch (error) {
    logger.warn(`Agent selection failed, falling back to "${fallbackId}": ${error.message}`);
    return { agentId: fallbackId, reason: 'The selection failed.' };
  }
};
