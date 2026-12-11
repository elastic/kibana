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
import type { AttachmentsService } from '@kbn/agent-builder-server/runner';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { createGetParentAttachmentTool } from './get_parent_attachment';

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

const formatContext = { request: httpServerMock.createKibanaRequest(), spaceId: 'default' };

const attachmentsServiceWith = (definition: Record<string, unknown>) =>
  ({ getTypeDefinition: () => definition }) as unknown as AttachmentsService;

describe('get_parent_attachment', () => {
  it('reads the current version of a parent attachment', async () => {
    const tool = createGetParentAttachmentTool({
      parentAttachments: createParentAttachmentsView([attachment()], { getTypeDefinition }),
    });

    const { results } = (await tool.handler(
      { attachment_id: 'a-1' },
      toolContext
    )) as ToolHandlerStandardReturn;

    expect(results[0]).toMatchObject({
      type: ToolResultType.other,
      data: { attachment_id: 'a-1', type: 'text', version: 2, data: 'v2' },
    });
  });

  it('reads the version it is asked for', async () => {
    const tool = createGetParentAttachmentTool({
      parentAttachments: createParentAttachmentsView([attachment()], { getTypeDefinition }),
    });

    const { results } = (await tool.handler(
      { attachment_id: 'a-1', version: 1 },
      toolContext
    )) as ToolHandlerStandardReturn;

    expect(results[0]).toMatchObject({ data: { version: 1, data: 'v1' } });
  });

  it("renders a read-only type with the type's format()", async () => {
    const tool = createGetParentAttachmentTool({
      parentAttachments: createParentAttachmentsView([attachment()], { getTypeDefinition }),
      attachmentsService: attachmentsServiceWith({
        id: 'text',
        isReadonly: true,
        format: ({ data }: { data: unknown }) => ({
          getRepresentation: () => ({ type: 'text', value: `formatted:${String(data)}` }),
        }),
      }),
      formatContext,
    });

    const { results } = (await tool.handler(
      { attachment_id: 'a-1' },
      toolContext
    )) as ToolHandlerStandardReturn;

    expect(results[0]).toMatchObject({ data: { data: 'formatted:v2' } });
  });

  it('returns an image marker that points back at this tool', async () => {
    const tool = createGetParentAttachmentTool({
      parentAttachments: createParentAttachmentsView(
        [
          attachment({
            id: 'img-1',
            type: 'image',
            current_version: 1,
            versions: [
              {
                version: 1,
                data: { file_id: 'file-1', name: 'screenshot.png', mime_type: 'image/png' },
                created_at: '2026-01-01T00:00:00.000Z',
                content_hash: 'hash',
                estimated_tokens: 1,
              },
            ],
          }),
        ],
        { getTypeDefinition }
      ),
      attachmentsService: attachmentsServiceWith({
        id: 'image',
        isReadonly: true,
        format: () => ({
          getRepresentation: () => ({
            type: 'image',
            mimeType: 'image/png',
            getBase64: async () => 'AAA',
          }),
        }),
      }),
      formatContext,
    });

    const { results } = (await tool.handler(
      { attachment_id: 'img-1' },
      toolContext
    )) as ToolHandlerStandardReturn;

    expect(results[0]).toMatchObject({
      type: ToolResultType.image,
      data: { attachment_id: 'img-1', mime_type: 'image/png', name: 'screenshot.png' },
    });
    expect(JSON.stringify(results[0].data)).toContain('Call get_parent_attachment again');
    expect(JSON.stringify(results[0].data)).not.toContain('AAA');
  });

  it('answers not found for an id the parent does not have', async () => {
    const tool = createGetParentAttachmentTool({
      parentAttachments: createParentAttachmentsView([attachment()], { getTypeDefinition }),
    });

    const { results } = (await tool.handler(
      { attachment_id: 'missing' },
      toolContext
    )) as ToolHandlerStandardReturn;

    expect(results[0]).toMatchObject({
      type: ToolResultType.error,
      data: { message: "Attachment with ID 'missing' not found" },
    });
  });

  it('answers that the parent is not available when there is no view', async () => {
    const tool = createGetParentAttachmentTool({ parentAttachments: undefined });

    const { results } = (await tool.handler(
      { attachment_id: 'a-1' },
      toolContext
    )) as ToolHandlerStandardReturn;

    expect(results[0]).toMatchObject({
      type: ToolResultType.error,
      data: { message: 'Parent conversation not available' },
    });
  });
});
