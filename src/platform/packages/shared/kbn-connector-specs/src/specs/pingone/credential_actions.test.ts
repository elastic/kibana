/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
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

const NOT_USABLE = vendorError(
  'REQUEST_FAILED',
  'The request could not be completed.',
  'ACCOUNT_NOT_USABLE'
);

describe('forcePasswordChange', () => {
  it('sends the force-change media type with an empty body', async () => {
    request.mockResolvedValueOnce(ok({ status: 'MUST_CHANGE_PASSWORD' }));
    await expect(run('forcePasswordChange', { userId: USER_ID })).resolves.toEqual({
      userId: USER_ID,
      status: 'MUST_CHANGE_PASSWORD',
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({
      method: 'POST',
      url: `${USER_API}/password`,
      headers: { 'Content-Type': 'application/vnd.pingidentity.password.forceChange' },
      maxRedirects: 0,
    });
    expect(sent().data).toBeUndefined();
  });

  it('returns status null when PingOne returns no body', async () => {
    request.mockResolvedValueOnce(ok(''));
    await expect(run('forcePasswordChange', { userId: USER_ID })).resolves.toEqual({
      userId: USER_ID,
      status: null,
    });
  });

  it('tells the caller to enable a disabled user first', async () => {
    request.mockRejectedValueOnce(httpError(400, NOT_USABLE));
    await expect(run('forcePasswordChange', { userId: USER_ID })).rejects.toThrow(
      'ACCOUNT_NOT_USABLE means the user is disabled'
    );
  });

  it('returns PingOne answer unchanged on a repeat call', async () => {
    request
      .mockResolvedValueOnce(ok({ status: 'MUST_CHANGE_PASSWORD' }))
      .mockResolvedValueOnce(ok({ status: 'MUST_CHANGE_PASSWORD' }));
    await run('forcePasswordChange', { userId: USER_ID });
    await expect(run('forcePasswordChange', { userId: USER_ID })).resolves.toEqual({
      userId: USER_ID,
      status: 'MUST_CHANGE_PASSWORD',
    });
  });

  it('never stores the media type on the shared client', async () => {
    request.mockResolvedValueOnce(ok({})).mockResolvedValueOnce(ok({ enabled: false }));
    await run('forcePasswordChange', { userId: USER_ID });
    await run('disableUser', { userId: USER_ID });
    expect(sent(1).headers).toBeUndefined();
  });
});

describe('unlockUser', () => {
  const PASSWORD_UNLOCK = {
    method: 'POST',
    url: `${USER_API}/password`,
    headers: { 'Content-Type': 'application/vnd.pingidentity.password.unlock' },
  };
  const ACCOUNT_UNLOCK = {
    method: 'POST',
    url: USER_API,
    headers: { 'Content-Type': 'application/vnd.pingidentity.account.unlock+json' },
  };

  it('unlocks the password, then the account, by default', async () => {
    request
      .mockResolvedValueOnce(ok({ status: 'OK' }))
      .mockResolvedValueOnce(ok({ id: USER_ID, account: { status: 'OK', canAuthenticate: true } }));
    await expect(run('unlockUser', { userId: USER_ID })).resolves.toEqual({
      userId: USER_ID,
      unlockType: 'both',
      operations: [
        { operation: 'password', ok: true, status: 200, code: null, message: null },
        { operation: 'account', ok: true, status: 200, code: null, message: null },
      ],
      account: { status: 'OK' },
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(sent(0)).toMatchObject(PASSWORD_UNLOCK);
    expect(sent(1)).toMatchObject(ACCOUNT_UNLOCK);
    expect(sent(0).data).toBeUndefined();
    expect(sent(1).data).toBeUndefined();
  });

  it('sends only the password unlock for unlockType password', async () => {
    request.mockResolvedValueOnce(ok({ status: 'OK' }));
    const result = await run('unlockUser', { userId: USER_ID, unlockType: 'password' });
    expect(request).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject(PASSWORD_UNLOCK);
    expect(result).toMatchObject({ unlockType: 'password', account: { status: null } });
  });

  it('sends only the account unlock for unlockType account', async () => {
    request.mockResolvedValueOnce(ok({ account: { status: 'OK' } }));
    const result = await run('unlockUser', { userId: USER_ID, unlockType: 'account' });
    expect(request).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject(ACCOUNT_UNLOCK);
    expect(result).toMatchObject({ account: { status: 'OK' } });
  });

  it('runs the account unlock when the password unlock failed, then fails with both results', async () => {
    request
      .mockRejectedValueOnce(httpError(403, vendorError('ACCESS_FAILED', 'No access.')))
      .mockResolvedValueOnce(ok({ account: { status: 'OK' } }));
    const error = await run('unlockUser', { userId: USER_ID }).catch((e) => e);
    expect(request).toHaveBeenCalledTimes(2);
    expect(error.message).toContain('PingOne unlockUser did not complete. password: failed (');
    expect(error.message).toContain('needs dir:unlock:userPassword');
    expect(error.message).toContain('account: done (200)');
    expect(error.response.status).toBe(403);
  });

  it('keeps the Retry-After of the second unlock when the first one failed without it', async () => {
    request
      .mockRejectedValueOnce(httpError(403, vendorError('ACCESS_FAILED', 'No access.')))
      .mockRejectedValueOnce(
        httpError(429, vendorError('REQUEST_LIMITED', 'Slow down.'), { 'retry-after': '7' })
      );
    const error = await run('unlockUser', { userId: USER_ID }).catch((e) => e);
    expect(error.response).toEqual({ status: 429, headers: { 'retry-after': '7' } });
    expect(error.status).toBe(429);
    expect(error.headers).toEqual({ 'retry-after': '7' });
    expect(error.message).toContain('password: failed (');
    expect(error.message).toContain('account: failed (');
  });

  it('keeps the first failure when only the first one has a Retry-After', async () => {
    request
      .mockRejectedValueOnce(
        httpError(429, vendorError('REQUEST_LIMITED', 'Slow down.'), { 'retry-after': '3' })
      )
      .mockRejectedValueOnce(httpError(403, vendorError('ACCESS_FAILED', 'No access.')));
    const error = await run('unlockUser', { userId: USER_ID }).catch((e) => e);
    expect(error.response).toEqual({ status: 429, headers: { 'retry-after': '3' } });
  });

  it('keeps the first failure when neither has a Retry-After', async () => {
    request
      .mockRejectedValueOnce(httpError(403, vendorError('ACCESS_FAILED', 'No access.')))
      .mockRejectedValueOnce(httpError(500, vendorError('UNEXPECTED_ERROR', 'Boom.')));
    const error = await run('unlockUser', { userId: USER_ID }).catch((e) => e);
    expect(error.response.status).toBe(403);
  });

  it('names the account-unlock permission when only that operation is refused', async () => {
    request
      .mockResolvedValueOnce(ok({ status: 'OK' }))
      .mockRejectedValueOnce(httpError(403, vendorError('ACCESS_FAILED', 'No access.')));
    const error = await run('unlockUser', { userId: USER_ID }).catch((e) => e);
    expect(error.message).toContain('password: done (200)');
    expect(error.message).toContain('needs dir:unlock:userAccount');
  });

  it('keeps Retry-After of a rate-limited unlock on the error', async () => {
    request.mockRejectedValueOnce(
      httpError(429, vendorError('REQUEST_LIMITED', 'Slow down.'), { 'retry-after': '2' })
    );
    const error = await run('unlockUser', { userId: USER_ID, unlockType: 'password' }).catch(
      (e) => e
    );
    expect(error.response).toEqual({ status: 429, headers: { 'retry-after': '2' } });
  });

  it('says that unlocking does not enable a disabled user', async () => {
    request
      .mockRejectedValueOnce(httpError(400, NOT_USABLE))
      .mockRejectedValueOnce(httpError(400, NOT_USABLE));
    await expect(run('unlockUser', { userId: USER_ID })).rejects.toThrow(
      'unlocking or forcing a password change does not enable a user'
    );
  });

  it('reports a user who was not locked with PingOne answer unchanged', async () => {
    request
      .mockResolvedValueOnce(ok({ status: 'OK' }))
      .mockResolvedValueOnce(ok({ account: { status: 'OK' } }));
    await expect(run('unlockUser', { userId: USER_ID })).resolves.toMatchObject({
      account: { status: 'OK' },
    });
  });
});
