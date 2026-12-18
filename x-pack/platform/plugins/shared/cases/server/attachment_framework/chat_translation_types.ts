/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface TranslatedCaseReferenceAttachment {
  type: string;
  attachmentId: string | string[];
  metadata?: Record<string, unknown>;
  data?: Record<string, unknown>;
}

export interface TranslatedCaseValueAttachment {
  type: string;
  data: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export type TranslatedCaseAttachment =
  | TranslatedCaseReferenceAttachment
  | TranslatedCaseValueAttachment;

export interface SkippedChatAttachment {
  id: string;
  type: string;
  reason: string;
}

export interface TranslatedConversationInfo {
  id: string;
  title?: string;
  summary?: string;
  description?: string;
  agentId?: string;
  templateId?: string;
  assignees: string[];
}

export interface TranslateChatAttachmentsResponse {
  conversation: TranslatedConversationInfo;
  attachments: TranslatedCaseAttachment[];
  skipped: SkippedChatAttachment[];
  truncatedAlertsCount: number;
}
