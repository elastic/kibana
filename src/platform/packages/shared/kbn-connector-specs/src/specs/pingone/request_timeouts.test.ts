/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { REQUEST_TIMEOUT_MS } from './constants';
import {
  ctx,
  ctxWithConfiguredTimeout,
  httpError,
  ok,
  request,
  resetMocksAroundEachTest,
  run,
  USER_ID,
  vendorError,
} from './test_helpers';

resetMocksAroundEachTest();

const S1 = 'aa11bb22-cc33-4d44-8e55-ff6677889900';
const S2 = 'bb22cc33-dd44-4e55-8f66-00778899aabb';
const S3 = 'cc33dd44-ee55-4f66-8a77-1188990011cc';
/** Longer than any request timeout and than the execute API's limit together. */
const SLOW_MS = 10 * 60_000;

// Both clocks a time budget could read; a slow answer moves them forward.
let clock = 0;
beforeEach(() => {
  clock = 1_000;
  jest.spyOn(performance, 'now').mockImplementation(() => clock);
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
});

/** An answer that arrives SLOW_MS after the request was sent. */
const slowly = (answer: unknown) => async () => {
  clock += SLOW_MS;
  return answer;
};
const slowFailure = (error: Error) => async () => {
  clock += SLOW_MS;
  throw error;
};

const timeouts = () => request.mock.calls.map(([config]) => config.timeout);
const sessionsPage = (...ids: string[]) =>
  ok({ _embedded: { sessions: ids.map((id) => ({ id })) } });

describe.each<[string, ActionContext, number]>([
  ['no configured Actions timeout', ctx, REQUEST_TIMEOUT_MS],
  ['a lower configured Actions timeout', ctxWithConfiguredTimeout(7_000), 7_000],
  ['a higher configured Actions timeout', ctxWithConfiguredTimeout(300_000), REQUEST_TIMEOUT_MS],
])('every request of a multi-request action gets its own full timeout (%s)', (_, context, full) => {
  it.each(['username', 'email'])(
    'getUser by %s sends the user read and the password read with the full timeout after a slow lookup',
    async (field) => {
      request
        .mockImplementationOnce(slowly(ok({ _embedded: { users: [{ id: USER_ID }] } })))
        .mockImplementationOnce(slowly(ok({ id: USER_ID })))
        .mockImplementationOnce(slowly(ok({ status: 'OK' })));
      const value = field === 'email' ? 'jane@example.com' : 'jane';
      const result = await run('getUser', { [field]: value }, context);
      expect(timeouts()).toEqual([full, full, full]);
      expect(result).toMatchObject({ id: USER_ID, credentialState: { status: 'OK' } });
    }
  );

  it('revokeUserSessions sends every delete with the full timeout after a slow list and slow deletes', async () => {
    request
      .mockImplementationOnce(slowly(sessionsPage(S1, S2, S3)))
      .mockImplementationOnce(slowly(ok('', 204)))
      .mockImplementationOnce(slowly(ok('', 204)))
      .mockImplementationOnce(slowly(ok('', 204)));
    const result = await run('revokeUserSessions', { userId: USER_ID }, context);
    expect(timeouts()).toEqual([full, full, full, full]);
    expect(result).toMatchObject({ deletedCount: 3, deletedSessionIds: [S1, S2, S3] });
  });

  it('unlockUser with both sends the account unlock with the full timeout after a slow password unlock', async () => {
    request
      .mockImplementationOnce(slowly(ok({ status: 'OK' })))
      .mockImplementationOnce(slowly(ok({ account: { status: 'OK' } })));
    const result = await run('unlockUser', { userId: USER_ID, unlockType: 'both' }, context);
    expect(timeouts()).toEqual([full, full]);
    expect(result).toMatchObject({
      operations: [
        { operation: 'password', ok: true, status: 200 },
        { operation: 'account', ok: true, status: 200 },
      ],
      account: { status: 'OK' },
    });
  });
});

describe('a slow earlier request changes nothing about where a multi-request action stops', () => {
  it('getUser stops at a failed user read after a slow lookup and does not read the password', async () => {
    request
      .mockImplementationOnce(slowly(ok({ _embedded: { users: [{ id: USER_ID }] } })))
      .mockImplementationOnce(slowFailure(httpError(500, vendorError('UNEXPECTED_ERROR', 'boom'))));
    const error = await run('getUser', { username: 'jane' }).catch((e) => e);
    expect(request).toHaveBeenCalledTimes(2);
    expect(timeouts()).toEqual([REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS]);
    expect(error.response.status).toBe(500);
  });

  it('revokeUserSessions stops at the first failed delete after slow ones and lists what was not tried', async () => {
    request
      .mockImplementationOnce(slowly(sessionsPage(S1, S2, S3)))
      .mockImplementationOnce(slowly(ok('', 204)))
      .mockImplementationOnce(slowFailure(httpError(500, vendorError('UNEXPECTED_ERROR', 'boom'))));
    const error = await run('revokeUserSessions', { userId: USER_ID }).catch((e) => e);
    expect(request).toHaveBeenCalledTimes(3);
    expect(timeouts()).toEqual([REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS]);
    expect(error.message).toContain(
      `Ending session ${S2} failed: PingOne revokeUserSessions failed (500)`
    );
    expect(error.message).toContain(
      `Sessions ended before the failure: ${S1}; already gone: none; not tried: ${S3}.`
    );
    expect(error.response.status).toBe(500);
  });

  it('unlockUser with both still runs the account unlock after a slow failed password unlock and keeps the first failure', async () => {
    request
      .mockImplementationOnce(slowFailure(httpError(500, vendorError('UNEXPECTED_ERROR', 'boom'))))
      .mockImplementationOnce(slowly(ok({ account: { status: 'OK' } })));
    const error = await run('unlockUser', { userId: USER_ID, unlockType: 'both' }).catch((e) => e);
    expect(request).toHaveBeenCalledTimes(2);
    expect(timeouts()).toEqual([REQUEST_TIMEOUT_MS, REQUEST_TIMEOUT_MS]);
    expect(error.message).toContain('PingOne unlockUser did not complete. password: failed (');
    expect(error.message).toContain('account: done (200)');
    expect(error.response.status).toBe(500);
  });
});
