/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { communityOf, hashType, pageOf, send, withoutUploadUrl } from './client';
import { ctx, httpError, mockClient, ok, SHA256 } from './test_helpers';

const GET = { method: 'GET', url: 'https://api.polyswarm.network/v3/x' };

describe('client helpers', () => {
  it('reads has_more and the offset of a page', () => {
    expect(pageOf({ has_more: true, offset: 'next' })).toEqual({ hasMore: true, offset: 'next' });
    expect(pageOf({ result: [] })).toEqual({ hasMore: false, offset: null });
  });

  it('derives the hash type from the length and the community from input, then config', () => {
    expect(['a'.repeat(32), 'a'.repeat(40), SHA256].map(hashType)).toEqual([
      'md5',
      'sha1',
      'sha256',
    ]);
    const withConfig = (config?: Record<string, unknown>) =>
      ({ config }) as unknown as ActionContext;
    expect(communityOf(withConfig({ community: 'private' }))).toBe('private');
    expect(communityOf(withConfig({ community: 'private' }), 'default')).toBe('default');
    // The connector setting is required and has no default, so nothing falls back to the public one.
    expect(communityOf(withConfig())).toBeUndefined();
  });

  it('drops the upload link from a vendor object', () => {
    expect(withoutUploadUrl({ id: '1', upload_url: 'https://s3/x' })).toEqual({ id: '1' });
    expect(withoutUploadUrl(null)).toBeNull();
  });
});

describe('send', () => {
  it('returns the answer as PolySwarm sends it, and an empty body as an empty object', async () => {
    const answer = ok([1], { has_more: true });
    mockClient.request.mockResolvedValueOnce(answer).mockResolvedValueOnce({ data: '' });
    await expect(send(ctx, GET)).resolves.toBe(answer.data);
    await expect(send(ctx, GET)).resolves.toEqual({});
  });

  it.each([
    [{ errors: 'The id is wrong.\n  Try again' }, 'The id is wrong. Try again'],
    [{ errors: { code: 'X', message: 'Bad rule' }, message: 'ignored' }, 'Bad rule'],
    [{ message: 'Only a message' }, 'Only a message'],
    [
      { errors: { code: 'AMBIGUOUS_HASH', sha256s: [SHA256] } },
      `{"code":"AMBIGUOUS_HASH","sha256s":["${SHA256}"]}`,
    ],
    [{ errors: 'see https://s3.example.com/k?X-Amz-Signature=abc now' }, 'see now'],
    [{ errors: 'y'.repeat(1001) }, 'y'.repeat(1000)],
  ])('rethrows the original error with the text PolySwarm sent %#', async (data, text) => {
    const error = httpError(400, data);
    mockClient.request.mockRejectedValueOnce(error);
    await expect(send(ctx, GET)).rejects.toBe(error);
    expect(error.message).toBe(`Request failed with status code 400: ${text}`);
    expect(error.response.status).toBe(400);
  });

  it.each([
    [400, '<html>'],
    [401, { errors: 'Unauthorized' }],
    [403, { errors: 'Forbidden' }],
    [429, { errors: 'slow down' }],
    [500, { errors: 'boom' }],
  ])('rethrows a %i unchanged', async (status, data) => {
    const error = httpError(status, data);
    mockClient.request.mockRejectedValueOnce(error);
    await expect(send(ctx, GET)).rejects.toBe(error);
    expect(error.message).toBe(`Request failed with status code ${status}`);
  });

  it('rethrows an error without a response unchanged', async () => {
    const error = new Error('maxContentLength size of 1048576 exceeded');
    mockClient.request.mockRejectedValueOnce(error);
    await expect(send(ctx, GET)).rejects.toBe(error);
    expect(error.message).toBe('maxContentLength size of 1048576 exceeded');
  });
});
