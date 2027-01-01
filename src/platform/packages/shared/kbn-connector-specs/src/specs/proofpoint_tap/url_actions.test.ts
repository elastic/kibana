/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, httpError, issues, mockClient, parse, run } from './test_helpers';

const LINK = 'https://urldefense.proofpoint.com/v2/url?u=http-3A__example.com&d=x';

describe('Proofpoint TAP decodeUrl', () => {
  it('posts the links and returns every per-link result unchanged, failures included', async () => {
    const answer = {
      urls: [
        { encodedUrl: LINK, decodedUrl: 'http://example.com', success: true },
        { encodedUrl: 'not-a-link', success: false, error: 'invalid URL' },
      ],
    };
    mockClient.post.mockResolvedValue({ data: answer });

    const result = await run('decodeUrl', { urls: [LINK, ' not-a-link '] });

    expect(mockClient.post).toHaveBeenCalledWith(`${API}/v2/url/decode`, {
      urls: [LINK, 'not-a-link'],
    });
    expect(result).toEqual(answer);
  });

  it('accepts 1 to 100 links of up to 8192 characters', () => {
    expect(parse('decodeUrl', { urls: Array(100).fill(LINK) }).success).toBe(true);
    expect(parse('decodeUrl', { urls: Array(101).fill(LINK) }).success).toBe(false);
    expect(parse('decodeUrl', { urls: [] }).success).toBe(false);
    expect(parse('decodeUrl', { urls: ['x'.repeat(8192)] }).success).toBe(true);
    expect(parse('decodeUrl', { urls: ['x'.repeat(8193)] }).success).toBe(false);
    expect(parse('decodeUrl', { urls: ['  '] }).success).toBe(false);
    expect(issues('decodeUrl', {})).toHaveLength(1);
  });

  it('throws a 400 with its status', async () => {
    mockClient.post.mockRejectedValue(httpError(400));

    await expect(run('decodeUrl', { urls: [LINK] })).rejects.toMatchObject({
      response: { status: 400 },
    });
  });
});
