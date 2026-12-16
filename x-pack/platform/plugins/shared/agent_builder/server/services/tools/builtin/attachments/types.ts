/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AttachmentFormatContext,
  ParentAttachmentsView,
} from '@kbn/agent-builder-server/attachments';
import type { AttachmentsService } from '@kbn/agent-builder-server/runner';

/**
 * Options for creating attachment tools.
 */
export interface AttachmentToolsOptions {
  /** Attachment type definitions for formatting (optional) */
  attachmentsService?: AttachmentsService;
  /** Context used when formatting attachments */
  formatContext?: AttachmentFormatContext;
  /** In a thread, the parent conversation's attachments: listed and read, never written. */
  parentAttachments?: ParentAttachmentsView;
}
