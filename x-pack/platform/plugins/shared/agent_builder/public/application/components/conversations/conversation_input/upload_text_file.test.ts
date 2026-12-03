/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_TEXT_FILE_BYTES } from '@kbn/agent-builder-common/attachments';
import { uploadTextFile } from './upload_text_file';

const makeFile = (name: string, size: number, type = ''): File =>
  new File([new Uint8Array(size)], name, { type });

const makeFilesClient = (overrides?: Record<string, unknown>) => ({
  create: jest.fn().mockResolvedValue({ file: { id: 'file-abc' } }),
  upload: jest.fn().mockResolvedValue(undefined),
  ...overrides,
});

describe('uploadTextFile', () => {
  it('uploads with the canonical mime type when the browser reports none', async () => {
    const filesClient = makeFilesClient();
    const addErrorToast = jest.fn();

    const data = await uploadTextFile({
      file: makeFile('rules.json', 100, ''),
      filesClient: filesClient as never,
      addErrorToast,
    });

    expect(filesClient.create).toHaveBeenCalledWith({
      name: 'rules.json',
      mimeType: 'application/json',
    });
    expect(filesClient.upload).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'file-abc',
        contentType: 'application/json',
        selfDestructOnAbort: true,
      })
    );
    expect(data).toEqual({
      file_id: 'file-abc',
      name: 'rules.json',
      mime_type: 'application/json',
      size: 100,
    });
    expect(addErrorToast).not.toHaveBeenCalled();
  });

  it('maps an uppercase extension to its canonical mime type', async () => {
    const filesClient = makeFilesClient();

    const data = await uploadTextFile({
      file: makeFile('events.NDJSON', 100),
      filesClient: filesClient as never,
      addErrorToast: jest.fn(),
    });

    expect(filesClient.create).toHaveBeenCalledWith(
      expect.objectContaining({ mimeType: 'application/x-ndjson' })
    );
    expect(data?.mime_type).toBe('application/x-ndjson');
  });

  it('rejects an unsupported extension with a toast naming the supported types', async () => {
    const filesClient = makeFilesClient();
    const addErrorToast = jest.fn();

    const data = await uploadTextFile({
      file: makeFile('rules.csv', 100, 'text/csv'),
      filesClient: filesClient as never,
      addErrorToast,
    });

    expect(data).toBeUndefined();
    expect(filesClient.create).not.toHaveBeenCalled();
    expect(addErrorToast).toHaveBeenCalledTimes(1);
    const toastTitle = String(addErrorToast.mock.calls[0][0].title);
    expect(toastTitle).toContain('.json');
    expect(toastTitle).toContain('.yaml');
  });

  it('rejects a file above the size limit', async () => {
    const filesClient = makeFilesClient();
    const addErrorToast = jest.fn();

    const data = await uploadTextFile({
      file: makeFile('big.json', MAX_TEXT_FILE_BYTES + 1),
      filesClient: filesClient as never,
      addErrorToast,
    });

    expect(data).toBeUndefined();
    expect(filesClient.create).not.toHaveBeenCalled();
    expect(addErrorToast).toHaveBeenCalledTimes(1);
    expect(String(addErrorToast.mock.calls[0][0].title)).toMatch(/too large/i);
  });

  it('returns the data only once the upload completes', async () => {
    const uploadGate = Promise.withResolvers<void>();
    const filesClient = makeFilesClient({
      upload: jest.fn().mockReturnValue(uploadGate.promise),
    });

    let settled = false;
    const pending = uploadTextFile({
      file: makeFile('rules.yaml', 100),
      filesClient: filesClient as never,
      addErrorToast: jest.fn(),
    }).then((data) => {
      settled = true;
      return data;
    });

    await Promise.resolve();
    expect(settled).toBe(false);
    uploadGate.resolve();
    await expect(pending).resolves.toMatchObject({ mime_type: 'application/yaml' });
  });

  it('shows an error toast when the upload rejects for a non-abort reason', async () => {
    const filesClient = makeFilesClient({
      upload: jest.fn().mockRejectedValue(new Error('network error')),
    });
    const addErrorToast = jest.fn();

    const data = await uploadTextFile({
      file: makeFile('rules.json', 100),
      filesClient: filesClient as never,
      addErrorToast,
    });

    expect(data).toBeUndefined();
    expect(addErrorToast).toHaveBeenCalledTimes(1);
  });

  it('returns undefined without a toast when aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const filesClient = makeFilesClient({
      upload: jest.fn().mockRejectedValue(new DOMException('aborted', 'AbortError')),
    });
    const addErrorToast = jest.fn();

    const data = await uploadTextFile({
      file: makeFile('rules.json', 100),
      filesClient: filesClient as never,
      addErrorToast,
      abortSignal: controller.signal,
    });

    expect(data).toBeUndefined();
    expect(addErrorToast).not.toHaveBeenCalled();
  });
});
