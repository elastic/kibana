/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type ConversationRound,
  ConversationRoundStatus,
  DEFAULT_CONVERSATION_TITLE,
} from '@kbn/agent-builder-common';
import type { ConversationWithPermissions } from '../../common/http_api/conversations';
import type { ConversationService, ConversationClient } from '../services/conversation';

export type ConversationServiceMock = jest.Mocked<ConversationService> & {
  getScopedClient(args: any): Promise<ConversationClientMock>;
};
export type ConversationClientMock = jest.Mocked<ConversationClient>;

export const createEmptyConversation = (
  parts: Partial<ConversationWithPermissions> = {}
): ConversationWithPermissions => {
  return {
    id: 'id',
    title: DEFAULT_CONVERSATION_TITLE,
    agent_id: 'agent_id',
    rounds: [],
    updated_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    user: {
      id: 'unknown',
      username: 'unknown',
    },
    permissions: { rename: true, delete: true, update_access_control: true, feedback: true },
    ...parts,
  };
};

export const createRound = (parts: Partial<ConversationRound>): ConversationRound => {
  return {
    id: 'id',
    status: ConversationRoundStatus.inProgress,
    input: { message: 'user message' },
    response: { message: 'assistant response' },
    steps: [],
    started_at: new Date().toISOString(),
    time_to_first_token: 0,
    time_to_last_token: 0,
    model_usage: {
      connector_id: 'unknown',
      input_tokens: 0,
      output_tokens: 0,
      llm_calls: 0,
    },
    ...parts,
  };
};

export const createConversationClientMock = (): ConversationClientMock => {
  return {
    get: jest.fn(),
    getWithVersion: jest.fn(),
    peekVersion: jest.fn(),
    appendSteer: jest.fn(),
    exists: jest.fn(),
    getByOrigin: jest.fn(),
    create: jest.fn(),
    createThread: jest.fn(),
    listThreads: jest.fn(),
    getParentConversation: jest.fn(),
    update: jest.fn(),
    appendEvents: jest.fn(),
    addCustomEvents: jest.fn(),
    replaceRoundEvents: jest.fn(),
    updateRoundFeedback: jest.fn(),
    markRead: jest.fn(),
    getUser: jest.fn().mockReturnValue({ id: 'user-1', username: 'alice' }),
    getAuthor: jest.fn().mockReturnValue(undefined),
    setPinned: jest.fn(),
    list: jest.fn(),
    bulkGet: jest.fn(),
    search: jest.fn(),
    delete: jest.fn(),
    updateAccessControl: jest.fn(),
    addAccessControlEntries: jest.fn(),
    removeAccessControlEntries: jest.fn(),
    applyTemplate: jest.fn(),
    patchMetadata: jest.fn(),
  };
};

export const createConversationServiceMock = (): ConversationServiceMock => {
  return {
    getScopedClient: jest.fn().mockImplementation(async () => createConversationClientMock()),
    getScopedClientAsUser: jest.fn().mockImplementation(async () => createConversationClientMock()),
  };
};
