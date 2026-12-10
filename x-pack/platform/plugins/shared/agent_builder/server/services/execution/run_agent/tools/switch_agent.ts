/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { ToolType, internalTools } from '@kbn/agent-builder-common';
import type { InternalBuiltinToolDefinition } from '@kbn/agent-builder-server';
import { createErrorResult, createOtherResult } from '@kbn/agent-builder-server';
import type { AgentRegistry } from '@kbn/agent-builder-server/agents';

/** The data of a successful `switch_agent` result, which the handoff continuation reads back. */
export interface SwitchAgentResultData {
  switched: true;
  from_agent_id: string;
  from_agent_name: string;
  to_agent_id: string;
  to_agent_name: string;
  handoff_note: string;
}

export const isSwitchAgentResultData = (data: unknown): data is SwitchAgentResultData =>
  typeof data === 'object' &&
  data !== null &&
  (data as Partial<SwitchAgentResultData>).switched === true &&
  typeof (data as Partial<SwitchAgentResultData>).to_agent_id === 'string';

const MAX_DESCRIPTION_LENGTH = 500;

/** An agent the conversation can be handed over to, as advertised to the model. */
export interface SwitchableAgent {
  id: string;
  name: string;
  description?: string;
}

const formatRoster = (agents: SwitchableAgent[]): string =>
  agents
    .map(({ id, name, description }) => {
      const summary = (description ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_DESCRIPTION_LENGTH);
      return `- ${name} (agent_id: "${id}")${summary ? `: ${summary}` : ''}`;
    })
    .join('\n');

const switchAgentSchema = lazySchema(() =>
  z.object({
    agent_id: z.string().max(256).describe('Id of the agent to hand the conversation over to'),
    handoff_note: z
      .string()
      .max(4000)
      .describe(
        'What the next agent needs to continue: the user request to serve and anything you already found out. Written for the next agent, not the user.'
      ),
  })
);

/**
 * Hands the conversation over to another agent. The agents it can go to are advertised in the
 * description, so the model can route a request on its own. The switch itself happens once this
 * run ends: the conversation is re-assigned and the new agent runs on it, starting from the
 * handoff note.
 */
export const createSwitchAgentTool = ({
  agentRegistry,
  currentAgentId,
  availableAgents,
}: {
  agentRegistry: AgentRegistry;
  currentAgentId: string;
  /** The other agents in the space, listed in the tool description. */
  availableAgents: SwitchableAgent[];
}): InternalBuiltinToolDefinition<typeof switchAgentSchema> => ({
  id: internalTools.switchAgent,
  description: `Hand this conversation over to another agent. After the switch, that agent owns the conversation: it answers the user from now on, with its own instructions, tools and data access, and sees everything said so far.

## Agents you can hand over to
${formatRoster(availableAgents)}

## When to use
- The user asks to switch to, or talk to, another agent.
- Without being asked: the user's request fits one of the agents above clearly better than it fits you, for example because it needs systems, data or tools that agent has and you do not. Decide from the request and the agent descriptions; do not try the request with your own tools first when you can tell you lack what it needs.

## When not to use
- You can serve the request well yourself.
- No agent above is a clear fit: answer as best you can, or ask the user.

## Usage notes
- Do not ask the user for permission first; the switch is announced to them.
- Call it on its own, never in parallel with other tools.
- After it succeeds, stop working on the request: end your turn with one short sentence telling the user which agent takes over and why. The other agent starts right after your turn ends.`,
  type: ToolType.builtin,
  schema: switchAgentSchema,
  tags: ['system'],
  handler: async ({ agent_id: agentId, handoff_note: handoffNote }) => {
    if (agentId === currentAgentId) {
      return {
        results: [createErrorResult(`This conversation already runs on agent "${agentId}".`)],
      };
    }
    const [target, current] = await Promise.all([
      agentRegistry.get(agentId).catch(() => undefined),
      agentRegistry.get(currentAgentId).catch(() => undefined),
    ]);
    if (!target) {
      return {
        results: [
          createErrorResult(
            `Agent "${agentId}" does not exist or is not available. Pick one of the agents listed in this tool's description.`
          ),
        ],
      };
    }
    const data: SwitchAgentResultData = {
      switched: true,
      from_agent_id: currentAgentId,
      from_agent_name: current?.name ?? currentAgentId,
      to_agent_id: target.id,
      to_agent_name: target.name,
      handoff_note: handoffNote,
    };
    return {
      results: [
        createOtherResult({
          ...data,
          next_step: `The conversation is handed over to ${target.name} once your turn ends. Do not continue the task: reply with one short sentence telling the user ${target.name} takes over.`,
        }),
      ],
    };
  },
});
