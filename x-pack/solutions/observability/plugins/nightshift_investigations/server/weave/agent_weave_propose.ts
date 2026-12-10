/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MIN_AGENT_MERGE_SCORE,
  type AgentWeaveCandidate,
  type AgentWeavePropose,
  type AgentWeaveProposal,
} from './agent_weave';

const SYSTEM = `You link ownership records found by different systems (GitHub, PagerDuty, Rootly, Elasticsearch).
For each candidate pair, decide:
- same_as: suggest a person reviews whether they are the same (default when unsure or both are already accepted)
- merge: only when you are very sure they are the same service/team AND neither side is accepted
- skip: leave them separate (omit from the output)

Never invent ids. Only use the ids given. Prefer same_as over merge. Keep reasons short.`;

export interface AgentWeaveChatComplete {
  (args: {
    system: string;
    messages: Array<{ role: string; content: string }>;
    tools: Record<string, unknown>;
    toolChoice: unknown;
  }): Promise<{
    toolCalls?: Array<{ function?: { arguments?: unknown } }>;
  }>;
}

const schema = {
  type: 'object',
  properties: {
    links: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['team', 'service'] },
          a: { type: 'string' },
          b: { type: 'string' },
          action: { type: 'string', enum: ['same_as', 'merge'] },
          score: { type: 'number' },
          reason: { type: 'string' },
        },
        required: ['kind', 'a', 'b', 'action', 'score', 'reason'],
      },
    },
  },
  required: ['links'],
};

const allowedPair = (candidates: readonly AgentWeaveCandidate[], proposal: AgentWeaveProposal) =>
  candidates.some(
    (candidate) =>
      candidate.kind === proposal.kind &&
      ((candidate.a.id === proposal.a && candidate.b.id === proposal.b) ||
        (candidate.a.id === proposal.b && candidate.b.id === proposal.a))
  );

/**
 * Builds an agent weave proposer that calls chatComplete with a structured schema. Unknown or
 * out-of-set proposals are dropped. Merge on two accepted sides is forced down to same_as.
 */
export const createAgentWeavePropose = (
  chatComplete: AgentWeaveChatComplete
): AgentWeavePropose => {
  return async (candidates) => {
    if (candidates.length === 0) {
      return [];
    }
    const response = await chatComplete({
      system: SYSTEM,
      messages: [
        {
          role: 'user',
          content: JSON.stringify(
            candidates.map((candidate) => ({
              kind: candidate.kind,
              a: candidate.a,
              b: candidate.b,
            }))
          ),
        },
      ],
      tools: {
        structuredOutput: {
          description: 'Ownership links to propose after a source scan',
          schema,
        },
      },
      toolChoice: { function: 'structuredOutput' },
    });

    const links = (
      response.toolCalls?.[0]?.function?.arguments as { links?: AgentWeaveProposal[] } | undefined
    )?.links;
    if (!Array.isArray(links)) {
      return [];
    }

    const byId = new Map(
      candidates.flatMap((candidate) => [
        [`${candidate.kind}:${candidate.a.id}`, candidate.a],
        [`${candidate.kind}:${candidate.b.id}`, candidate.b],
      ])
    );

    return links.flatMap((raw) => {
      if (!raw || typeof raw !== 'object') {
        return [];
      }
      const proposal: AgentWeaveProposal = {
        kind: raw.kind === 'team' ? 'team' : 'service',
        a: String(raw.a),
        b: String(raw.b),
        action: raw.action === 'merge' ? 'merge' : 'same_as',
        score: Number(raw.score) || 0,
        reason: String(raw.reason || 'Agent suggested they may be the same').slice(0, 200),
      };
      if (!allowedPair(candidates, proposal) || proposal.a === proposal.b) {
        return [];
      }
      const left = byId.get(`${proposal.kind}:${proposal.a}`);
      const right = byId.get(`${proposal.kind}:${proposal.b}`);
      if (
        proposal.action === 'merge' &&
        left?.status === 'accepted' &&
        right?.status === 'accepted'
      ) {
        proposal.action = 'same_as';
      }
      if (proposal.action === 'merge' && proposal.score < MIN_AGENT_MERGE_SCORE) {
        proposal.action = 'same_as';
      }
      return [proposal];
    });
  };
};
