/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FileServiceStart } from '@kbn/files-plugin/server';
import type { PageInputs } from '@kbn/workflows/spec/schema/triggers/page_trigger_schema';
import { getPageFileFields, resolvePageFiles, WORKFLOW_PAGE_FILE_KIND } from './page_files';

const ref = { spaceId: 'default', workflowId: 'wf-1', pageId: 'default' };

const inputs = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    attachment: { type: 'string', format: 'file' },
  },
} as PageInputs;

const fileJson = (overrides: Record<string, unknown> = {}) => ({
  id: 'file-1',
  name: 'report.pdf',
  mimeType: 'application/pdf',
  size: 42,
  status: 'READY',
  fileKind: WORKFLOW_PAGE_FILE_KIND,
  hash: { sha256: 'abc' },
  meta: { ...ref },
  ...overrides,
});

const fileService = (json: ReturnType<typeof fileJson> | undefined) =>
  ({
    getById: jest.fn(async () => {
      if (!json) {
        throw new Error('not found');
      }
      return { toJSON: () => json };
    }),
  }) as unknown as FileServiceStart;

describe('getPageFileFields', () => {
  it('returns the top-level string fields with format file', () => {
    expect(getPageFileFields(inputs)).toEqual(['attachment']);
    expect(getPageFileFields(undefined)).toEqual([]);
  });
});

describe('resolvePageFiles', () => {
  const values = { summary: 'hello', attachment: 'file-1' };

  it('replaces the token with the file details', async () => {
    await expect(
      resolvePageFiles({ fileService: fileService(fileJson()), ref, inputs, values })
    ).resolves.toEqual({
      success: true,
      data: {
        summary: 'hello',
        attachment: {
          id: 'file-1',
          name: 'report.pdf',
          mime_type: 'application/pdf',
          size: 42,
          sha256: 'abc',
          download_path: `/api/files/files/${WORKFLOW_PAGE_FILE_KIND}/file-1/blob`,
        },
      },
    });
  });

  it.each([
    ['another page', fileJson({ meta: { ...ref, pageId: 'other' } })],
    ['another workflow', fileJson({ meta: { ...ref, workflowId: 'wf-2' } })],
    ['another space', fileJson({ meta: { ...ref, spaceId: 'other' } })],
    ['another file kind', fileJson({ fileKind: 'other' })],
    ['an unfinished upload', fileJson({ status: 'UPLOADING' })],
    ['a missing file', undefined],
  ])('rejects the token of %s', async (_label, json) => {
    const result = await resolvePageFiles({ fileService: fileService(json), ref, inputs, values });
    expect(result).toEqual({
      success: false,
      issues: [{ path: ['attachment'], message: expect.any(String) }],
    });
  });

  it('leaves an empty file field alone', async () => {
    const service = fileService(fileJson());
    await expect(
      resolvePageFiles({ fileService: service, ref, inputs, values: { summary: 'x' } })
    ).resolves.toEqual({ success: true, data: { summary: 'x' } });
    expect(service.getById).not.toHaveBeenCalled();
  });
});
