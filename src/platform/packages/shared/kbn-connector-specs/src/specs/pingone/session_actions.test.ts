/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { httpError, mockClient, run, USER_API, USER_ID } from './test_helpers';

const sessions = {
  _embedded: {
    sessions: [
      { id: 's-1', createdAt: '2026-11-01T00:00:00Z', _links: { self: {} } },
      { id: 's-2', createdAt: '2026-11-02T00:00:00Z' },
    ],
  },
};

describe('session actions', () => {
  it('listUserSessions returns the sessions without links', async () => {
    mockClient.get.mockResolvedValueOnce({ data: sessions });
    const result = await run('listUserSessions', { userId: USER_ID });
    expect(mockClient.get.mock.calls[0][0]).toBe(`${USER_API}/sessions`);
    expect(result).toEqual({
      userId: USER_ID,
      count: 2,
      sessions: [
        { id: 's-1', createdAt: '2026-11-01T00:00:00Z' },
        { id: 's-2', createdAt: '2026-11-02T00:00:00Z' },
      ],
    });
  });

  it('listUserSessions throws when the user is not found', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(404));
    await expect(run('listUserSessions', { userId: USER_ID })).rejects.toThrow('status code 404');
  });

  it('revokeUserSessions lists the sessions and deletes each one', async () => {
    mockClient.get.mockResolvedValueOnce({ data: sessions });
    mockClient.delete.mockResolvedValue({ status: 204 });
    const result = await run('revokeUserSessions', { userId: USER_ID });
    expect(mockClient.delete.mock.calls.map(([url]) => url)).toEqual([
      `${USER_API}/sessions/s-1`,
      `${USER_API}/sessions/s-2`,
    ]);
    expect(result).toEqual({
      userId: USER_ID,
      sessionsFound: 2,
      deletedCount: 2,
      deletedSessionIds: ['s-1', 's-2'],
    });
  });

  it('revokeUserSessions succeeds with 0 for a user without sessions', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { _embedded: { sessions: [] } } });
    const result = await run('revokeUserSessions', { userId: USER_ID });
    expect(result).toMatchObject({ sessionsFound: 0, deletedCount: 0 });
    expect(mockClient.delete).not.toHaveBeenCalled();
  });

  it('revokeUserSessions throws when a delete fails and stops there', async () => {
    mockClient.get.mockResolvedValueOnce({ data: sessions });
    mockClient.delete.mockRejectedValueOnce(httpError(404));
    await expect(run('revokeUserSessions', { userId: USER_ID })).rejects.toThrow('status code 404');
    expect(mockClient.delete).toHaveBeenCalledTimes(1);
  });
});
