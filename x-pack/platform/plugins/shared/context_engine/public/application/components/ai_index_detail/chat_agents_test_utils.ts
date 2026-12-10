/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChatAgents } from '../../hooks/use_chat_agents';

/** Chat agents as `useChatAgents` returns them: available, loaded, nothing chosen. */
export const createChatAgents = (overrides: Partial<ChatAgents> = {}): ChatAgents => ({
  isAvailable: true,
  options: [
    { id: 'elastic-ai-agent', name: 'Elastic AI Agent' },
    { id: 'support', name: 'Support agent' },
  ],
  selectedIds: [],
  setSelectedIds: jest.fn(),
  lockedAgentNames: [],
  hasConnectedAgent: false,
  hasChanges: false,
  isLoading: false,
  isSaving: false,
  error: undefined,
  save: jest.fn().mockResolvedValue(true),
  ...overrides,
});
