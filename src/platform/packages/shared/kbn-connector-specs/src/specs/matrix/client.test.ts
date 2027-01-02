/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { confirmedId, matrixRequest } from './client';
import { API_URL, httpError, mockCtx } from './test_helpers';

const read = { method: 'GET', path: '/v3/account/whoami' } as const;

describe('matrixRequest', () => {
  it.each([
    ['https://matrix.example.com', 'https://matrix.example.com/_matrix/client'],
    ['https://matrix.example.com/', 'https://matrix.example.com/_matrix/client'],
    ['https://matrix.example.com:8448//', 'https://matrix.example.com:8448/_matrix/client'],
    ['https://example.com/matrix/', 'https://example.com/matrix/_matrix/client'],
  ])('calls the client API of %s', async (homeserverUrl, apiUrl) => {
    const request = jest.fn().mockResolvedValue({ status: 200, data: {} });
    await matrixRequest(mockCtx(request, homeserverUrl), read);
    expect(request.mock.calls[0][0].url).toBe(`${apiUrl}/v3/account/whoami`);
  });

  it('sends one request and returns the body of the answer', async () => {
    const request = jest.fn().mockResolvedValue({ status: 200, data: { limited: false } });
    const params = { limit: 1 };
    const data = { search_term: 'ali' };
    await expect(
      matrixRequest(mockCtx(request), {
        method: 'POST',
        path: '/v3/user_directory/search',
        params,
        data,
      })
    ).resolves.toEqual({ limited: false });
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'POST',
          url: `${API_URL}/v3/user_directory/search`,
          params,
          data,
        },
      ],
    ]);
  });

  // The bodies are the answers of Synapse 1.167.1.
  it.each([
    [
      401,
      { errcode: 'M_UNKNOWN_TOKEN', error: 'Invalid access token passed.', soft_logout: false },
      ': Invalid access token passed. (M_UNKNOWN_TOKEN)',
    ],
    [
      403,
      { errcode: 'M_FORBIDDEN', error: 'You cannot kick user @bob:matrix.test.' },
      ': You cannot kick user @bob:matrix.test. (M_FORBIDDEN)',
    ],
    [
      429,
      { errcode: 'M_LIMIT_EXCEEDED', error: 'Too Many Requests', retry_after_ms: 4709 },
      ': Too Many Requests (M_LIMIT_EXCEEDED)',
    ],
    [502, '<html>Bad gateway</html>', ''],
    [502, '', ''],
    [502, null, ''],
  ])('rethrows the same %s error with the text of Matrix', async (status, data, suffix) => {
    const error = httpError(status, data);
    const request = jest.fn().mockRejectedValue(error);
    await expect(matrixRequest(mockCtx(request), read)).rejects.toBe(error);
    expect(error.message).toBe(`Request failed with status code ${status}${suffix}`);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('rethrows an error without a response unchanged', async () => {
    const error = new Error('connect ECONNREFUSED');
    await expect(matrixRequest(mockCtx(jest.fn().mockRejectedValue(error)), read)).rejects.toBe(
      error
    );
    expect(error.message).toBe('connect ECONNREFUSED');
  });

  it.each([['<html><body>Sign in</body></html>'], [''], [[]]])(
    'refuses the answer %j, which is not a JSON object',
    async (data) => {
      const request = jest.fn().mockResolvedValue({ status: 200, data });
      await expect(matrixRequest(mockCtx(request), read)).rejects.toThrow(
        'The answer does not come from a Matrix server. Check that the homeserver URL points at the homeserver and not at a portal or a proxy.'
      );
    }
  );
});

describe('confirmedId', () => {
  it('returns the ID that Matrix sent', () => {
    expect(confirmedId('$IQh36ZlXMNa3Di18_vvBNFhIG3kE5lmrDjyhQ1cgFUs')).toBe(
      '$IQh36ZlXMNa3Di18_vvBNFhIG3kE5lmrDjyhQ1cgFUs'
    );
  });

  it('fails when the answer has no ID', () => {
    expect(() => confirmedId(undefined)).toThrow(
      'Matrix returned no ID, so the change is not confirmed.'
    );
  });
});
