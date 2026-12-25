/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createContext, type MutableRefObject } from 'react';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';

export interface EditorChatOpenOptions {
  initialMessage?: string;
  autoSendInitialMessage?: boolean;
  newConversation?: boolean;
  attachments?: ConversationAttachment[];
}

export interface EditorChat {
  workflowId: string;
  openChat: (options: EditorChatOpenOptions) => void;
}

/**
 * The workflow detail page's slot for its editor's chat entry point. A chat opened
 * through it shares the editor's session and workflow attachment, so the editor shows
 * the agent's proposals and the sidebar does not switch to another session.
 * Pages without an editor provide no slot.
 */
export const EditorChatContext = createContext<MutableRefObject<EditorChat | null> | null>(null);
