/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Readable } from 'stream';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { AuthenticatedUser } from '@kbn/core/server';
import type { Attachment, ImageAttachmentData } from '@kbn/agent-builder-common/attachments';
import {
  AttachmentType,
  CHAT_ATTACHMENT_IMAGES_FILE_KIND,
} from '@kbn/agent-builder-common/attachments';
import { FileNotFoundError, type FilesStart } from '@kbn/files-plugin/server';
import { createImageAttachmentType } from './image';

const validImage: ImageAttachmentData = {
  file_id: 'file-abc',
  name: 'screenshot.png',
  mime_type: 'image/png',
};

const formatContext = {
  request: httpServerMock.createKibanaRequest(),
  spaceId: 'default',
};

const buildAttachment = (
  data: ImageAttachmentData
): Attachment<AttachmentType.image, ImageAttachmentData> => ({
  id: 'test-attachment-id',
  type: AttachmentType.image,
  data,
});

const alice = { username: 'alice', profile_uid: 'u_alice' } as AuthenticatedUser;
const bob = { username: 'bob', profile_uid: 'u_bob' } as AuthenticatedUser;
const getUploaderCandidate = async () => alice;

const createFilesPluginStub = (
  bytes: Buffer,
  fileKind: string = CHAT_ATTACHMENT_IMAGES_FILE_KIND
) => {
  const downloadContent = jest.fn(async () => Readable.from(bytes));
  const getById = jest.fn(async () => ({ downloadContent, data: { fileKind } }));
  const asScoped = jest.fn(() => ({ getById }));
  const plugin = {
    fileServiceFactory: { asScoped },
  } as unknown as FilesStart;
  return { plugin, asScoped, getById, downloadContent };
};

const createValidateFilesPluginStub = (fileKind: string = CHAT_ATTACHMENT_IMAGES_FILE_KIND) => {
  const getById = jest.fn(async () => ({
    data: { fileKind, user: { id: 'u_alice', name: 'alice' } },
  }));
  const asScoped = jest.fn(() => ({ getById }));
  const plugin = { fileServiceFactory: { asScoped } } as unknown as FilesStart;
  return { plugin, asScoped, getById };
};

