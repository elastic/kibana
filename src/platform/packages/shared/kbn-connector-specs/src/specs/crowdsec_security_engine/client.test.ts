/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { crowdSecRequest } from './client';
import type { CrowdSecRequest } from './client';
import { httpError, LOGIN, mockClient, mockCtx, ORIGIN, TOKEN } from './test_helpers';

const READ = { method: 'GET', path: '/allowlists' } as const;

describe('crowdSecRequest', () => {
  it('signs in with the machine account and sends the token', async () => {
    mockClient.request.mockResolvedValueOnce({ status: 200, data: [] });
    await expect(crowdSecRequest(mockCtx(), READ)).resolves.toEqual([]);
    expect(mockClient.post.mock.calls).toEqual([
      [
        `${ORIGIN}/v1/watchers/login`,
        { machine_id: 'kibana', password: 'secret' },
        { maxRedirects: 0 },
      ],
    ]);
    expect(mockClient.request.mock.calls).toEqual([
      [
        {
          method: 'GET',
          url: `${ORIGIN}/v1/allowlists`,
          headers: { Authorization: `Bearer ${TOKEN}` },
          maxRedirects: 0,
        },
      ],
    ]);
  });

  it('removes the basic authentication, which axios would send instead of the token', async () => {
    mockClient.request.mockImplementationOnce(async () => {
      expect(mockClient.defaults.auth).toBeUndefined();
      return { status: 200, data: [] };
    });
    await crowdSecRequest(mockCtx(), READ);
    expect(mockClient.request).toHaveBeenCalledTimes(1);
  });

  it.each([
    'https://crowdsec.example.com:8080/',
    'https://crowdsec.example.com:8080/v1/alerts?limit=1',
  ])('keeps only the origin of %s', async (url) => {
    mockClient.request.mockResolvedValueOnce({ status: 200, data: [] });
    await crowdSecRequest({ ...mockCtx(), config: { url } }, READ);
    expect(mockClient.post.mock.calls[0][0]).toBe(`${ORIGIN}/v1/watchers/login`);
    expect(mockClient.request.mock.calls[0][0].url).toBe(`${ORIGIN}/v1/allowlists`);
  });

  it('cannot be asked to lift blocks without a filter', () => {
    // A type that let such a request through would make this assignment fail to compile.
    const allowsNoFilter: { method: 'DELETE'; path: string } extends CrowdSecRequest
      ? true
      : false = false;
    expect(allowsNoFilter).toBe(false);
  });

  it.each([
    [401, { code: 401, message: 'signature is invalid' }, ': signature is invalid'],
    [404, { message: 'object not found' }, ': object not found'],
    [404, '', ''],
    [502, '<html>Bad gateway</html>', ''],
  ])('keeps the %s error and adds the message of CrowdSec', async (status, data, suffix) => {
    const error = httpError(status, data);
    mockClient.request.mockRejectedValueOnce(error);
    await expect(crowdSecRequest(mockCtx(), READ)).rejects.toBe(error);
    expect(error.message).toBe(`Request failed with status code ${status}${suffix}`);
    expect(mockClient.request).toHaveBeenCalledTimes(1);
  });

  it.each(['<html>Sign in</html>', '', null])('refuses the answer %j', async (data) => {
    mockClient.request.mockResolvedValueOnce({ status: 200, data });
    await expect(crowdSecRequest(mockCtx(), READ)).rejects.toThrow(
      'CrowdSec did not return an API response'
    );
  });

  it('stops when the sign-in is refused', async () => {
    mockClient.post.mockRejectedValueOnce(
      httpError(401, { code: 401, message: 'incorrect Username or Password' })
    );
    await expect(crowdSecRequest(mockCtx(), READ)).rejects.toThrow(
      'Request failed with status code 401: incorrect Username or Password'
    );
    expect(mockClient.post).toHaveBeenCalledTimes(1);
    expect(mockClient.request).not.toHaveBeenCalled();
  });

  describe('with the session cache of the connector', () => {
    const sessionCache = { get: jest.fn(), set: jest.fn(), delete: jest.fn() };

    it('signs in when no token is cached and keeps the token for 55 minutes', async () => {
      sessionCache.get.mockResolvedValueOnce(null);
      mockClient.request.mockResolvedValueOnce({ status: 200, data: [] });
      await crowdSecRequest(mockCtx(sessionCache), READ);
      expect(mockClient.post).toHaveBeenCalledTimes(1);
      expect(sessionCache.set.mock.calls).toEqual([[TOKEN, { expiresInSec: 3300 }]]);
    });

    it('uses the cached token without signing in', async () => {
      sessionCache.get.mockResolvedValueOnce('CACHED');
      mockClient.request.mockResolvedValueOnce({ status: 200, data: [] });
      await crowdSecRequest(mockCtx(sessionCache), READ);
      expect(mockClient.post).not.toHaveBeenCalled();
      expect(mockClient.request.mock.calls[0][0].headers).toEqual({
        Authorization: 'Bearer CACHED',
      });
      expect(sessionCache.set).not.toHaveBeenCalled();
    });

    it('drops the token that CrowdSec refuses, without a retry', async () => {
      sessionCache.get.mockResolvedValueOnce('CACHED');
      mockClient.request.mockRejectedValueOnce(
        httpError(401, { code: 401, message: 'signature is invalid' })
      );
      await expect(crowdSecRequest(mockCtx(sessionCache), READ)).rejects.toThrow(
        'signature is invalid'
      );
      expect(sessionCache.delete.mock.calls).toEqual([['CACHED']]);
      expect(mockClient.request).toHaveBeenCalledTimes(1);
      expect(mockClient.post).not.toHaveBeenCalled();
    });

    it('keeps the token on another error', async () => {
      sessionCache.get.mockResolvedValueOnce('CACHED');
      mockClient.request.mockRejectedValueOnce(httpError(404, { message: 'object not found' }));
      await expect(crowdSecRequest(mockCtx(sessionCache), READ)).rejects.toThrow('404');
      expect(sessionCache.delete).not.toHaveBeenCalled();
    });

    it.each([
      ['a page', '<html>Sign in</html>'],
      ['no token', { ...LOGIN, token: undefined }],
    ])('caches nothing when the sign-in returns %s', async (_label, data) => {
      sessionCache.get.mockResolvedValueOnce(null);
      mockClient.post.mockResolvedValueOnce({ status: 200, data });
      await expect(crowdSecRequest(mockCtx(sessionCache), READ)).rejects.toThrow(
        'CrowdSec did not return an API response'
      );
      expect(sessionCache.set).not.toHaveBeenCalled();
      expect(mockClient.request).not.toHaveBeenCalled();
    });
  });
});
