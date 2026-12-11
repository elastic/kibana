/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolType } from '@kbn/agent-builder-common';
import { internalTools } from '@kbn/agent-builder-common/tools';
import { createErrorResult } from '@kbn/agent-builder-server';
import type { InternalBuiltinToolDefinition } from '@kbn/agent-builder-server/tools';
import {
  attachmentReadSchema,
  readAttachment,
  createAttachmentReadSummarizer,
} from '../../../tools/builtin/attachments/attachment_read';
import type { ParentAttachmentToolsOptions } from './parent_attachments';
import { PARENT_NOT_AVAILABLE_MESSAGE } from './parent_attachments';

/** Creates the tool a thread uses to read one of its parent conversation's attachments. */
export const createGetParentAttachmentTool = ({
  parentAttachments,
  attachmentsService,
  formatContext,
}: ParentAttachmentToolsOptions): InternalBuiltinToolDefinition<typeof attachmentReadSchema> => ({
  id: internalTools.getParentAttachment,
  type: ToolType.builtin,
  description: `Read the content of an attachment of the parent conversation this thread was started from, by ID. It is read-only. Find the IDs with ${internalTools.listParentAttachments}.`,
  schema: attachmentReadSchema,
  tags: ['attachment'],
  handler: async ({ attachment_id: attachmentId, version }) => {
    if (!parentAttachments) {
      return { results: [createErrorResult(PARENT_NOT_AVAILABLE_MESSAGE)] };
    }

    return readAttachment({
      source: parentAttachments,
      attachmentId,
      version,
      attachmentsService,
      formatContext,
      readToolName: internalTools.getParentAttachment,
    });
  },
  summarizeToolReturn: createAttachmentReadSummarizer(internalTools.getParentAttachment),
});
