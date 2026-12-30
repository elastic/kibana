/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getUniqueName,
  processImageFile,
  rejectIfTooManyImages,
  rejectInvalidImage,
} from './upload_image';
import { AGENT_BUILDER_EVENT_TYPES } from '@kbn/agent-builder-common';
import {
  AttachmentType,
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_ROUND,
} from '@kbn/agent-builder-common/attachments';

(global as unknown as { createImageBitmap: jest.Mock }).createImageBitmap = jest
  .fn()
  .mockResolvedValue({ close: jest.fn() });

describe('getUniqueName', () => {
  it('returns the original name when no collision', () => {
    expect(getUniqueName('photo.png', new Set())).toBe('photo.png');
  });

  it('appends 2 on first collision', () => {
    expect(getUniqueName('photo.png', new Set(['photo.png']))).toBe('photo 2.png');
  });

  it('finds the next free slot past existing numbered versions', () => {
    expect(getUniqueName('photo.png', new Set(['photo.png', 'photo 2.png', 'photo 3.png']))).toBe(
      'photo 4.png'
    );
  });

  it('works for files without an extension', () => {
    expect(getUniqueName('image', new Set(['image']))).toBe('image 2');
  });
});

describe('rejectIfTooManyImages', () => {
  it('allows the image when under the limit', () => {
    const addErrorToast = jest.fn();
    const reportEvent = jest.fn();

    const rejected = rejectIfTooManyImages({
      file: new File([new Uint8Array(100)], 'a.png', { type: 'image/png' }),
      currentImageCount: MAX_IMAGES_PER_ROUND - 1,
      addErrorToast,
      reportEvent,
    });

    expect(rejected).toBe(false);
    expect(addErrorToast).not.toHaveBeenCalled();
    expect(reportEvent).not.toHaveBeenCalled();
  });

  it('blocks the image and reports it once the limit is reached', () => {
    const addErrorToast = jest.fn();
    const reportEvent = jest.fn();

    const rejected = rejectIfTooManyImages({
      file: new File([new Uint8Array(100)], 'a.png', { type: 'image/png' }),
      currentImageCount: MAX_IMAGES_PER_ROUND,
      addErrorToast,
      reportEvent,
    });

    expect(rejected).toBe(true);
    expect(addErrorToast).toHaveBeenCalledTimes(1);
    expect(reportEvent).toHaveBeenCalledWith(AGENT_BUILDER_EVENT_TYPES.FileRejected, {
      reason: 'too_many',
      mime_type: 'image/png',
      file_size: 100,
    });
  });
});

const makeFile = (name: string, type: string, size: number): File => {
  const file = new File([new Uint8Array(size)], name, { type });
  return file;
};

const makeFilesClient = (overrides?: Record<string, unknown>) => ({
  create: jest.fn().mockResolvedValue({ file: { id: 'file-abc' } }),
  upload: jest.fn().mockResolvedValue(undefined),
  ...overrides,
});

const makeAddErrorToast = () => jest.fn();
const makeReportEvent = () => jest.fn();

describe('rejectInvalidImage', () => {
  it('allows a PNG or JPEG under the size limit', () => {
    const addErrorToast = jest.fn();
    const reportEvent = jest.fn();

    expect(
      rejectInvalidImage({ file: makeFile('a.png', 'image/png', 100), addErrorToast, reportEvent })
    ).toBe(false);
    expect(
      rejectInvalidImage({ file: makeFile('a.jpg', 'image/jpeg', 100), addErrorToast, reportEvent })
    ).toBe(false);
    expect(addErrorToast).not.toHaveBeenCalled();
  });

  it.each(['image/gif', 'image/webp', 'image/heic'])('refuses %s with a toast', (type) => {
    const addErrorToast = jest.fn();
    const reportEvent = jest.fn();

    expect(
      rejectInvalidImage({ file: makeFile('anim', type, 100), addErrorToast, reportEvent })
    ).toBe(true);
    expect(addErrorToast).toHaveBeenCalledTimes(1);
    expect(reportEvent).toHaveBeenCalledWith(AGENT_BUILDER_EVENT_TYPES.FileRejected, {
      reason: 'invalid_type',
      mime_type: type,
      file_size: 100,
    });
  });

  it('refuses an image over the size limit with a toast', () => {
    const addErrorToast = jest.fn();
    const reportEvent = jest.fn();

    expect(
      rejectInvalidImage({
        file: makeFile('big.png', 'image/png', MAX_IMAGE_BYTES + 1),
        addErrorToast,
        reportEvent,
      })
    ).toBe(true);
    expect(addErrorToast).toHaveBeenCalledTimes(1);
    expect(reportEvent).toHaveBeenCalledWith(AGENT_BUILDER_EVENT_TYPES.FileRejected, {
      reason: 'too_large',
      mime_type: 'image/png',
      file_size: MAX_IMAGE_BYTES + 1,
    });
  });
});

