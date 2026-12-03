/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Readable } from 'stream';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { Attachment, TextFileAttachmentData } from '@kbn/agent-builder-common/attachments';
import {
  AttachmentType,
  CHAT_ATTACHMENT_TEXT_FILES_FILE_KIND,
  MAX_TEXT_FILE_BYTES,
} from '@kbn/agent-builder-common/attachments';
import {
  createAttachmentStateManager,
  type AttachmentTypeDefinition,
} from '@kbn/agent-builder-server/attachments';
import { FileNotFoundError, type FilesStart } from '@kbn/files-plugin/server';
import { createTextFileAttachmentType, FILE_ATTACHMENT_AGENT_DESCRIPTION } from './text_file';

const validTextFile: TextFileAttachmentData = {
  file_id: 'file-abc',
  name: 'rules.json',
  mime_type: 'application/json',
  size: 128,
};

const formatContext = {
  request: httpServerMock.createKibanaRequest(),
  spaceId: 'default',
};

const buildAttachment = (
  data: TextFileAttachmentData
): Attachment<AttachmentType.textFile, TextFileAttachmentData> => ({
  id: 'test-attachment-id',
  type: AttachmentType.textFile,
  data,
});

interface StoredFile {
  fileKind: string;
  status: string;
  size: number;
}

const READY_FILE: StoredFile = {
  fileKind: CHAT_ATTACHMENT_TEXT_FILES_FILE_KIND,
  status: 'READY',
  size: 128,
};

const createFilesPluginStub = (bytes: Buffer, stored: StoredFile = READY_FILE) => {
  const downloadContent = jest.fn(async () => Readable.from(bytes));
  const getById = jest.fn(async () => ({ downloadContent, data: stored }));
  const asScoped = jest.fn(() => ({ getById }));
  const plugin = {
    fileServiceFactory: { asScoped },
  } as unknown as FilesStart;
  return { plugin, asScoped, getById, downloadContent };
};

