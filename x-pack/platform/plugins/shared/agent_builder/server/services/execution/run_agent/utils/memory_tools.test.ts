/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ConversationAccessControlMode,
  ConversationAccessControlRole,
  type ConversationAccessControl,
} from '@kbn/agent-builder-common';
import { areMemoryToolsEnabled, type AreMemoryToolsEnabledParams } from './memory_tools';

const privateConversation: ConversationAccessControl = {
  access_mode: ConversationAccessControlMode.Private,
  entries: [],
};

const enabled = (overrides: Partial<AreMemoryToolsEnabledParams> = {}): boolean =>
  areMemoryToolsEnabled({
    experimentalFeatures: { memoryTools: true },
    contextEngine: { isAvailable: () => true },
    agentConfiguration: { ai_indices: ['runbooks'] },
    conversationAccessControl: privateConversation,
    ...overrides,
  });

describe('areMemoryToolsEnabled', () => {
  it('is on for a private conversation of an agent with an AI index, with the feature on', () => {
    expect(enabled()).toBe(true);
  });

  it('is on when the run has no conversation', () => {
    expect(enabled({ conversationAccessControl: undefined })).toBe(true);
  });

  it('is off when the memory tools feature is off', () => {
    expect(enabled({ experimentalFeatures: { memoryTools: false } })).toBe(false);
  });

  it('is off when Context Engine is not available', () => {
    expect(enabled({ contextEngine: { isAvailable: () => false } })).toBe(false);
  });

  it.each([
    ['has no AI index list', {}],
    ['has an empty AI index list', { ai_indices: [] }],
  ])('is off when the agent %s', (_case, agentConfiguration) => {
    expect(enabled({ agentConfiguration })).toBe(false);
  });

  it('is off when the conversation is public', () => {
    expect(
      enabled({
        conversationAccessControl: {
          access_mode: ConversationAccessControlMode.Public,
          entries: [],
        },
      })
    ).toBe(false);
  });

  it('is off when the conversation is shared with specific users', () => {
    expect(
      enabled({
        conversationAccessControl: {
          access_mode: ConversationAccessControlMode.Private,
          entries: [
            {
              type: 'user',
              id: 'alice-profile-id',
              role: ConversationAccessControlRole.Member,
              added_at: '2026-06-29T00:00:00.000Z',
            },
          ],
        },
      })
    ).toBe(false);
  });
});
