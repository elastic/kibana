/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolResultType, attachmentTools } from '@kbn/agent-builder-common';
import { VISUALIZATION_ATTACHMENT_TYPE } from '@kbn/agent-builder-visualizations-common';
import type { Attachment, VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';
import { createAttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import type { AttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import type {
  ToolHandlerContext,
  ToolHandlerStandardReturn,
} from '@kbn/agent-builder-server/tools';
import { httpServerMock } from '@kbn/core-http-server-internal/mocks';
import { createResolveContextMock } from '../../../../test_utils';
import { createAttachmentTools } from '.';

describe('attachment tools', () => {
  let attachmentManager: AttachmentStateManager;

  const getTypeDefinition = (type: string) =>
    ({
      id: type,
      validate: (input: unknown) => ({ valid: true, data: input }),
      format: () => ({ getRepresentation: () => ({ type: 'text', value: '' }) }),
      isReadonly: false,
    }) as any;

  beforeEach(() => {
    attachmentManager = createAttachmentStateManager([], { getTypeDefinition });
  });

  const attachmentsService = {
    getTypeDefinition: () => ({
      id: 'text',
      validate: (input: unknown) => ({ valid: true, data: input }),
      format: (attachment: { data: unknown }) => ({
        getRepresentation: () => ({
          type: 'text',
          value: `formatted:${String(attachment.data)}`,
        }),
      }),
      isReadonly: false,
    }),
  } as any;

  const formatContext = { request: httpServerMock.createKibanaRequest(), spaceId: 'default' };

  const toolContext = (manager: AttachmentStateManager = attachmentManager) =>
    ({ attachments: manager.forToolCall('call-1') }) as unknown as ToolHandlerContext;

  const getTools = () =>
    createAttachmentTools({
      attachmentsService,
      formatContext,
    });
  const getTool = (id: string) => getTools().find((t) => t.id === id)!;

  describe('attachment_add', () => {
    it('creates a new attachment', async () => {
      const tool = getTool(attachmentTools.add);
      const result = (await tool.handler(
        { type: 'text', data: 'hello world', description: 'Test' },
        toolContext()
      )) as ToolHandlerStandardReturn;

      expect(result.results).toHaveLength(1);
      expect(result.results[0].type).toBe(ToolResultType.other);
      expect((result.results[0] as any).data.type).toBe('text');
      expect((result.results[0] as any).data.attachment_id).toBeDefined();
    });

    it('returns error for read-only attachment types', async () => {
      const readonlyAttachmentsService = {
        getTypeDefinition: () => ({
          id: 'text',
          validate: (input: unknown) => ({ valid: true, data: input }),
          format: () => ({ getRepresentation: () => ({ type: 'text', value: '' }) }),
          isReadonly: true,
        }),
      } as any;

      const tool = createAttachmentTools({
        attachmentsService: readonlyAttachmentsService,
        formatContext,
      }).find((t) => t.id === attachmentTools.add)!;

      const result = (await tool.handler(
        { type: 'text', data: 'hello world', description: 'Test' },
        toolContext()
      )) as ToolHandlerStandardReturn;

      expect(result.results[0].type).toBe(ToolResultType.error);
      expect((result.results[0] as any).data.message).toContain('read-only');
    });

    it('creates an attachment with a custom ID', async () => {
      const tool = getTool(attachmentTools.add);
      const result = (await tool.handler(
        {
          id: 'custom-id',
          type: 'text',
          data: 'hello world',
          description: 'Test',
        },
        toolContext()
      )) as ToolHandlerStandardReturn;

      expect(result.results).toHaveLength(1);
      expect(result.results[0].type).toBe(ToolResultType.other);
      expect((result.results[0] as any).data.attachment_id).toBe('custom-id');
      expect((result.results[0] as any).data.type).toBe('text');
    });

    it('rejects unknown type at schema level when registered types are provided', () => {
      const typedAttachmentsService = {
        getTypeDefinition: () => ({ isReadonly: false }),
        getRegisteredTypeIds: () => ['text', 'esql'],
      } as any;

      const tool = createAttachmentTools({
        attachmentsService: typedAttachmentsService,
        formatContext,
      }).find((t) => t.id === attachmentTools.add)!;

      expect(tool.schema.safeParse({ type: 'text', data: {} }).success).toBe(true);
      expect(tool.schema.safeParse({ type: 'json', data: {} }).success).toBe(false);
    });

    it('tells the agent to name a text attachment, so it is downloaded under that name', () => {
      const tool = createAttachmentTools({
        attachmentsService,
        formatContext,
      }).find((t) => t.id === attachmentTools.add)!;

      expect(tool.schema.shape.data.description).toContain('"name"');
    });

    it('excludes readonly types from the schema enum', () => {
      const typedAttachmentsService = {
        getTypeDefinition: (type: string) => ({ isReadonly: type === 'screen_context' }),
        getRegisteredTypeIds: () => ['text', 'esql', 'screen_context'],
      } as any;

      const tool = createAttachmentTools({
        attachmentsService: typedAttachmentsService,
        formatContext,
      }).find((t) => t.id === attachmentTools.add)!;

      expect(tool.schema.safeParse({ type: 'text', data: {} }).success).toBe(true);
      expect(tool.schema.safeParse({ type: 'screen_context', data: {} }).success).toBe(false);
    });

    it('returns error for unknown attachment type with list of valid types', async () => {
      const typedAttachmentsService = {
        getTypeDefinition: (type: string) =>
          type === 'text'
            ? {
                id: 'text',
                validate: (input: unknown) => ({ valid: true, data: input }),
                format: () => ({ getRepresentation: () => ({ type: 'text', value: '' }) }),
                isReadonly: false,
              }
            : undefined,
        getRegisteredTypeIds: () => ['text', 'esql', 'screen_context'],
      } as any;

      const tool = createAttachmentTools({
        attachmentsService: typedAttachmentsService,
        formatContext,
      }).find((t) => t.id === attachmentTools.add)!;

      const result = (await tool.handler(
        { type: 'image', data: 'binary data', description: 'A photo' },
        toolContext()
      )) as ToolHandlerStandardReturn;

      expect(result.results[0].type).toBe(ToolResultType.error);
      expect((result.results[0] as any).data.message).toContain("Unknown attachment type 'image'");
      expect((result.results[0] as any).data.message).toContain('text');
      expect((result.results[0] as any).data.message).toContain('esql');
      expect((result.results[0] as any).data.message).toContain('screen_context');
    });

    it('returns error for duplicate ID', async () => {
      // First, create an attachment with a specific ID
      await attachmentManager.add({
        id: 'duplicate-id',
        type: 'text',
        data: 'first',
        description: 'First',
      });

      // Try to create another attachment with the same ID
      const tool = getTool(attachmentTools.add);
      const result = (await tool.handler(
        {
          id: 'duplicate-id',
          type: 'text',
          data: 'second',
          description: 'Second',
        },
        toolContext()
      )) as ToolHandlerStandardReturn;

      expect(result.results).toHaveLength(1);
      expect(result.results[0].type).toBe(ToolResultType.error);
      expect((result.results[0] as any).data.message).toContain('already exists');
    });
  });

  describe('attachment_read', () => {
    it('reads an existing attachment', async () => {
      const attachment = await attachmentManager.add({
        type: 'text',
        data: 'hello',
        description: 'Test',
      });
      const tool = getTool(attachmentTools.read);
      const result = (await tool.handler(
        { attachment_id: attachment.id },
        toolContext()
      )) as ToolHandlerStandardReturn;

      expect(result.results).toHaveLength(1);
      expect((result.results[0] as any).data.type).toBe('text');
      expect((result.results[0] as any).data.data).toBe('hello');
    });

    it('reads a visualization attachment that was resolved from origin at add time', async () => {
      const resolvedData = {
        query: 'My Lens',
        visualization: { layers: [] },
        chart_type: 'bar',
        esql: 'FROM index',
      };
      const customAttachmentsService = {
        getTypeDefinition: () =>
          ({
            id: VISUALIZATION_ATTACHMENT_TYPE,
            validate: (input: unknown) => ({ valid: true, data: input }),
            format: (formattedAttachment: Attachment) => ({
              getRepresentation: () => ({
                type: 'text',
                value: JSON.stringify(formattedAttachment.data),
              }),
            }),
            resolve: async () => resolvedData,
            isReadonly: false,
          }) as unknown as AttachmentTypeDefinition,
      } as any;
      const resolveAttachmentManager = createAttachmentStateManager([], {
        getTypeDefinition: customAttachmentsService.getTypeDefinition,
      });

      // Add the attachment with origin — content is resolved during add()
      const resolveContext = createResolveContextMock();
      const attachment = await resolveAttachmentManager.add(
        {
          type: VISUALIZATION_ATTACHMENT_TYPE,
          origin: 'so-123',
          description: 'Lens ref',
        },
        undefined,
        resolveContext
      );

      // Verify origin is stored on the attachment
      expect(attachment.origin).toEqual('so-123');

      // Read should return the resolved data directly — no raw_data, no re-resolve
      const tool = createAttachmentTools({
        attachmentsService: customAttachmentsService,
        formatContext,
      }).find((t) => t.id === attachmentTools.read)!;

      const result = (await tool.handler(
        { attachment_id: attachment.id },
        toolContext(resolveAttachmentManager)
      )) as ToolHandlerStandardReturn;

      expect((result.results[0] as any).data.type).toBe(VISUALIZATION_ATTACHMENT_TYPE);
      // Data is the resolved content stored directly
      expect((result.results[0] as any).data.data).toEqual(resolvedData);
      // No raw_data field in the response
      expect((result.results[0] as any).data.raw_data).toBeUndefined();
    });

    it('reads a specific version', async () => {
      const attachment = await attachmentManager.add({
        type: 'text',
        data: 'v1',
        description: 'Test',
      });
      await attachmentManager.update(attachment.id, { data: 'v2' });

      const tool = getTool(attachmentTools.read);
      const result = (await tool.handler(
        { attachment_id: attachment.id, version: 1 },
        toolContext()
      )) as ToolHandlerStandardReturn;

      expect((result.results[0] as any).data.type).toBe('text');
      expect((result.results[0] as any).data.data).toBe('v1');
    });

    it('returns error for non-existent attachment', async () => {
      const tool = getTool(attachmentTools.read);
      const result = (await tool.handler(
        { attachment_id: 'non-existent' },
        toolContext()
      )) as ToolHandlerStandardReturn;

      expect(result.results).toHaveLength(1);
      expect(result.results[0].type).toBe(ToolResultType.error);
    });

    it('returns a small image marker (not base64) for image attachments', async () => {
      const getBase64 = jest.fn(async () => 'BASE64_SHOULD_NOT_APPEAR');
      const imageAttachmentsService = {
        getTypeDefinition: () => ({
          id: 'image',
          validate: (input: unknown) => ({ valid: true, data: input }),
          format: () => ({
            getRepresentation: () => ({
              type: 'image',
              mimeType: 'image/png',
              getBase64,
            }),
          }),
          isReadonly: true,
        }),
      } as any;

      const imageManager = createAttachmentStateManager([], {
        getTypeDefinition: imageAttachmentsService.getTypeDefinition,
      });
      const attachment = await imageManager.add({
        type: 'image',
        data: { file_id: 'file-1', name: 'screenshot.png', mime_type: 'image/png' },
        description: 'a screenshot',
      });

      const tool = createAttachmentTools({
        attachmentsService: imageAttachmentsService,
        formatContext,
      }).find((t) => t.id === attachmentTools.read)!;

      const result = (await tool.handler(
        { attachment_id: attachment.id },
        toolContext(imageManager)
      )) as ToolHandlerStandardReturn;

      expect(result.results[0].type).toBe(ToolResultType.image);
      const data = (result.results[0] as any).data;
      expect(data.attachment_id).toBe(attachment.id);
      expect(data.mime_type).toBe('image/png');
      expect(data.name).toBe('screenshot.png');
      expect(JSON.stringify(result.results[0])).not.toContain('BASE64_SHOULD_NOT_APPEAR');
      // getBase64 must NOT be called on the tool-result path — the prompt builder pulls bytes later.
      expect(getBase64).not.toHaveBeenCalled();
    });
  });

  describe('attachment_update', () => {
    it('updates an attachment', async () => {
      const attachment = await attachmentManager.add({
        type: 'text',
        data: 'v1',
        description: 'Test',
      });
      const tool = getTool(attachmentTools.update);
      const result = (await tool.handler(
        { attachment_id: attachment.id, data: 'v2' },
        toolContext()
      )) as ToolHandlerStandardReturn;

      expect((result.results[0] as any).data.type).toBe('text');
      expect((result.results[0] as any).data.version).toBe(2);
      expect((result.results[0] as any).data.version_created).toBe(true);
    });

    it('returns error for deleted attachment', async () => {
      const attachment = await attachmentManager.add({
        type: 'text',
        data: 'v1',
        description: 'Test',
      });
      attachmentManager.delete(attachment.id);

      const tool = getTool(attachmentTools.update);
      const result = (await tool.handler(
        { attachment_id: attachment.id, data: 'v2' },
        toolContext()
      )) as ToolHandlerStandardReturn;

      expect(result.results[0].type).toBe(ToolResultType.error);
    });

    it('returns error for read-only attachments', async () => {
      const readonlyAttachmentsService = {
        getTypeDefinition: () => ({
          id: 'text',
          validate: (input: unknown) => ({ valid: true, data: input }),
          format: () => ({ getRepresentation: () => ({ type: 'text', value: '' }) }),
          isReadonly: true,
        }),
      } as any;

      const tool = createAttachmentTools({
        attachmentsService: readonlyAttachmentsService,
        formatContext,
      }).find((t) => t.id === attachmentTools.update)!;

      const attachment = await attachmentManager.add({
        type: 'text',
        data: 'v1',
        description: 'Test',
      });

      const result = (await tool.handler(
        { attachment_id: attachment.id, data: 'v2' },
        toolContext()
      )) as ToolHandlerStandardReturn;

      expect(result.results[0].type).toBe(ToolResultType.error);
      expect((result.results[0] as any).data.message).toContain('read-only');
    });
  });

  describe('attachment_list', () => {
    it('lists active attachments', async () => {
      await attachmentManager.add({ type: 'text', data: 'a1', description: 'Attachment 1' });
      await attachmentManager.add({
        type: 'json',
        data: { key: 'value' },
        description: 'Attachment 2',
      });

      const tool = getTool(attachmentTools.list);
      const result = (await tool.handler({}, toolContext())) as ToolHandlerStandardReturn;

      expect((result.results[0] as any).data.count).toBe(2);
      expect((result.results[0] as any).data.attachments).toHaveLength(2);
    });

    it('includes deleted when requested', async () => {
      const a1 = await attachmentManager.add({
        type: 'text',
        data: 'a1',
        description: 'Attachment 1',
      });
      await attachmentManager.add({ type: 'text', data: 'a2', description: 'Attachment 2' });
      attachmentManager.delete(a1.id);

      const tool = getTool(attachmentTools.list);
      const resultActive = (await tool.handler({}, toolContext())) as ToolHandlerStandardReturn;
      const resultAll = (await tool.handler(
        { include_deleted: true },
        toolContext()
      )) as ToolHandlerStandardReturn;

      expect((resultActive.results[0] as any).data.count).toBe(1);
      expect((resultAll.results[0] as any).data.count).toBe(2);
    });
  });

  describe('attachment_diff', () => {
    it('computes diff between versions', async () => {
      const attachment = await attachmentManager.add({
        type: 'text',
        data: 'version 1',
        description: 'Test',
      });
      await attachmentManager.update(attachment.id, { data: 'version 2' });

      const tool = getTool(attachmentTools.diff);
      const result = (await tool.handler(
        {
          attachment_id: attachment.id,
          from_version: 1,
          to_version: 2,
        },
        toolContext()
      )) as ToolHandlerStandardReturn;

      expect((result.results[0] as any).data.attachment_id).toBe(attachment.id);
      expect((result.results[0] as any).data.from_version).toBe(1);
      expect((result.results[0] as any).data.to_version).toBe(2);
      expect((result.results[0] as any).data.from_data).toBe('version 1');
      expect((result.results[0] as any).data.to_data).toBe('version 2');
    });

    it('returns error for non-existent attachment', async () => {
      const tool = getTool(attachmentTools.diff);
      const result = (await tool.handler(
        {
          attachment_id: 'non-existent',
          from_version: 1,
          to_version: 2,
        },
        toolContext()
      )) as ToolHandlerStandardReturn;

      expect(result.results[0].type).toBe(ToolResultType.error);
    });
  });

  it('records changes made by a tool under its tool call id', async () => {
    const tool = getTool(attachmentTools.add);
    await tool.handler({ type: 'text', data: 'hello', description: 'Test' }, toolContext());
    expect(attachmentManager.drainChanges()).toEqual([
      expect.objectContaining({ kind: 'added', tool_call_id: 'call-1', description: 'Test' }),
    ]);
  });

  describe("in a thread, with the parent's attachments", () => {
    const parentAttachment: VersionedAttachment = {
      id: 'parent-1',
      type: 'text',
      active: true,
      description: 'Parent notes',
      current_version: 2,
      versions: [
        {
          version: 1,
          data: 'parent v1',
          created_at: '2026-01-01T00:00:00.000Z',
          content_hash: 'hash-v1',
          estimated_tokens: 1,
        },
        {
          version: 2,
          data: 'parent v2',
          created_at: '2026-01-02T00:00:00.000Z',
          content_hash: 'hash-v2',
          estimated_tokens: 1,
        },
      ],
    };

    const createThreadManager = (parent: VersionedAttachment[] = [parentAttachment]) =>
      createAttachmentStateManager([], {
        getTypeDefinition,
        parentConversationAttachments: parent,
      });

    it('reads a parent attachment the thread does not have, at the current or a given version', async () => {
      const manager = createThreadManager();
      const tool = getTool(attachmentTools.read);

      const current = (await tool.handler(
        { attachment_id: 'parent-1' },
        toolContext(manager)
      )) as ToolHandlerStandardReturn;
      const first = (await tool.handler(
        { attachment_id: 'parent-1', version: 1 },
        toolContext(manager)
      )) as ToolHandlerStandardReturn;

      expect(current.results[0]).toMatchObject({
        type: ToolResultType.other,
        data: { attachment_id: 'parent-1', version: 2, data: 'parent v2' },
      });
      expect(first.results[0]).toMatchObject({ data: { version: 1, data: 'parent v1' } });
    });

    it("reads the thread's own attachment when the id is in both", async () => {
      const manager = createThreadManager();
      const own = await manager.add({ id: 'parent-1', type: 'text', data: 'thread' });
      const tool = getTool(attachmentTools.read);

      const result = (await tool.handler(
        { attachment_id: own.id },
        toolContext(manager)
      )) as ToolHandlerStandardReturn;

      expect(result.results[0]).toMatchObject({ data: { version: 1, data: 'thread' } });
    });

    it("lists the parent's active attachments after the thread's, read-only", async () => {
      const manager = createThreadManager([
        parentAttachment,
        { ...parentAttachment, id: 'parent-deleted', active: false },
        { ...parentAttachment, id: 'in-both' },
      ]);
      const own = await manager.add({
        id: 'in-both',
        type: 'text',
        data: 'a1',
        description: 'Own',
      });
      const tool = getTool(attachmentTools.list);

      const result = (await tool.handler({}, toolContext(manager))) as ToolHandlerStandardReturn;

      expect((result.results[0] as any).data).toEqual({
        count: 2,
        attachments: [
          {
            attachment_id: own.id,
            type: 'text',
            description: 'Own',
            current_version: 1,
            readonly: false,
          },
          {
            attachment_id: 'parent-1',
            type: 'text',
            description: 'Parent notes',
            current_version: 2,
            readonly: true,
          },
        ],
      });
    });

    it('refuses to update a parent attachment and leaves the thread untouched', async () => {
      const manager = createThreadManager();
      const tool = getTool(attachmentTools.update);

      const result = (await tool.handler(
        { attachment_id: 'parent-1', data: 'changed' },
        toolContext(manager)
      )) as ToolHandlerStandardReturn;

      expect(result.results[0]).toMatchObject({
        type: ToolResultType.error,
        data: {
          message: "Attachment 'parent-1' belongs to the parent conversation and is read-only",
        },
      });
      expect(manager.getAll()).toEqual([]);
      expect(manager.get('parent-1')?.data.data).toBe('parent v2');
    });

    it('diffs two versions of a parent attachment', async () => {
      const manager = createThreadManager();
      const tool = getTool(attachmentTools.diff);

      const result = (await tool.handler(
        { attachment_id: 'parent-1', from_version: 1, to_version: 2 },
        toolContext(manager)
      )) as ToolHandlerStandardReturn;

      expect(result.results[0]).toMatchObject({
        type: ToolResultType.other,
        data: { attachment_id: 'parent-1', from_version: 1, to_version: 2 },
      });
    });
  });
});
