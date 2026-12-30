/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ConversationDisplayStatus, ConversationRoundStatus } from '@kbn/agent-builder-common';
import { deriveDisplayStatus, deriveRolledUpDisplayStatus } from './derive_display_status';

describe('deriveDisplayStatus', () => {
  it('marks a streaming chat as in progress', () => {
    expect(deriveDisplayStatus({ read: true }, true, false)).toBe(
      ConversationDisplayStatus.inProgress
    );
  });

  it('marks a chat waiting for input', () => {
    expect(
      deriveDisplayStatus({ status: ConversationRoundStatus.awaitingPrompt }, false, false)
    ).toBe(ConversationDisplayStatus.awaitingPrompt);
  });

  it('marks an unread chat that is not open', () => {
    expect(deriveDisplayStatus({ read: false }, false, false)).toBe(
      ConversationDisplayStatus.unread
    );
  });

  it('marks a read chat that is not open as read', () => {
    expect(deriveDisplayStatus({ read: true }, false, false)).toBe(ConversationDisplayStatus.read);
  });

  it('returns no status for the open chat', () => {
    expect(deriveDisplayStatus({ read: true }, false, true)).toBeUndefined();
  });
});

describe('deriveRolledUpDisplayStatus', () => {
  it('promotes an in-progress thread over any lower parent status', () => {
    expect(
      deriveRolledUpDisplayStatus(ConversationDisplayStatus.awaitingPrompt, [
        ConversationDisplayStatus.read,
        ConversationDisplayStatus.inProgress,
      ])
    ).toBe(ConversationDisplayStatus.inProgress);
  });

  it('promotes awaitingPrompt over error, unread, and read', () => {
    expect(
      deriveRolledUpDisplayStatus(ConversationDisplayStatus.unread, [
        ConversationDisplayStatus.error,
        ConversationDisplayStatus.awaitingPrompt,
      ])
    ).toBe(ConversationDisplayStatus.awaitingPrompt);
  });

  it('promotes error over unread and read', () => {
    expect(
      deriveRolledUpDisplayStatus(ConversationDisplayStatus.unread, [
        ConversationDisplayStatus.error,
      ])
    ).toBe(ConversationDisplayStatus.error);
  });

  it('promotes unread thread status onto a read or active parent', () => {
    expect(
      deriveRolledUpDisplayStatus(ConversationDisplayStatus.read, [
        ConversationDisplayStatus.unread,
      ])
    ).toBe(ConversationDisplayStatus.unread);
    expect(deriveRolledUpDisplayStatus(undefined, [ConversationDisplayStatus.unread])).toBe(
      ConversationDisplayStatus.unread
    );
  });

  it('keeps parent status when no thread has an actionable status', () => {
    expect(
      deriveRolledUpDisplayStatus(ConversationDisplayStatus.read, [
        ConversationDisplayStatus.read,
        undefined,
      ])
    ).toBe(ConversationDisplayStatus.read);
    expect(
      deriveRolledUpDisplayStatus(undefined, [ConversationDisplayStatus.read])
    ).toBeUndefined();
  });
});
