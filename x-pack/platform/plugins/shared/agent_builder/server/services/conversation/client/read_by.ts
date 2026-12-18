/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CurrentUser } from '@kbn/agent-builder-common';
import { isConversationOwner } from '../access_control/authorization';
import type { ConversationProperties } from './storage';
import type { ConversationReadByEntry, ReadByUpdate } from './types';

/**
 * Projects the per-user `read_by` list into the boolean the public API returns.
 * Documents written before this field existed fall back to the legacy `read`
 * boolean, which was only ever meaningful for the conversation owner.
 */
export const isReadBy = ({
  source,
  user,
}: {
  source: ConversationProperties;
  user: CurrentUser;
}): boolean => {
  if (source.read_by !== undefined) {
    return source.read_by.some((entry) => entry.userId === user.id);
  }

  return (
    source.read === true &&
    isConversationOwner({
      owner: { userId: source.user_id, username: source.user_name },
      user,
    })
  );
};

/**
 * Migrates a legacy `read: true` (owner-only) into a `read_by` entry, so the first
 * write to an old document carries the prior state forward instead of silently
 * resetting it to unread.
 */
export const migrateReadBy = (source: ConversationProperties): ConversationReadByEntry[] => {
  if (source.read_by !== undefined) {
    return source.read_by;
  }

  if (source.read === true && source.user_id) {
    return [{ userId: source.user_id }];
  }

  return [];
};

export const isReadByUser = (
  readBy: ConversationReadByEntry[] | undefined,
  { id }: { id?: string }
): boolean => id !== undefined && (readBy ?? []).some(({ userId }) => userId === id);

/** The read entries after a write that marks the conversation unread. */
export const applyReadByUpdate = (
  readBy: ConversationReadByEntry[] | undefined,
  update: ReadByUpdate = 'reset'
): ConversationReadByEntry[] => {
  if (update === 'reset' || readBy === undefined) {
    return [];
  }

  return readBy.filter(({ userId }) => userId === update.keepForUserId);
};

/**
 * Adds or removes `userId` from `readBy`, leaving every other entry untouched. A caller with no
 * stable id (e.g. an API key with no profile) is a silent no-op.
 */
export const updateReadBy = ({
  userId,
  readBy = [],
  read,
}: {
  userId?: string;
  readBy?: ConversationReadByEntry[];
  read: boolean;
}): { read_by: ConversationReadByEntry[] } => {
  if (userId === undefined) {
    return { read_by: readBy };
  }

  if (read) {
    const containsUserId = readBy.some((entry) => entry.userId === userId);

    return { read_by: containsUserId ? readBy : [...readBy, { userId }] };
  }

  return { read_by: readBy.filter((entry) => entry.userId !== userId) };
};
