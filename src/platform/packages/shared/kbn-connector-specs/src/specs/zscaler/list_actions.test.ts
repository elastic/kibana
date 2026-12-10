/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Zscaler } from './zscaler';
import { API, httpError, mockClient, run } from './test_helpers';

const EDIT_LOCK = {
  message: 'Request failed with status code 409',
  response: { status: 409, data: { code: 'EDIT_LOCK_NOT_AVAILABLE' } },
};

describe('denylist actions', () => {
  it.each([
    ['blockUrl', 'urls', 'ADD_TO_LIST'],
    ['unblockUrl', 'urls', 'REMOVE_FROM_LIST'],
    ['blockIp', 'ips', 'ADD_TO_LIST'],
    ['unblockIp', 'ips', 'REMOVE_FROM_LIST'],
  ])('%s posts the entries with action %s', async (name, field, action) => {
    mockClient.post.mockResolvedValueOnce({ data: { blacklistUrls: ['a.example.com'] } });
    const result = await run(name, { [field]: [' a.example.com ', '203.0.113.10'] });
    expect(mockClient.post).toHaveBeenCalledWith(
      `${API}/security/advanced/blacklistUrls`,
      { blacklistUrls: ['a.example.com', '203.0.113.10'] },
      { params: { action } }
    );
    expect(result).toEqual({ blacklistUrls: ['a.example.com'] });
  });

  it('blockUrl throws the error of a refused change (edit lock)', async () => {
    mockClient.post.mockRejectedValueOnce(httpError(409, { code: 'EDIT_LOCK_NOT_AVAILABLE' }));
    await expect(run('blockUrl', { urls: ['a.example.com'] })).rejects.toMatchObject(EDIT_LOCK);
  });

  it('rejects an empty list, a blank entry and an entry over 1,024 characters', () => {
    const schema = Zscaler.actions.blockUrl.input;
    expect(schema.safeParse({ urls: [] }).success).toBe(false);
    expect(schema.safeParse({ urls: ['  '] }).success).toBe(false);
    expect(schema.safeParse({ urls: ['a'.repeat(1025)] }).success).toBe(false);
    expect(schema.safeParse({ urls: ['a'.repeat(1024)] }).success).toBe(true);
    expect(schema.safeParse({ urls: ['a.example.com'], extra: true }).success).toBe(false);
  });

  it('getDenylist returns the list, empty when ZIA leaves it out', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { blacklistUrls: ['a.example.com'] } });
    expect(await run('getDenylist', {})).toEqual({ blacklistUrls: ['a.example.com'] });
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/security/advanced`);
    mockClient.get.mockResolvedValueOnce({ data: {} });
    expect(await run('getDenylist', {})).toEqual({ blacklistUrls: [] });
  });
});

describe('allowlist actions', () => {
  it('allowUrl saves the current list plus the new entries', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { whitelistUrls: ['a.com', 'b.com'] } });
    mockClient.put.mockResolvedValueOnce({ data: { whitelistUrls: ['a.com', 'b.com', 'c.com'] } });
    const result = await run('allowUrl', { urls: ['b.com', 'c.com', 'c.com'] });
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/security`);
    expect(mockClient.put).toHaveBeenCalledWith(`${API}/security`, {
      whitelistUrls: ['a.com', 'b.com', 'c.com'],
    });
    expect(result).toEqual({
      changed: true,
      added: ['c.com'],
      alreadyAllowed: ['b.com'],
      whitelistUrls: ['a.com', 'b.com', 'c.com'],
    });
  });

  it('allowUrl saves nothing when every entry is already allowed', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { whitelistUrls: ['a.com'] } });
    const result = await run('allowUrl', { urls: ['a.com'] });
    expect(mockClient.put).not.toHaveBeenCalled();
    expect(result).toEqual({
      changed: false,
      added: [],
      alreadyAllowed: ['a.com'],
      whitelistUrls: ['a.com'],
    });
  });

  it('allowUrl starts from an empty list when ZIA has none', async () => {
    mockClient.get.mockResolvedValueOnce({ data: {} });
    mockClient.put.mockResolvedValueOnce({ data: {} });
    const result = await run('allowUrl', { urls: ['a.com'] });
    expect(mockClient.put).toHaveBeenCalledWith(`${API}/security`, { whitelistUrls: ['a.com'] });
    expect(result).toMatchObject({ changed: true, whitelistUrls: ['a.com'] });
  });

  it('allowUrl never saves when ZIA answers the read with something that is not an object', async () => {
    mockClient.get.mockResolvedValueOnce({ data: '<html></html>' });
    await expect(run('allowUrl', { urls: ['a.com'] })).rejects.toThrow('unexpected answer');
    expect(mockClient.put).not.toHaveBeenCalled();
  });

  it('allowUrl never saves when the read fails', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(403));
    await expect(run('allowUrl', { urls: ['a.com'] })).rejects.toThrow('status code 403');
    expect(mockClient.put).not.toHaveBeenCalled();
  });

  it('removeAllowedUrl saves the list without the entries and lists the unknown ones', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { whitelistUrls: ['a.com', 'b.com'] } });
    mockClient.put.mockResolvedValueOnce({ data: { whitelistUrls: [] } });
    const result = await run('removeAllowedUrl', { urls: ['a.com', 'b.com', 'x.com'] });
    expect(mockClient.put).toHaveBeenCalledWith(`${API}/security`, { whitelistUrls: [] });
    expect(result).toEqual({
      changed: true,
      removed: ['a.com', 'b.com'],
      notFound: ['x.com'],
      whitelistUrls: [],
    });
  });

  it('removeAllowedUrl saves nothing when no entry is on the list', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { whitelistUrls: ['a.com'] } });
    const result = await run('removeAllowedUrl', { urls: ['x.com'] });
    expect(mockClient.put).not.toHaveBeenCalled();
    expect(result).toEqual({
      changed: false,
      removed: [],
      notFound: ['x.com'],
      whitelistUrls: ['a.com'],
    });
  });

  it('removeAllowedUrl throws the error of a failed save', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { whitelistUrls: ['a.com'] } });
    mockClient.put.mockRejectedValueOnce(httpError(409, { code: 'EDIT_LOCK_NOT_AVAILABLE' }));
    await expect(run('removeAllowedUrl', { urls: ['a.com'] })).rejects.toMatchObject(EDIT_LOCK);
  });

  it('getAllowlist returns the whitelistUrls of the security policy, empty when ZIA leaves it out', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { whitelistUrls: ['a.com'], other: 1 } });
    expect(await run('getAllowlist', {})).toEqual({ whitelistUrls: ['a.com'] });
    mockClient.get.mockResolvedValueOnce({ data: {} });
    expect(await run('getAllowlist', {})).toEqual({ whitelistUrls: [] });
  });

  it('removeAllowedUrl saves nothing when the allowlist is empty', async () => {
    mockClient.get.mockResolvedValueOnce({ data: {} });
    const result = await run('removeAllowedUrl', { urls: ['a.com'] });
    expect(mockClient.put).not.toHaveBeenCalled();
    expect(result).toEqual({ changed: false, removed: [], notFound: ['a.com'], whitelistUrls: [] });
  });
});
