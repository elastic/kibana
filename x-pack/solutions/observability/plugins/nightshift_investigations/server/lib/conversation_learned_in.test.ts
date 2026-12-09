/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NIGHTSHIFT_ASSISTANT_AGENT_ID, NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../common';
import { agentFromRunContext, conversationLearnedIn } from './conversation_learned_in';

const now = new Date('2026-12-09T10:00:00Z');

describe('conversationLearnedIn', () => {
  it('is an investigation for the investigation agent, with the conversation title as label', () => {
    expect(
      conversationLearnedIn({
        agentId: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
        conversationId: 'c1',
        title: 'Checkout is slow',
        now,
      })
    ).toEqual({
      kind: 'investigation',
      id: 'c1',
      label: 'Checkout is slow',
      at: '2026-12-09T10:00:00.000Z',
    });
  });

  it('is a chat for any other agent or none, labelled Chat when there is no title', () => {
    expect(
      conversationLearnedIn({ agentId: NIGHTSHIFT_ASSISTANT_AGENT_ID, conversationId: 'c2', now })
    ).toMatchObject({ kind: 'chat', id: 'c2', label: 'Chat' });
    expect(conversationLearnedIn({ agentId: undefined, conversationId: 'c3', now }).kind).toBe(
      'chat'
    );
  });
});

describe('agentFromRunContext', () => {
  it('finds the innermost agent run, past the tool calls', () => {
    expect(
      agentFromRunContext([
        { type: 'agent', agentId: 'outer', conversationId: 'c0' },
        { type: 'agent', agentId: NIGHTSHIFT_INVESTIGATION_AGENT_ID, conversationId: 'c1' },
        { type: 'tool' },
      ])
    ).toMatchObject({ agentId: NIGHTSHIFT_INVESTIGATION_AGENT_ID, conversationId: 'c1' });
    expect(agentFromRunContext(undefined)).toBeUndefined();
  });
});
