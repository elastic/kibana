/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseConversationPath, toConversationPath } from './conversation_path';

describe('conversation path', () => {
  it('reads the agent and conversation from Agent Builder paths', () => {
    expect(parseConversationPath('/agents/a1/conversations/c1')).toEqual({
      agentId: 'a1',
      conversationId: 'c1',
    });
    expect(parseConversationPath('/agents/a1/conversations/new')).toEqual({ agentId: 'a1' });
    expect(parseConversationPath('/agents/a1/skills')).toEqual({ agentId: 'a1' });
    expect(parseConversationPath('')).toEqual({});
  });

  it('round-trips conversation paths and defaults the agent', () => {
    expect(
      parseConversationPath(toConversationPath({ agentId: 'a1', conversationId: 'c1' }))
    ).toEqual({ agentId: 'a1', conversationId: 'c1' });
    expect(toConversationPath({})).toBe('/agents/elastic-ai-agent');
  });
});
