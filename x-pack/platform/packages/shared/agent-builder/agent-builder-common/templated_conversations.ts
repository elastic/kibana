/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Files-plugin kind for durable files on a templated conversation. */
export const CONVERSATION_FILES_FILE_KIND = 'conversation-files';

/** By-reference file attachment stored on a templated conversation. */
export const CONVERSATION_FILE_ATTACHMENT_TYPE = 'conversation.file';

/** Hidden attachment that stores the last external ITSM push for a conversation. */
export const CONVERSATION_CONNECTOR_ATTACHMENT_TYPE = 'conversation.connector';

/** Stable id so a conversation has one connector record. */
export const CONVERSATION_CONNECTOR_ATTACHMENT_ID = 'conversation.connector.state';

/** Custom conversation event written after a successful ITSM push. */
export const CONNECTOR_PUSHED_EVENT_TYPE = 'connector_pushed';

export const TEMPLATED_CONVERSATIONS_API_PATH = '/internal/agent_builder/templated_conversations';

export const MAX_CONVERSATION_FILE_BYTES = 25 * 1024 * 1024;

export const MAX_CONVERSATION_FILES = 20;

export const CONVERSATION_FILE_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'text/plain',
  'text/csv',
  'application/json',
] as const;

export type ConversationFileMimeType = (typeof CONVERSATION_FILE_MIME_TYPES)[number];

export const TEMPLATED_CONVERSATION_CONNECTOR_TYPES = ['.jira', '.cases-webhook'] as const;

export type TemplatedConversationConnectorType =
  (typeof TEMPLATED_CONVERSATION_CONNECTOR_TYPES)[number];

export const isConversationFileMimeType = (
  mimeType: string
): mimeType is ConversationFileMimeType =>
  (CONVERSATION_FILE_MIME_TYPES as readonly string[]).includes(mimeType);

export const isTemplatedConversationConnectorType = (
  connectorType: string
): connectorType is TemplatedConversationConnectorType =>
  (TEMPLATED_CONVERSATION_CONNECTOR_TYPES as readonly string[]).includes(connectorType);
