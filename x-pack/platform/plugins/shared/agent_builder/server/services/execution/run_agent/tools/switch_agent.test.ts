/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentRegistry } from '@kbn/agent-builder-server/agents';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import { createListAgentsTool, createSwitchAgentTool } from './switch_agent';

const agents = [
  { id: 'elastic-ai-agent', name: 'Elastic AI Agent', description: 'Default agent' },
  { id: 'nightshift.assistant', name: 'Nightshift Assistant', description: 'Answers questions' },
];

const createRegistry = (): AgentRegistry =>
  ({
    list: jest.fn().mockResolvedValue(agents),
    get: jest.fn(async (id: string) => {
      const agent = agents.find((candidate) => candidate.id === id);
      if (!agent) {
        throw new Error('not found');
      }
      return agent;
    }),
  }) as unknown as AgentRegistry;

const callHandler = (tool: { handler: unknown }, params: Record<string, unknown>) =>
  (tool.handler as Function)(params, {});

describe('list_agents', () => {
  it('lists every agent but the current one', async () => {
    const tool = createListAgentsTool({
      agentRegistry: createRegistry(),
      currentAgentId: 'elastic-ai-agent',
    });
    const { results } = await callHandler(tool, {});
    expect(results[0].data.agents).toEqual([
      {
        id: 'nightshift.assistant',
        name: 'Nightshift Assistant',
        description: 'Answers questions',
      },
    ]);
  });
});

describe('switch_agent', () => {
  const tool = createSwitchAgentTool({
    agentRegistry: createRegistry(),
    currentAgentId: 'elastic-ai-agent',
  });

  it('accepts a handoff to another agent', async () => {
    const { results } = await callHandler(tool, {
      agent_id: 'nightshift.assistant',
      handoff_note: 'Count logs',
    });
    expect(results[0].data).toMatchObject({
      switched: true,
      from_agent_id: 'elastic-ai-agent',
      from_agent_name: 'Elastic AI Agent',
      to_agent_id: 'nightshift.assistant',
      to_agent_name: 'Nightshift Assistant',
      handoff_note: 'Count logs',
    });
  });

  it('refuses an unknown agent', async () => {
    const { results } = await callHandler(tool, { agent_id: 'nope', handoff_note: 'x' });
    expect(results[0].type).toBe(ToolResultType.error);
  });

  it('refuses the current agent', async () => {
    const { results } = await callHandler(tool, {
      agent_id: 'elastic-ai-agent',
      handoff_note: 'x',
    });
    expect(results[0].type).toBe(ToolResultType.error);
  });
});
