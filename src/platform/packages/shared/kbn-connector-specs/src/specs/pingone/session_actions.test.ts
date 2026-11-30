/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  dropLinks,
  httpError,
  ok,
  request,
  resetMocksAroundEachTest,
  run,
  sent,
  USER_API,
  USER_ID,
  vendorError,
} from './test_helpers';

resetMocksAroundEachTest();

const S1 = 'aa11bb22-cc33-4d44-8e55-ff6677889900';
const S2 = 'bb22cc33-dd44-4e55-8f66-00778899aabb';
const S3 = 'cc33dd44-ee55-4f66-8a77-1188990011cc';
const session = (id: string) => ({
  _links: { self: { href: `${USER_API}/sessions/${id}` } },
  id,
  createdAt: '2026-11-25T09:00:00.000Z',
  activeAt: '2026-11-25T09:30:00.000Z',
  lastSignOn: { at: '2026-11-25T09:00:00.000Z', remoteIp: '203.0.113.7' },
  browser: { name: 'Firefox' },
});
const sessionsPage = (...ids: string[]) => ok({ _embedded: { sessions: ids.map(session) } });

const MALFORMED_LISTS: Array<[string, unknown]> = [
  ['an HTML page', '<html>maintenance</html>'],
  ['an empty object', {}],
  ['a body with a count but no list', { count: 2 }],
  ['a body with _embedded but no sessions', { _embedded: {} }],
  ['a session list that is not an array', { _embedded: { sessions: 'none' } }],
  ['a session list holding a non-object entry', { _embedded: { sessions: [session(S1), 'x'] } }],
  ['a session list holding null', { _embedded: { sessions: [null] } }],
];

describe('listUserSessions', () => {
  it('returns the sessions without their links', async () => {
    request.mockResolvedValueOnce(sessionsPage(S1, S2));
    const result = await run('listUserSessions', { userId: USER_ID });
    expect(sent()).toMatchObject({ method: 'GET', url: `${USER_API}/sessions` });
    expect(result).toEqual({
      userId: USER_ID,
      count: 2,
      sessions: [S1, S2].map((id) => dropLinks(session(id))),
    });
  });

  it('returns an empty list for a user without sessions', async () => {
    request.mockResolvedValueOnce(ok({ _embedded: { sessions: [] } }));
    await expect(run('listUserSessions', { userId: USER_ID })).resolves.toEqual({
      userId: USER_ID,
      count: 0,
      sessions: [],
    });
  });

  it.each([
    ['count 0', { count: 0 }],
    ['size 0', { size: 0 }],
  ])('reads an answer without a session list as empty when it says %s', async (_name, body) => {
    request.mockResolvedValueOnce(ok(body));
    await expect(run('listUserSessions', { userId: USER_ID })).resolves.toEqual({
      userId: USER_ID,
      count: 0,
      sessions: [],
    });
  });

  it.each(MALFORMED_LISTS)('fails when the answer is %s', async (_name, body) => {
    request.mockResolvedValueOnce(ok(body));
    await expect(run('listUserSessions', { userId: USER_ID })).rejects.toThrow(
      'PingOne answered listUserSessions with something that is not a list of sessions'
    );
  });
});

