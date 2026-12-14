/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ConversationPermissions,
  ConversationWithoutRounds,
  CurrentUser,
} from '@kbn/agent-builder-common';
import { isPublicConversation } from '@kbn/agent-builder-common';

export type ConversationAccess =
  | 'converse'
  | 'owner'
  | 'feedback'
  | 'rename'
  | 'delete'
  | 'updateAccessControl';

interface ConversationOwner {
  userId?: string;
  username: string;
}

export const isConversationOwner = ({
  owner,
  user,
}: {
  owner: ConversationOwner;
  user: CurrentUser;
}): boolean => {
  if (owner.userId !== undefined && user.id !== undefined) {
    return owner.userId === user.id;
  }

  // Only for conversations stored without an owner profile uid: legacy ones, and ones created by
  // callers without a profile. Never used when the conversation has a profile uid.
  if (owner.userId === undefined && user.username !== undefined) {
    return owner.username === user.username;
  }

  return false;
};

export const isConversationMember = ({
  conversation,
  user,
}: {
  conversation: ConversationWithoutRounds;
  user: CurrentUser;
}): boolean => {
  if (user.id === undefined || conversation.access_control?.entries === undefined) {
    return false;
  }

  return conversation.access_control.entries.some(
    (entry) => entry.type === 'user' && entry.id === user.id
  );
};

export const hasConversationConverseAccess = ({
  conversation,
  user,
}: {
  conversation: ConversationWithoutRounds;
  user: CurrentUser;
}): boolean => {
  if (
    isConversationOwner({
      owner: { userId: conversation.user.id, username: conversation.user.username },
      user,
    })
  ) {
    return true;
  }

  return (
    isPublicConversation(conversation.access_control) ||
    isConversationMember({ conversation, user })
  );
};

export const hasConversationOwnerAccess = ({
  conversation,
  user,
}: {
  conversation: ConversationWithoutRounds;
  user: CurrentUser;
}): boolean =>
  isConversationOwner({
    owner: { userId: conversation.user.id, username: conversation.user.username },
    user,
  });

export const hasConversationRenameAccess = ({
  conversation,
  user,
}: {
  conversation: ConversationWithoutRounds;
  user: CurrentUser;
}): boolean =>
  hasConversationOwnerAccess({ conversation, user }) ||
  (user.isAdmin && isPublicConversation(conversation.access_control));

export const hasConversationDeleteAccess = ({
  conversation,
  user,
}: {
  conversation: ConversationWithoutRounds;
  user: CurrentUser;
}): boolean =>
  hasConversationOwnerAccess({ conversation, user }) ||
  (user.isAdmin && isPublicConversation(conversation.access_control));

export const hasConversationUpdateAccessControlAccess = ({
  conversation,
  user,
}: {
  conversation: ConversationWithoutRounds;
  user: CurrentUser;
}): boolean => hasConversationOwnerAccess({ conversation, user });

export const getThreadPermissions = ({
  thread,
  parent,
  user,
}: {
  thread: Pick<ConversationWithoutRounds, 'user'>;
  parent: ConversationWithoutRounds;
  user: CurrentUser;
}): ConversationPermissions => ({
  rename: hasConversationRenameAccess({ conversation: parent, user }),
  delete: false,
  update_access_control: false,
  feedback: isConversationOwner({
    owner: { userId: thread.user.id, username: thread.user.username },
    user,
  }),
});
