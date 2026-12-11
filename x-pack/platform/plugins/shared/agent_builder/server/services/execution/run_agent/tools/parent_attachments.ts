/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ParentAttachmentsView } from '@kbn/agent-builder-server/attachments';
import type { AttachmentToolsOptions } from '../../../tools/builtin/attachments/types';

export interface ParentAttachmentToolsOptions extends AttachmentToolsOptions {
  /** Absent when the thread's parent is gone or no longer accessible. */
  parentAttachments?: ParentAttachmentsView;
}

export const PARENT_NOT_AVAILABLE_MESSAGE = 'Parent conversation not available';