describe('revokeUserSessions', () => {
  it.each(MALFORMED_LISTS)(
    'fails and deletes nothing when the session list is %s',
    async (_name, body) => {
      request.mockResolvedValueOnce(ok(body));
      await expect(run('revokeUserSessions', { userId: USER_ID })).rejects.toThrow(
        'PingOne answered revokeUserSessions with something that is not a list of sessions; no session was ended'
      );
      expect(request).toHaveBeenCalledTimes(1);
    }
  );

  it('lists the sessions and deletes each one in list order', async () => {
    request
      .mockResolvedValueOnce(sessionsPage(S1, S2))
      .mockResolvedValueOnce(ok('', 204))
      .mockResolvedValueOnce(ok('', 204));
    await expect(run('revokeUserSessions', { userId: USER_ID })).resolves.toEqual({
      userId: USER_ID,
      sessionsFound: 2,
      deletedCount: 2,
      deletedSessionIds: [S1, S2],
      alreadyGoneSessionIds: [],
    });
    expect(request).toHaveBeenCalledTimes(3);
    expect(sent(0)).toMatchObject({ method: 'GET', url: `${USER_API}/sessions` });
    expect(sent(1)).toMatchObject({ method: 'DELETE', url: `${USER_API}/sessions/${S1}` });
    expect(sent(2)).toMatchObject({ method: 'DELETE', url: `${USER_API}/sessions/${S2}` });
  });

  it('succeeds with zero and sends no delete when the user has no sessions', async () => {
    request.mockResolvedValueOnce(ok({ _embedded: { sessions: [] } }));
    await expect(run('revokeUserSessions', { userId: USER_ID })).resolves.toEqual({
      userId: USER_ID,
      sessionsFound: 0,
      deletedCount: 0,
      deletedSessionIds: [],
      alreadyGoneSessionIds: [],
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('counts a session that ended between the list and the delete as already gone', async () => {
    request
      .mockResolvedValueOnce(sessionsPage(S1, S2))
      .mockRejectedValueOnce(httpError(404, vendorError('NOT_FOUND', 'No session.')))
      .mockResolvedValueOnce(ok('', 204));
    await expect(run('revokeUserSessions', { userId: USER_ID })).resolves.toMatchObject({
      sessionsFound: 2,
      deletedCount: 1,
      deletedSessionIds: [S2],
      alreadyGoneSessionIds: [S1],
    });
  });

  it('succeeds when every listed session is already gone', async () => {
    request
      .mockResolvedValueOnce(sessionsPage(S1, S2))
      .mockRejectedValueOnce(httpError(404, vendorError('NOT_FOUND', 'No session.')))
      .mockRejectedValueOnce(httpError(404, vendorError('NOT_FOUND', 'No session.')));
    await expect(run('revokeUserSessions', { userId: USER_ID })).resolves.toMatchObject({
      deletedCount: 0,
      alreadyGoneSessionIds: [S1, S2],
    });
  });

  it('fails for an unknown user without deleting anything', async () => {
    request.mockRejectedValueOnce(httpError(404, vendorError('NOT_FOUND', 'Unable to find user.')));
    await expect(run('revokeUserSessions', { userId: USER_ID })).rejects.toThrow(
      `PingOne could not find user ${USER_ID}`
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('stops at the first other error and lists what was ended and what was not tried', async () => {
    request
      .mockResolvedValueOnce(sessionsPage(S1, S2, S3))
      .mockResolvedValueOnce(ok('', 204))
      .mockRejectedValueOnce(httpError(500, vendorError('UNEXPECTED_ERROR', 'boom')));
    const error = await run('revokeUserSessions', { userId: USER_ID }).catch((e) => e);
    expect(request).toHaveBeenCalledTimes(3);
    expect(error.message).toContain(
      `Ending session ${S2} failed: PingOne revokeUserSessions failed (500)`
    );
    expect(error.message).toContain('The change may already have been applied');
    expect(error.message).toContain(
      `Sessions ended before the failure: ${S1}; already gone: none; not tried: ${S3}.`
    );
    expect(error.response.status).toBe(500);
  });

  it('fails with PingOne error text when the session list is refused, deleting nothing', async () => {
    request.mockRejectedValueOnce(httpError(403, vendorError('ACCESS_FAILED', 'No read access.')));
    const error = await run('revokeUserSessions', { userId: USER_ID }).catch((e) => e);
    expect(error.message).toContain('(403): ACCESS_FAILED No read access.');
    expect(error.message).not.toContain('could not find');
    expect(error.response.status).toBe(403);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('names both permissions when the delete is refused', async () => {
    request
      .mockResolvedValueOnce(sessionsPage(S1))
      .mockRejectedValueOnce(httpError(403, vendorError('ACCESS_FAILED', 'No access.')));
    await expect(run('revokeUserSessions', { userId: USER_ID })).rejects.toThrow(
      'needs authn:read:sessions and authn:delete:sessions'
    );
  });

  it.each([['../x'], [''], [42], ['a/b']])(
    'deletes nothing when PingOne lists a session id it cannot use (%p)',
    async (badId) => {
      request.mockResolvedValueOnce(ok({ _embedded: { sessions: [{ id: S1 }, { id: badId }] } }));
      await expect(run('revokeUserSessions', { userId: USER_ID })).rejects.toThrow(
        'returned a session without a usable id'
      );
      expect(request).toHaveBeenCalledTimes(1);
    }
  );
});
