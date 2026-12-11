/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { ToolType } from '@kbn/agent-builder-common';
import { internalTools } from '@kbn/agent-builder-common/tools';
import { isOtherResult } from '@kbn/agent-builder-common/tools/tool_result';
import { createErrorResult, createOtherResult } from '@kbn/agent-builder-server';
import type { InternalBuiltinToolDefinition } from '@kbn/agent-builder-server/tools';
import type { ParentAttachmentToolsOptions } from './parent_attachments';
import { PARENT_NOT_AVAILABLE_MESSAGE } from './parent_attachments';

const schema = lazySchema(() => z.object({}));

/** Creates the tool a thread uses to list its parent conversation's attachments. */
export const createListParentAttachmentsTool = ({
  parentAttachments,
}: Pick<ParentAttachmentToolsOptions, 'parentAttachments'>): InternalBuiltinToolDefinition<
  typeof schema
> => ({
  id: internalTools.listParentAttachments,
  type: ToolType.builtin,
  description: `List the attachments of the parent conversation this thread was started from, with their metadata. They are read-only: read one with ${internalTools.getParentAttachment}.`,
  schema,
  tags: ['attachment'],
  handler: async () => {
    if (!parentAttachments) {
      return { results: [createErrorResult(PARENT_NOT_AVAILABLE_MESSAGE)] };
    }

    const attachments = parentAttachments.getActive().map((attachment) => ({
      attachment_id: attachment.id,
      type: attachment.type,
      description: attachment.description,
      current_version: attachment.current_version,
      readonly: true,
    }));

    return {
      results: [createOtherResult({ count: attachments.length, attachments })],
    };
  },
  summarizeToolReturn: (toolReturn) => {
    if (toolReturn.results.length === 0) return undefined;

    const result = toolReturn.results[0];
    if (!isOtherResult(result)) return undefined;

    const { count } = result.data as { count?: number };

    return [
      {
        ...result,
        data: { summary: `Listed ${count ?? '?'} parent attachments`, count },
      },
    ];
  },
});
