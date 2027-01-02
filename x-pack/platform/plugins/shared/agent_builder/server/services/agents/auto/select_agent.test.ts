/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { InferenceChatModel } from '@kbn/inference-langchain';
import { agentBuilderDefaultAgentId } from '@kbn/agent-builder-common';
import { selectAgent, type AgentCandidate } from './select_agent';

const candidates: AgentCandidate[] = [
  { id: agentBuilderDefaultAgentId, name: 'Elastic AI Agent', description: 'Default.' },
  { id: 'nightshift.assistant', name: 'Nightshift Assistant', description: 'Reads Slack.' },
];

const createChatModel = (invoke: jest.Mock) => {
  const withStructuredOutput = jest.fn().mockReturnValue({ invoke });
  return {
    chatModel: { withStructuredOutput } as unknown as InferenceChatModel,
    withStructuredOutput,
  };
};

describe('selectAgent', () => {
  const logger = loggerMock.create();

  it('returns the agent the model picks, with its reason', async () => {
    const invoke = jest
      .fn()
      .mockResolvedValue({ agent_id: 'nightshift.assistant', reason: 'It reads Slack.' });
    const { chatModel } = createChatModel(invoke);

    await expect(
      selectAgent({ message: 'What happened in Slack?', candidates, chatModel, logger })
    ).resolves.toEqual({ agentId: 'nightshift.assistant', reason: 'It reads Slack.' });

    const [[messages]] = invoke.mock.calls;
    const userPrompt = messages[1][1] as string;
    expect(userPrompt).toContain('id: nightshift.assistant');
    expect(userPrompt).toContain('description: Reads Slack.');
    expect(userPrompt).toContain('What happened in Slack?');
  });

  it('falls back to the default agent when the model fails', async () => {
    const { chatModel } = createChatModel(jest.fn().mockRejectedValue(new Error('boom')));

    await expect(
      selectAgent({ message: 'hi', candidates, chatModel, logger })
    ).resolves.toMatchObject({ agentId: agentBuilderDefaultAgentId });
  });

  it('falls back to the default agent when the model names an unknown agent', async () => {
    const { chatModel } = createChatModel(
      jest.fn().mockResolvedValue({ agent_id: 'made-up', reason: '' })
    );

    await expect(
      selectAgent({ message: 'hi', candidates, chatModel, logger })
    ).resolves.toMatchObject({ agentId: agentBuilderDefaultAgentId });
  });

  it('skips the model when only one agent is available', async () => {
    const invoke = jest.fn();
    const { chatModel, withStructuredOutput } = createChatModel(invoke);

    await expect(
      selectAgent({ message: 'hi', candidates: [candidates[1]], chatModel, logger })
    ).resolves.toMatchObject({ agentId: 'nightshift.assistant' });
    expect(withStructuredOutput).not.toHaveBeenCalled();
  });
});