describe('image attachment type', () => {
  describe('validate', () => {
    const validateContext = { request: httpServerMock.createKibanaRequest() };

    it('rejects a payload without file_id', async () => {
      const definition = createImageAttachmentType({
        getFilesPlugin: async () => ({}) as FilesStart,
        getUploaderCandidate,
      });
      const result = await definition.validate(
        { name: 'x.png', mime_type: 'image/png' },
        validateContext
      );
      expect(result.valid).toBe(false);
    });

    it('accepts when the file exists', async () => {
      const { plugin } = createValidateFilesPluginStub();
      const definition = createImageAttachmentType({
        getFilesPlugin: async () => plugin,
        getUploaderCandidate,
      });
      const result = await definition.validate(validImage, validateContext);
      expect(result.valid).toBe(true);
    });

    it('rejects when file not found (getById throws FileNotFoundError)', async () => {
      const getById = jest.fn(async () => {
        throw new FileNotFoundError('File not found');
      });
      const asScoped = jest.fn(() => ({ getById }));
      const plugin = { fileServiceFactory: { asScoped } } as unknown as FilesStart;
      const definition = createImageAttachmentType({
        getFilesPlugin: async () => plugin,
        getUploaderCandidate,
      });
      const result = await definition.validate(validImage, validateContext);
      expect(result.valid).toBe(false);
      if (!result.valid) expect(result.error).toBe('image file not found');
    });

    it('rejects a file another user uploaded, with the "not found" error', async () => {
      const { plugin } = createValidateFilesPluginStub();
      const definition = createImageAttachmentType({
        getFilesPlugin: async () => plugin,
        getUploaderCandidate: async () => bob,
      });
      const result = await definition.validate(validImage, validateContext);
      expect(result.valid).toBe(false);
      if (!result.valid) expect(result.error).toBe('image file not found');
    });

    it('does not read the file when the user lookup fails', async () => {
      const { plugin, getById } = createValidateFilesPluginStub();
      const definition = createImageAttachmentType({
        getFilesPlugin: async () => plugin,
        getUploaderCandidate: async () => {
          throw new Error('ES unavailable');
        },
      });
      await expect(definition.validate(validImage, validateContext)).rejects.toThrow(
        'ES unavailable'
      );
      expect(getById).not.toHaveBeenCalled();
    });

    it('skips the uploader check for input that was already authorized', async () => {
      const { plugin } = createValidateFilesPluginStub();
      const getOtherUser = jest.fn(async () => bob);
      const definition = createImageAttachmentType({
        getFilesPlugin: async () => plugin,
        getUploaderCandidate: getOtherUser,
      });
      const result = await definition.validate(validImage, {
        ...validateContext,
        inputAlreadyAuthorized: true,
      });
      expect(result.valid).toBe(true);
      expect(getOtherUser).not.toHaveBeenCalled();
    });

    it('rejects a file_id that belongs to a different file kind', async () => {
      const { plugin } = createValidateFilesPluginStub('cases');
      const definition = createImageAttachmentType({
        getFilesPlugin: async () => plugin,
        getUploaderCandidate,
      });
      const result = await definition.validate(validImage, validateContext);
      expect(result.valid).toBe(false);
      if (!result.valid) expect(result.error).toBe('image file not found');
    });

    it('propagates transient errors instead of treating them as not-found', async () => {
      const getById = jest.fn(async () => {
        throw new Error('ES cluster unavailable');
      });
      const asScoped = jest.fn(() => ({ getById }));
      const plugin = { fileServiceFactory: { asScoped } } as unknown as FilesStart;
      const definition = createImageAttachmentType({
        getFilesPlugin: async () => plugin,
        getUploaderCandidate,
      });
      await expect(definition.validate(validImage, validateContext)).rejects.toThrow(
        'ES cluster unavailable'
      );
    });
  });

  describe('format', () => {
    it('returns an image representation with the attachment mime type', async () => {
      const { plugin } = createFilesPluginStub(Buffer.from('hello'));
      const definition = createImageAttachmentType({
        getFilesPlugin: async () => plugin,
        getUploaderCandidate,
      });
      const formatted = await definition.format(buildAttachment(validImage), formatContext);
      const repr = await formatted.getRepresentation?.();
      expect(repr?.type).toBe('image');
      if (repr?.type === 'image') {
        expect(repr.mimeType).toBe('image/png');
      }
    });

    it('fetches base64 lazily from the Files plugin only when getBase64 is called', async () => {
      const { plugin, asScoped, getById, downloadContent } = createFilesPluginStub(
        Buffer.from('hello')
      );
      const definition = createImageAttachmentType({
        getFilesPlugin: async () => plugin,
        getUploaderCandidate,
      });
      const formatted = await definition.format(buildAttachment(validImage), formatContext);
      const repr = await formatted.getRepresentation?.();
      expect(asScoped).not.toHaveBeenCalled();
      expect(getById).not.toHaveBeenCalled();
      expect(downloadContent).not.toHaveBeenCalled();

      if (repr?.type !== 'image') throw new Error('expected image representation');
      const base64 = await repr.getBase64();
      expect(asScoped).toHaveBeenCalledWith(formatContext.request);
      expect(getById).toHaveBeenCalledWith({ id: 'file-abc' });
      expect(base64).toBe(Buffer.from('hello').toString('base64'));
    });

    it('rejects getBase64 when the attachment points at a file of a different kind', async () => {
      const { plugin } = createFilesPluginStub(Buffer.from('hello'), 'cases');
      const definition = createImageAttachmentType({
        getFilesPlugin: async () => plugin,
        getUploaderCandidate,
      });
      const formatted = await definition.format(buildAttachment(validImage), formatContext);
      const repr = await formatted.getRepresentation?.();
      if (repr?.type !== 'image') throw new Error('expected image representation');
      await expect(repr.getBase64()).rejects.toThrow('image file not found');
    });
  });
});
