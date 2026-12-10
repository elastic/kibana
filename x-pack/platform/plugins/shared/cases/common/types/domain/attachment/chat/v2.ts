/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { CHAT_ATTACHMENT_TYPE } from '../../../../constants/attachments';
import {
  MAX_ATTACHMENT_ID_LENGTH,
  MAX_OWNER_LENGTH,
  MAX_TITLE_LENGTH,
} from '../../../../constants';

export const MAX_CHAT_AGENT_ID_LENGTH = 256;
export const MAX_CHAT_TEMPLATE_ID_LENGTH = 256;

export const ChatAttachmentMetadataSchema = lazySchema(() =>
  z
    .object({
      title: z.string().max(MAX_TITLE_LENGTH).optional(),
      agentId: z.string().max(MAX_CHAT_AGENT_ID_LENGTH).optional(),
      templateId: z.string().max(MAX_CHAT_TEMPLATE_ID_LENGTH).optional(),
    })
    .strict()
);

export type ChatAttachmentMetadata = z.infer<typeof ChatAttachmentMetadataSchema>;

/**
 * Reference-based payload schema for attaching an Agent Builder chat or investigation
 * to a case by conversation ID (`attachmentId`).
 */
export const ChatAttachmentPayloadSchema = lazySchema(() =>
  z
    .object({
      type: z.literal(CHAT_ATTACHMENT_TYPE),
      owner: z.string().max(MAX_OWNER_LENGTH),
      attachmentId: z.string().min(1).max(MAX_ATTACHMENT_ID_LENGTH),
      metadata: ChatAttachmentMetadataSchema.optional(),
    })
    .strict()
);

export type ChatAttachmentPayload = z.infer<typeof ChatAttachmentPayloadSchema>;
