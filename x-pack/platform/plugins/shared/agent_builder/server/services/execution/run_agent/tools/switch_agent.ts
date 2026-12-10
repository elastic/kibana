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

const MAX_DESCRIPTION_LENGTH = 300;

const listAgentsSchema = lazySchema(() => z.object({}));

/** Lists the agents the conversation can be handed over to with `switch_agent`. */
export const createListAgentsTool = ({
  agentRegistry,
  currentAgentId,
}: {
  agentRegistry: AgentRegistry;
  currentAgentId: string;
}): InternalBuiltinToolDefinition<typeof listAgentsSchema> => ({
  id: internalTools.listAgents,
  description: `List the other agents available in this space, which this conversation can be handed over to with '${internalTools.switchAgent}'.

Use it when the user asks which agents exist, asks to talk to another agent, or asks for something another agent is clearly better suited for.`,
  type: ToolType.builtin,
  schema: listAgentsSchema,
  tags: ['system'],
  handler: async () => {
    const agents = await agentRegistry.list();
    return {
      results: [
        createOtherResult({
          current_agent_id: currentAgentId,
          agents: agents
            .filter(({ id }) => id !== currentAgentId)
            .map(({ id, name, description }) => ({
              id,
              name,
              description: (description ?? '').slice(0, MAX_DESCRIPTION_LENGTH),
            })),
        }),
      ],
    };
  },
});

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
 * Hands the conversation over to another agent. The switch itself happens once this run ends:
 * the conversation is re-assigned and the new agent runs on it, starting from the handoff note.
 */
export const createSwitchAgentTool = ({
  agentRegistry,
  currentAgentId,
}: {
  agentRegistry: AgentRegistry;
  currentAgentId: string;
}): InternalBuiltinToolDefinition<typeof switchAgentSchema> => ({
  id: internalTools.switchAgent,
  description: `Hand this conversation over to another agent (see '${internalTools.listAgents}').

After the switch, the other agent owns the conversation: it answers the user from now on, with its own instructions and tools, and sees everything said so far.

## When to use
- The user asks to switch to, or talk to, another agent.
- The user's request is clearly another agent's job and you cannot serve it well yourself.

## Usage notes
- Call it on its own, never in parallel with other tools.
- After it succeeds, stop working on the request: end your turn with one short sentence telling the user which agent takes over. The other agent starts right after your turn ends.`,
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
            `Agent "${agentId}" does not exist or is not available. Call '${internalTools.listAgents}' for the available ones.`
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