describe('processImageFile', () => {
  afterEach(() => {
    (global as unknown as { createImageBitmap: jest.Mock }).createImageBitmap.mockReset();
    (global as unknown as { createImageBitmap: jest.Mock }).createImageBitmap.mockResolvedValue({
      close: jest.fn(),
    });
  });

  it('calls create then upload then upsertAttachments on success', async () => {
    const filesClient = makeFilesClient();
    const upsertAttachments = jest.fn();
    const addErrorToast = makeAddErrorToast();
    const reportEvent = makeReportEvent();

    const result = await processImageFile({
      file: makeFile('shot.png', 'image/png', 100),
      name: 'shot.png',
      filesClient: filesClient as never,
      upsertAttachments,
      addErrorToast,
      reportEvent,
    });

    expect(filesClient.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'shot.png', mimeType: 'image/png' })
    );
    expect(filesClient.upload).toHaveBeenCalledWith(expect.objectContaining({ id: 'file-abc' }));
    expect(upsertAttachments).toHaveBeenCalledWith([
      {
        type: AttachmentType.image,
        data: { file_id: 'file-abc', name: 'shot.png', mime_type: 'image/png' },
      },
    ]);
    expect(addErrorToast).not.toHaveBeenCalled();
    expect(reportEvent).toHaveBeenCalledWith(AGENT_BUILDER_EVENT_TYPES.FileUploadFinished, {
      outcome: 'success',
      mime_type: 'image/png',
      file_size: 100,
    });
    expect(result).toBe(true);
  });

  describe('preloading the image before it is added', () => {
    const RealImage = global.Image;
    let decode: jest.Mock;

    beforeEach(() => {
      decode = jest.fn();
      class FakeImage {
        src = '';
        decode = decode;
      }
      global.Image = FakeImage as unknown as typeof Image;
    });

    afterEach(() => {
      global.Image = RealImage;
    });

    const run = (upsertAttachments: jest.Mock, abortSignal?: AbortSignal) =>
      processImageFile({
        file: makeFile('shot.png', 'image/png', 100),
        name: 'shot.png',
        filesClient: makeFilesClient() as never,
        upsertAttachments,
        addErrorToast: makeAddErrorToast(),
        reportEvent: makeReportEvent(),
        abortSignal,
        getImageUrl: () => '/api/files/shot/blob',
      });

    it('adds the attachment only after the image has loaded', async () => {
      let finishDecode: () => void = () => {};
      decode.mockReturnValue(new Promise<void>((resolve) => (finishDecode = resolve)));
      const upsertAttachments = jest.fn();

      const done = run(upsertAttachments);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(decode).toHaveBeenCalledTimes(1);
      expect(upsertAttachments).not.toHaveBeenCalled();

      finishDecode();

      await expect(done).resolves.toBe(true);
      expect(upsertAttachments).toHaveBeenCalledTimes(1);
    });

    it('adds the attachment anyway when the image fails to load', async () => {
      decode.mockRejectedValue(new Error('broken'));
      const upsertAttachments = jest.fn();

      await expect(run(upsertAttachments)).resolves.toBe(true);

      expect(upsertAttachments).toHaveBeenCalledTimes(1);
    });

    it('does not add the attachment when the upload is cancelled while the image loads', async () => {
      const controller = new AbortController();
      decode.mockImplementation(() => {
        controller.abort();
        return Promise.resolve();
      });
      const upsertAttachments = jest.fn();

      await expect(run(upsertAttachments, controller.signal)).resolves.toBe(true);

      expect(upsertAttachments).not.toHaveBeenCalled();
    });
  });

  it('shows an error toast and returns false when the file does not actually decode as an image', async () => {
    (global as unknown as { createImageBitmap: jest.Mock }).createImageBitmap.mockRejectedValue(
      new Error('not an image')
    );
    const filesClient = makeFilesClient();
    const upsertAttachments = jest.fn();
    const addErrorToast = makeAddErrorToast();
    const reportEvent = makeReportEvent();

    const result = await processImageFile({
      file: makeFile('video.jpg', 'image/jpeg', 100),
      name: 'video.jpg',
      filesClient: filesClient as never,
      upsertAttachments,
      addErrorToast,
      reportEvent,
    });

    expect(filesClient.create).not.toHaveBeenCalled();
    expect(upsertAttachments).not.toHaveBeenCalled();
    expect(addErrorToast).toHaveBeenCalledTimes(1);
    expect(reportEvent).toHaveBeenCalledWith(AGENT_BUILDER_EVENT_TYPES.FileUploadFinished, {
      outcome: 'failed',
      reason: 'invalid_content',
      mime_type: 'image/jpeg',
      file_size: 100,
    });
    expect(result).toBe(false);
  });

  it('reports a cancelled upload and does not toast when the image is removed while it is checked', async () => {
    const controller = new AbortController();
    (global as unknown as { createImageBitmap: jest.Mock }).createImageBitmap.mockImplementation(
      () => {
        controller.abort();
        return Promise.reject(new Error('aborted'));
      }
    );
    const addErrorToast = makeAddErrorToast();
    const reportEvent = makeReportEvent();

    const result = await processImageFile({
      file: makeFile('shot.png', 'image/png', 100),
      name: 'shot.png',
      filesClient: makeFilesClient() as never,
      upsertAttachments: jest.fn(),
      addErrorToast,
      reportEvent,
      abortSignal: controller.signal,
    });

    expect(addErrorToast).not.toHaveBeenCalled();
    expect(reportEvent.mock.calls).toEqual([
      [
        AGENT_BUILDER_EVENT_TYPES.FileUploadFinished,
        { outcome: 'cancelled', mime_type: 'image/png', file_size: 100 },
      ],
    ]);
    expect(result).toBe(true);
  });

  it('skips upsertAttachments, does not toast and reports a cancelled upload when aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    const filesClient = makeFilesClient({
      create: jest.fn().mockResolvedValue({ file: { id: 'file-xyz' } }),
      upload: jest.fn().mockImplementation(() => {
        const err = new DOMException('aborted', 'AbortError');
        return Promise.reject(err);
      }),
    });
    const upsertAttachments = jest.fn();
    const addErrorToast = makeAddErrorToast();
    const reportEvent = makeReportEvent();

    const result = await processImageFile({
      file: makeFile('shot.png', 'image/png', 100),
      name: 'shot.png',
      filesClient: filesClient as never,
      upsertAttachments,
      addErrorToast,
      reportEvent,
      abortSignal: controller.signal,
    });

    expect(upsertAttachments).not.toHaveBeenCalled();
    expect(addErrorToast).not.toHaveBeenCalled();
    expect(reportEvent.mock.calls).toEqual([
      [
        AGENT_BUILDER_EVENT_TYPES.FileUploadFinished,
        { outcome: 'cancelled', mime_type: 'image/png', file_size: 100 },
      ],
    ]);
    expect(result).toBe(true);
  });

  it('shows an error toast when upload rejects for a non-abort reason', async () => {
    const filesClient = makeFilesClient({
      create: jest.fn().mockResolvedValue({ file: { id: 'file-xyz' } }),
      upload: jest.fn().mockRejectedValue(new Error('network error')),
    });
    const upsertAttachments = jest.fn();
    const addErrorToast = makeAddErrorToast();
    const reportEvent = makeReportEvent();

    const result = await processImageFile({
      file: makeFile('shot.png', 'image/png', 100),
      name: 'shot.png',
      filesClient: filesClient as never,
      upsertAttachments,
      addErrorToast,
      reportEvent,
    });

    expect(upsertAttachments).not.toHaveBeenCalled();
    expect(addErrorToast).toHaveBeenCalledTimes(1);
    expect(reportEvent.mock.calls).toEqual([
      [
        AGENT_BUILDER_EVENT_TYPES.FileUploadFinished,
        { outcome: 'failed', reason: 'upload_error', mime_type: 'image/png', file_size: 100 },
      ],
    ]);
    expect(result).toBe(false);
  });
});