describe('text_file attachment type', () => {
  describe('validate', () => {
    const validateContext = { request: httpServerMock.createKibanaRequest() };

    it('should reject a file_id of another file kind', async () => {
      const { plugin } = createFilesPluginStub(Buffer.from('{}'), {
        ...READY_FILE,
        fileKind: 'cases',
      });
      const definition = createTextFileAttachmentType({ getFilesPlugin: async () => plugin });
      const result = await definition.validate(validTextFile, validateContext);
      expect(result).toEqual({ valid: false, error: 'file not found' });
    });

    it('should reject a file still uploading', async () => {
      const { plugin } = createFilesPluginStub(Buffer.from('{}'), {
        ...READY_FILE,
        status: 'UPLOADING',
      });
      const definition = createTextFileAttachmentType({ getFilesPlugin: async () => plugin });
      const result = await definition.validate(validTextFile, validateContext);
      expect(result).toEqual({ valid: false, error: 'file not found' });
    });

    it('should take size from the stored file, not the client', async () => {
      const { plugin } = createFilesPluginStub(Buffer.from('{}'), { ...READY_FILE, size: 1234 });
      const definition = createTextFileAttachmentType({ getFilesPlugin: async () => plugin });
      const result = await definition.validate({ ...validTextFile, size: 1 }, validateContext);
      expect(result).toEqual({
        valid: true,
        data: { ...validTextFile, size: 1234 },
      });
    });

    it('should reject a stored file larger than 10 MB', async () => {
      const { plugin } = createFilesPluginStub(Buffer.from('{}'), {
        ...READY_FILE,
        size: MAX_TEXT_FILE_BYTES + 1,
      });
      const definition = createTextFileAttachmentType({ getFilesPlugin: async () => plugin });
      const result = await definition.validate(validTextFile, validateContext);
      expect(result.valid).toBe(false);
      if (!result.valid) expect(result.error).toContain('maximum size');
    });

    it('should reject a missing file', async () => {
      const getById = jest.fn(async () => {
        throw new FileNotFoundError('File not found');
      });
      const asScoped = jest.fn(() => ({ getById }));
      const plugin = { fileServiceFactory: { asScoped } } as unknown as FilesStart;
      const definition = createTextFileAttachmentType({ getFilesPlugin: async () => plugin });
      const result = await definition.validate(validTextFile, validateContext);
      expect(result).toEqual({ valid: false, error: 'file not found' });
    });

    it('should reject a payload that fails the schema', async () => {
      const definition = createTextFileAttachmentType({
        getFilesPlugin: async () => ({} as FilesStart),
      });
      const result = await definition.validate(
        { file_id: 'file-abc', name: 'rules.csv', mime_type: 'text/csv', size: 1 },
        validateContext
      );
      expect(result.valid).toBe(false);
    });
  });

  describe('format', () => {
    it('should describe the file by name, type and size without reading its content', async () => {
      const { plugin, getById, downloadContent } = createFilesPluginStub(Buffer.from('{}'));
      const definition = createTextFileAttachmentType({ getFilesPlugin: async () => plugin });
      const formatted = await definition.format(buildAttachment(validTextFile), formatContext);
      const repr = await formatted.getRepresentation?.();
      expect(repr).toEqual({
        type: 'text',
        value:
          'name: rules.json\ntype: application/json\nsize: 128 bytes\ncontent: not available; pass this attachment_id to a tool that needs the file',
      });
      expect(getById).not.toHaveBeenCalled();
      expect(downloadContent).not.toHaveBeenCalled();
    });
  });

  describe('getAgentDescription', () => {
    it('should return the text file type description', () => {
      const definition = createTextFileAttachmentType({
        getFilesPlugin: async () => ({} as FilesStart),
      });
      expect(definition.getAgentDescription?.()).toBe(FILE_ATTACHMENT_AGENT_DESCRIPTION);
    });
  });

  describe('readContent', () => {
    it('should return the uploaded file as UTF-8 text from readContent', async () => {
      const { plugin } = createFilesPluginStub(Buffer.from('{"a":1}', 'utf8'));
      const definition = createTextFileAttachmentType({ getFilesPlugin: async () => plugin });
      await expect(
        definition.readContent!(buildAttachment(validTextFile), formatContext)
      ).resolves.toBe('{"a":1}');
    });

    it('should strip a UTF-8 BOM from the content', async () => {
      const bom = Buffer.from([0xef, 0xbb, 0xbf]);
      const { plugin } = createFilesPluginStub(Buffer.concat([bom, Buffer.from('{"a":1}')]));
      const definition = createTextFileAttachmentType({ getFilesPlugin: async () => plugin });
      await expect(
        definition.readContent!(buildAttachment(validTextFile), formatContext)
      ).resolves.toBe('{"a":1}');
    });

    it('should refuse readContent for a file of another file kind', async () => {
      const { plugin } = createFilesPluginStub(Buffer.from('{}'), {
        ...READY_FILE,
        fileKind: 'cases',
      });
      const definition = createTextFileAttachmentType({ getFilesPlugin: async () => plugin });
      await expect(
        definition.readContent!(buildAttachment(validTextFile), formatContext)
      ).rejects.toThrow('file not found');
    });
  });

  describe('with the real attachment state manager', () => {
    it('should download the file id stored on the attachment', async () => {
      const { plugin, getById } = createFilesPluginStub(Buffer.from('{"a":1}', 'utf8'));
      const definition = createTextFileAttachmentType({ getFilesPlugin: async () => plugin });
      const manager = createAttachmentStateManager([], {
        getTypeDefinition: (type) =>
          type === AttachmentType.textFile
            ? (definition as unknown as AttachmentTypeDefinition)
            : undefined,
      });

      await manager.add(
        { id: 'att-1', type: AttachmentType.textFile, data: validTextFile },
        undefined,
        undefined,
        { request: formatContext.request }
      );

      await expect(
        manager.readContent('att-1', { request: formatContext.request, spaceId: 'default' })
      ).resolves.toBe('{"a":1}');
      expect(getById).toHaveBeenCalledWith({ id: 'file-abc' });
    });
  });
});
