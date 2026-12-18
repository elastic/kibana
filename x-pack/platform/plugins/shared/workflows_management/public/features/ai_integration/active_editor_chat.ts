/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';

export interface EditorChatOpenOptions {
  initialMessage?: string;
  autoSendInitialMessage?: boolean;
  newConversation?: boolean;
  attachments?: ConversationAttachment[];
}

interface ActiveEditorChat {
  workflowId: string;
  openChat: (options: EditorChatOpenOptions) => void;
}

// The mounted editor's chat entry point. A chat opened through it shares the
// editor's session and workflow attachment, so the editor shows the agent's
// proposals and does not switch the sidebar to another session.
let active: ActiveEditorChat | null = null;

export const setActiveEditorChat = (chat: ActiveEditorChat | null): void => {
  active = chat;
};

/** Clears the registration only if it still belongs to `openChat`. */
export const clearActiveEditorChat = (openChat: ActiveEditorChat['openChat']): void => {
  if (active?.openChat === openChat) active = null;
};

/** The chat opener of the editor showing `workflowId`, if one is mounted. */
export const getActiveEditorChat = (
  workflowId: string | undefined
): ActiveEditorChat['openChat'] | undefined =>
  workflowId && active?.workflowId === workflowId ? active.openChat : undefined;
