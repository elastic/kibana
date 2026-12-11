/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolResultType } from '@kbn/agent-builder-common';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import { createParentAttachmentsView } from '@kbn/agent-builder-server/attachments';
import type {
  ToolHandlerContext,
  ToolHandlerStandardReturn,
} from '@kbn/agent-builder-server/tools';
import { createListParentAttachmentsTool } from './list_parent_attachments';

const attachment = (overrides: Partial<VersionedAttachment> = {}): VersionedAttachment => ({
  id: 'a-1',
  type: 'text',
  active: true,
  description: 'Notes',
  current_version: 2,
  versions: [
    {
      version: 1,
      data: 'v1',
      created_at: '2026-01-01T00:00:00.000Z',
      content_hash: 'hash-v1',
      estimated_tokens: 1,
    },
    {
      version: 2,
      data: 'v2',
      created_at: '2026-01-02T00:00:00.000Z',
      content_hash: 'hash-v2',
      estimated_tokens: 1,
    },
  ],
  ...overrides,
});

const getTypeDefinition = jest.fn().mockReturnValue(undefined);
const toolContext = {} as ToolHandlerContext;

describe('list_parent_attachments', () => {
  it('lists the active parent attachments, all read-only', async () => {
    const parentAttachments = createParentAttachmentsView(
      [
        attachment({ readonly: false }),
        attachment({ id: 'a-2', type: 'image', description: undefined }),
        attachment({ id: 'a-3', active: false }),
      ],
      { getTypeDefinition }
    );
    const tool = createListParentAttachmentsTool({ parentAttachments });

    const { results } = (await tool.handler({}, toolContext)) as ToolHandlerStandardReturn;

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      type: ToolResultType.other,
      data: {
        count: 2,
        attachments: [
          {
            attachment_id: 'a-1',
            type: 'text',
            description: 'Notes',
            current_version: 2,
            readonly: true,
          },
          { attachment_id: 'a-2', type: 'image', current_version: 2, readonly: true },
        ],
      },
    });
  });

  it('answers that the parent is not available when there is no view', async () => {
    const tool = createListParentAttachmentsTool({ parentAttachments: undefined });

    const { results } = (await tool.handler({}, toolContext)) as ToolHandlerStandardReturn;

    expect(results[0]).toMatchObject({
      type: ToolResultType.error,
      data: { message: 'Parent conversation not available' },
    });
  });
});
