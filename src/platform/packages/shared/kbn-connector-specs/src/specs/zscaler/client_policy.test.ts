/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AuthTypeDef } from '../../connector_spec';
import { Zscaler } from './zscaler';
import { API, httpError, mockClient, run } from './test_helpers';

const WRITES: Array<[string, 'post' | 'put', Record<string, unknown>]> = [
  ['blockUrl', 'post', { urls: ['a.example.com'] }],
  ['activateChanges', 'post', {}],
  ['addUrlToCategory', 'put', { categoryId: 'CUSTOM_01', configuredName: 'x', urls: ['a.com'] }],
];

describe('shared HTTP behaviour and edge cases', () => {
  it.each([400, 401, 403, 404, 409, 429, 500, 502, 503, 504])(
    'a %s is thrown after one request, for a read and for every kind of write',
    async (status) => {
      mockClient.get.mockRejectedValue(httpError(status));
      mockClient.post.mockRejectedValue(httpError(status));
      mockClient.put.mockRejectedValue(httpError(status));
      const message = `status code ${status}`;
      await expect(run('getActivationStatus', {})).rejects.toThrow(message);
      for (const [name, , input] of WRITES) {
        await expect(run(name, input)).rejects.toThrow(message);
      }
      await expect(run('allowUrl', { urls: ['a.com'] })).rejects.toThrow(message);
      expect(mockClient.get).toHaveBeenCalledTimes(2); // the status read and the allowlist read
      expect(mockClient.post).toHaveBeenCalledTimes(2);
      expect(mockClient.put).toHaveBeenCalledTimes(1); // only addUrlToCategory; allowUrl stopped at its read
    }
  );

  it('sends no credential or rate-limit handling of its own', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { status: 'ACTIVE' }, headers: {} });
    await run('getActivationStatus', {});
    expect(mockClient.get.mock.calls[0]).toEqual([`${API}/status`]);
  });

  it('leaves the token to the framework client', async () => {
    const auth = Zscaler.auth?.types[0] as AuthTypeDef;
    expect(auth).toMatchObject({ type: 'oauth_client_credentials' });
    mockClient.post.mockResolvedValueOnce({ data: { status: 'ACTIVE' } });
    await run('activateChanges', {});
    expect(mockClient.post.mock.calls[0]).toEqual([`${API}/status/activate`, {}]);
  });

  it.each(WRITES)('%s throws the 409 once and does not retry', async (name, method, input) => {
    mockClient[method].mockRejectedValueOnce(httpError(409, { code: 'EDIT_LOCK_NOT_AVAILABLE' }));
    await expect(run(name, input)).rejects.toMatchObject({
      response: { status: 409, data: { code: 'EDIT_LOCK_NOT_AVAILABLE' } },
    });
    expect(mockClient[method]).toHaveBeenCalledTimes(1);
  });

  it('saves the list as it was read and never saves after a failed read', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { whitelistUrls: ['a.com'] } });
    mockClient.put.mockResolvedValueOnce({ data: { whitelistUrls: ['a.com', 'b.com'] } });
    await run('allowUrl', { urls: ['b.com'] });
    // An entry another administrator added after this read is not in the body: the save replaces it.
    expect(mockClient.put).toHaveBeenCalledWith(`${API}/security`, {
      whitelistUrls: ['a.com', 'b.com'],
    });
    mockClient.put.mockClear();
    mockClient.get.mockRejectedValueOnce(httpError(500));
    await expect(run('allowUrl', { urls: ['c.com'] })).rejects.toThrow('status code 500');
    expect(mockClient.put).not.toHaveBeenCalled();
  });

  it('only activateChanges publishes; every edit leaves the activation call out', async () => {
    mockClient.post.mockResolvedValue({ data: {} });
    mockClient.put.mockResolvedValue({ data: {} });
    mockClient.get.mockResolvedValue({ data: { whitelistUrls: [] } });
    await run('blockUrl', { urls: ['a.example.com'] });
    await run('allowUrl', { urls: ['a.com'] });
    await run('addUrlToCategory', WRITES[2][2]);
    const urls = [...mockClient.post.mock.calls, ...mockClient.put.mock.calls].map(([url]) => url);
    expect(urls).toHaveLength(3);
    expect(urls.some((url) => String(url).endsWith('/status/activate'))).toBe(false);
    await run('activateChanges', {});
    expect(mockClient.post).toHaveBeenLastCalledWith(`${API}/status/activate`, {});
  });

  it('a read works and every POST and PUT 403 is thrown', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { status: 'ACTIVE' } });
    mockClient.post.mockRejectedValue(httpError(403, { code: 'STATE_READONLY' }));
    mockClient.put.mockRejectedValue(httpError(403, { code: 'STATE_READONLY' }));
    expect(await run('getActivationStatus', {})).toEqual({ status: 'ACTIVE' });
    for (const [name, , input] of WRITES) {
      await expect(run(name, input)).rejects.toMatchObject({ response: { status: 403 } });
    }
    mockClient.get.mockResolvedValueOnce({ data: { whitelistUrls: [] } });
    await expect(run('allowUrl', { urls: ['a.com'] })).rejects.toMatchObject({
      response: { status: 403 },
    });
  });
});
