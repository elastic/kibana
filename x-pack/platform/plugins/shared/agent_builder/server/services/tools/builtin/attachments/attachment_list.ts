/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { attachmentTools, ToolType } from '@kbn/agent-builder-common';
import { ToolResultType, isOtherResult } from '@kbn/agent-builder-common/tools/tool_result';
import type { InternalBuiltinToolDefinition } from '@kbn/agent-builder-server';
import { getToolResultId } from '@kbn/agent-builder-server';
import type { AttachmentToolsOptions } from './types';

const attachmentListSchema = z.object({
  include_deleted: z
    .boolean()
    .optional()
    .describe('Whether to include deleted attachments in the list (default: false)'),
});

/**
 * Creates the attachment_list tool.
 * Lists all attachments with their metadata.
 */
export const createAttachmentListTool = ({
  parentAttachments,
}: AttachmentToolsOptions = {}): InternalBuiltinToolDefinition<typeof attachmentListSchema> => ({
  id: attachmentTools.list,
  type: ToolType.builtin,
  description:
    'List all attachments in the conversation with their metadata. Use this to see what data is available.',
  schema: attachmentListSchema,
  tags: ['attachment'],
  excludeFromMcp: true,
  handler: async ({ include_deleted: includeDeleted }, { attachments: attachmentManager }) => {
    const attachments = includeDeleted ? attachmentManager.getAll() : attachmentManager.getActive();

    const ownAttachments = attachments.map((attachment) => {
      return {
        attachment_id: attachment.id,
        type: attachment.type,
        description: attachment.description,
        current_version: attachment.current_version,
        readonly: attachment.readonly ?? true,
      };
    });

    // A thread also lists its parent's attachments, read-only. Its own win on the same id.
    const fromParent = (parentAttachments?.getActive() ?? [])
      .filter(({ id }) => attachmentManager.getAttachmentRecord(id) === undefined)
      .map((attachment) => ({
        attachment_id: attachment.id,
        type: attachment.type,
        description: attachment.description,
        current_version: attachment.current_version,
        readonly: true,
        source: 'parent_conversation',
      }));

    const attachmentList = [...ownAttachments, ...fromParent];

    return {
      results: [
        {
          tool_result_id: getToolResultId(),
          type: ToolResultType.other,
          data: {
            count: attachmentList.length,
            attachments: attachmentList,
          },
        },
      ],
    };
  },
  summarizeToolReturn: (toolReturn) => {
    if (toolReturn.results.length === 0) return undefined;
    const result = toolReturn.results[0];
    if (!isOtherResult(result)) return undefined;
    const data = result.data as Record<string, unknown>;

    return [
      {
        ...result,
        data: {
          summary: `Listed ${data.count ?? '?'} attachments`,
          count: data.count,
        },
      },
    ];
  },
});
