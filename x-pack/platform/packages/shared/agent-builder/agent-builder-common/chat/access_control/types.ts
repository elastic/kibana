/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SERVICE_ACCOUNT_ID_PREFIX, type UserPrincipalType } from '../../base/users';

export enum ConversationAccessControlMode {
  Private = 'private',
  Public = 'public',
}

export enum ConversationAccessControlRole {
  Member = 'member',
}

export type ConversationAccessControlPrincipalType = UserPrincipalType;

export interface ConversationAccessControlEntry {
  type: ConversationAccessControlPrincipalType;
  /** A user profile uid for `user`, the service account id for `service_account`. */
  id: string;
  role: ConversationAccessControlRole;
  added_at: string;
}

export interface ConversationAccessControl {
  access_mode: ConversationAccessControlMode;
  entries: ConversationAccessControlEntry[];
}

export const getDefaultConversationAccessControl = (): ConversationAccessControl => ({
  access_mode: ConversationAccessControlMode.Private,
  entries: [],
});

export const normalizeConversationAccessControl = (
  accessControl: Partial<ConversationAccessControl> | undefined
): ConversationAccessControl => {
  const defaults = getDefaultConversationAccessControl();

  return {
    access_mode: accessControl?.access_mode ?? defaults.access_mode,
    entries: accessControl?.entries ?? defaults.entries,
  };
};

/** True when this conversation is readable by any user with access to its agent. */
export const isPublicConversation = (
  accessControl: Partial<ConversationAccessControl> | undefined
): boolean =>
  normalizeConversationAccessControl(accessControl).access_mode ===
  ConversationAccessControlMode.Public;

/** True when this conversation is shared with specific users rather than with everyone. */
export const isPrivatelySharedConversation = (
  accessControl: Partial<ConversationAccessControl> | undefined
): boolean => {
  const { access_mode: accessMode, entries } = normalizeConversationAccessControl(accessControl);

  return accessMode === ConversationAccessControlMode.Private && entries.length > 0;
};

/** True when someone other than the owner can read and converse in this conversation. */
export const isSharedConversation = (
  accessControl: Partial<ConversationAccessControl> | undefined
): boolean => isPublicConversation(accessControl) || isPrivatelySharedConversation(accessControl);

/**
 * The access-control principal a stable user id is matched as, keyed off the id alone so a
 * `user` entry can never grant access to a service account.
 */
export const toConversationPrincipal = (
  userId: string
): Pick<ConversationAccessControlEntry, 'type' | 'id'> =>
  userId.startsWith(SERVICE_ACCOUNT_ID_PREFIX)
    ? { type: 'service_account', id: userId.slice(SERVICE_ACCOUNT_ID_PREFIX.length) }
    : { type: 'user', id: userId };

/** An access-control entry without the server-assigned `added_at` timestamp, for write operations. */
export type ConversationAccessControlEntryInput = Omit<ConversationAccessControlEntry, 'added_at'>;

/** Access-control shape for write operations. `entries` is optional and defaults to `[]` server-side. */
export interface ConversationAccessControlInput {
  access_mode: ConversationAccessControlMode;
  entries?: ConversationAccessControlEntryInput[];
}

export const CONVERSATION_ACCESS_CONTROL_MAX_ENTRIES = 100;

export const CONVERSATION_ACCESS_CONTROL_PRINCIPAL_ID_MAX_LENGTH = 1024;

const CONVERSATION_ACCESS_CONTROL_ROLES: readonly string[] = Object.values(
  ConversationAccessControlRole
);

export const isConversationAccessControlRole = (
  value: unknown
): value is ConversationAccessControlRole =>
  typeof value === 'string' && CONVERSATION_ACCESS_CONTROL_ROLES.includes(value);
