/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  DEVICE_ID,
  GROUP_ID,
  httpError,
  ok,
  request,
  resetMocksAroundEachTest,
  run,
  USER_API,
  USER_ID,
  vendorError,
} from './test_helpers';

resetMocksAroundEachTest();

const MAYBE_APPLIED = 'The change may already have been applied';

/** An axios error that never got an answer, such as a cut connection or a timeout. */
const noAnswer = (code: string, message: string) =>
  Object.assign(new Error(message), { isAxiosError: true, code });

const serverFault = () => httpError(503, vendorError('UNEXPECTED_ERROR', 'unavailable'));

const sessionsPage = (...ids: string[]) =>
  ok({ _embedded: { sessions: ids.map((id) => ({ id })) } });

describe('actions that change state report an unknown outcome', () => {
  // Each entry sends its state-changing request first, so one rejected request is the change.
  const changes: Array<[string, Record<string, unknown>]> = [
    ['disableUser', { userId: USER_ID }],
    ['enableUser', { userId: USER_ID }],
    ['forcePasswordChange', { userId: USER_ID }],
    ['unlockUser', { userId: USER_ID, unlockType: 'account' }],
    ['addUserToGroup', { userId: USER_ID, groupId: GROUP_ID }],
    ['removeUserFromGroup', { userId: USER_ID, groupId: GROUP_ID }],
    ['deleteMfaDevice', { userId: USER_ID, deviceId: DEVICE_ID }],
  ];

  it.each(changes)('%s says the change may have been applied after a 5xx', async (name, input) => {
    request.mockRejectedValueOnce(serverFault());
    const error = await run(name, input).catch((e) => e);
    expect(error.message).toContain(MAYBE_APPLIED);
    expect(error.response.status).toBe(503);
  });

  it.each(changes)(
    '%s says the change may have been applied when no answer was read',
    async (name, input) => {
      request.mockRejectedValueOnce(noAnswer('ECONNABORTED', 'timeout of 30000ms exceeded'));
      const error = await run(name, input).catch((e) => e);
      expect(error.message).toContain(MAYBE_APPLIED);
    }
  );

  it.each(changes)(
    '%s does not say it for a refusal that was answered (4xx)',
    async (name, input) => {
      request.mockRejectedValueOnce(httpError(400, vendorError('INVALID_VALUE', 'bad value')));
      const error = await run(name, input).catch((e) => e);
      expect(error.message).not.toContain(MAYBE_APPLIED);
    }
  );

  it('revokeUserSessions says it for a 5xx and for no answer on a delete', async () => {
    request.mockResolvedValueOnce(sessionsPage('s-1')).mockRejectedValueOnce(serverFault());
    const failed = await run('revokeUserSessions', { userId: USER_ID }).catch((e) => e);
    expect(failed.message).toContain(MAYBE_APPLIED);

    request.mockReset();
    request
      .mockResolvedValueOnce(sessionsPage('s-1'))
      .mockRejectedValueOnce(noAnswer('ECONNRESET', 'socket hang up'));
    const cut = await run('revokeUserSessions', { userId: USER_ID }).catch((e) => e);
    expect(cut.message).toContain(MAYBE_APPLIED);
  });
});

describe('read actions never claim an unknown outcome', () => {
  const reads: Array<[string, Record<string, unknown>]> = [
    ['listUserSessions', { userId: USER_ID }],
    ['getUserGroups', { userId: USER_ID }],
    ['listMfaDevices', { userId: USER_ID }],
    [
      'searchAuditActivities',
      { startTime: '2026-11-01T00:00:00Z', endTime: '2026-11-02T00:00:00Z' },
    ],
    ['getUser', { userId: USER_ID }],
  ];

  it.each(reads)(
    '%s reports a 5xx without the "may have been applied" hint',
    async (name, input) => {
      request.mockRejectedValueOnce(serverFault());
      const error = await run(name, input).catch((e) => e);
      expect(error.message).toContain('503');
      expect(error.message).not.toContain(MAYBE_APPLIED);
    }
  );

  it.each(reads)(
    '%s reports no answer without the "may have been applied" hint',
    async (name, input) => {
      request.mockRejectedValueOnce(noAnswer('ECONNABORTED', 'timeout of 30000ms exceeded'));
      const error = await run(name, input).catch((e) => e);
      expect(error.message).not.toContain(MAYBE_APPLIED);
    }
  );
});

describe('session id length limit', () => {
  const ID_64 = 'a'.repeat(64);
  const ID_65 = 'a'.repeat(65);

  it('accepts a 64-character session id and deletes that session', async () => {
    request.mockResolvedValueOnce(sessionsPage(ID_64)).mockResolvedValueOnce(ok('', 204));
    const result = await run('revokeUserSessions', { userId: USER_ID });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][0]).toMatchObject({
      method: 'DELETE',
      url: `${USER_API}/sessions/${ID_64}`,
    });
    expect(result).toMatchObject({ deletedSessionIds: [ID_64] });
  });

  it.each([
    ['a 65-character id', ID_65],
    ['an empty id', ''],
  ])('rejects %s before any delete is sent', async (_label, badId) => {
    request.mockResolvedValueOnce(sessionsPage(badId));
    await expect(run('revokeUserSessions', { userId: USER_ID })).rejects.toThrow(
      'without a usable id'
    );
    expect(request).toHaveBeenCalledTimes(1);
  });
});
