/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { ATTACHMENT_KINDS } from '../components/conversations/conversation_input/message_editor/attachment_placeholder';

const ATTACHMENT_LINK_RE = new RegExp(
  `\\[[^\\]]*\\]\\((?:${ATTACHMENT_KINDS.join('|')}):\\/\\/[^)]*\\)`,
  'g'
);

const buildKey = (
  spaceId: string,
  sessionTag: string,
  username: string,
  agentId: string,
  conversationId: string | undefined
) =>
  `agent-builder:draft:${encodeURIComponent(spaceId)}:${encodeURIComponent(
    sessionTag
  )}:${encodeURIComponent(username)}:${encodeURIComponent(agentId)}:${
    conversationId ? encodeURIComponent(conversationId) : 'new'
  }`;

const getFromStorage = (key: string): string | null => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeToStorage = (key: string, content: string): void => {
  try {
    sessionStorage.setItem(key, content);
  } catch {
    // SecurityError or QuotaExceededError — best effort only
  }
};

const removeFromStorage = (key: string): void => {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // SecurityError — best effort only
  }
};

/** Reads and writes a per-conversation input draft to `sessionStorage`. */
export const useInputDraft = ({
  spaceId,
  sessionTag,
  username,
  agentId,
  conversationId,
}: {
  spaceId: string;
  sessionTag: string | undefined;
  username: string | undefined;
  agentId: string | undefined;
  conversationId: string | undefined;
}) => {
  const key =
    username && agentId
      ? buildKey(spaceId, sessionTag ?? 'default', username, agentId, conversationId)
      : null;

  const draft = key ? getFromStorage(key) : null;

  const saveDraft = useCallback(
    (content: string) => {
      if (!key) return;
      const stripped = content.replace(ATTACHMENT_LINK_RE, '');
      if (stripped.trim()) {
        writeToStorage(key, stripped);
      } else {
        removeFromStorage(key);
      }
    },
    [key]
  );

  const clearDraft = useCallback(() => {
    if (key) removeFromStorage(key);
  }, [key]);

  /** Keeps an unsent message for another conversation's composer, unless a draft already waits there. */
  const keepUnsentFor = useCallback(
    (
      target: { agentId: string | undefined; conversationId: string | undefined },
      content: string
    ) => {
      if (!username || !target.agentId) return;
      const targetKey = buildKey(
        spaceId,
        sessionTag ?? 'default',
        username,
        target.agentId,
        target.conversationId
      );
      if (getFromStorage(targetKey)) return;
      // The attachment data is not kept with the draft, so its link would restore a phantom placeholder.
      writeToStorage(targetKey, content.replace(ATTACHMENT_LINK_RE, ''));
    },
    [spaceId, sessionTag, username]
  );

  return { draft, saveDraft, clearDraft, keepUnsentFor };
};
