/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatAgentHandoffMessage, parseAgentHandoffMessage } from './handoff';

describe('agent handoff message', () => {
  const handoff = {
    fromAgentId: 'elastic-ai-agent',
    fromAgentName: 'Elastic AI Agent',
    toAgentId: 'nightshift.assistant',
    toAgentName: 'Nightshift Assistant',
    note: 'Count the documents in logs-*.',
  };

  it('round-trips a handoff', () => {
    expect(parseAgentHandoffMessage(formatAgentHandoffMessage(handoff))).toEqual(handoff);
  });

  it('ignores any other message', () => {
    expect(parseAgentHandoffMessage('Background sub-agent execution finished.')).toBeUndefined();
    expect(parseAgentHandoffMessage('[agent_handoff]\nnot json')).toBeUndefined();
  });
});
