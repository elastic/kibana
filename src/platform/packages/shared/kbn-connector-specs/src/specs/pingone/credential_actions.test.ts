/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { httpError, mockClient, run, USER_API, USER_ID } from './test_helpers';

const FORCE = 'application/vnd.pingidentity.password.forceChange';
const PASSWORD_UNLOCK = 'application/vnd.pingidentity.password.unlock';
const ACCOUNT_UNLOCK = 'application/vnd.pingidentity.account.unlock+json';

describe('credential actions', () => {
  it('forcePasswordChange posts the media type with an empty body', async () => {
    mockClient.post.mockResolvedValueOnce({
      status: 200,
      data: { status: 'MUST_CHANGE_PASSWORD' },
    });
    const result = await run('forcePasswordChange', { userId: USER_ID });
    expect(mockClient.post).toHaveBeenCalledWith(`${USER_API}/password`, undefined, {
      headers: { 'Content-Type': FORCE },
    });
    expect(result).toEqual({ userId: USER_ID, status: 'MUST_CHANGE_PASSWORD' });
  });

  it('forcePasswordChange throws the platform error for a disabled user', async () => {
    mockClient.post.mockRejectedValueOnce(httpError(400));
    await expect(run('forcePasswordChange', { userId: USER_ID })).rejects.toThrow(
      'status code 400'
    );
  });

  it('unlockUser both unlocks the password, then the account', async () => {
    mockClient.post
      .mockResolvedValueOnce({ status: 200, data: {} })
      .mockResolvedValueOnce({ status: 200, data: { account: { status: 'OK' } } });
    const result = await run('unlockUser', { userId: USER_ID });
    expect(mockClient.post).toHaveBeenNthCalledWith(1, `${USER_API}/password`, undefined, {
      headers: { 'Content-Type': PASSWORD_UNLOCK },
    });
    expect(mockClient.post).toHaveBeenNthCalledWith(2, USER_API, undefined, {
      headers: { 'Content-Type': ACCOUNT_UNLOCK },
    });
    expect(result).toEqual({
      userId: USER_ID,
      unlockType: 'both',
      operations: [
        { operation: 'password', status: 200 },
        { operation: 'account', status: 200 },
      ],
      account: { status: 'OK' },
    });
  });

  it('unlockUser with unlockType account sends only the account unlock', async () => {
    mockClient.post.mockResolvedValueOnce({ status: 200, data: {} });
    await run('unlockUser', { userId: USER_ID, unlockType: 'account' });
    expect(mockClient.post).toHaveBeenCalledTimes(1);
    expect(mockClient.post.mock.calls[0][0]).toBe(USER_API);
  });

  it('unlockUser throws when the password unlock fails and does not unlock the account', async () => {
    mockClient.post.mockRejectedValueOnce(httpError(403));
    await expect(run('unlockUser', { userId: USER_ID })).rejects.toThrow('status code 403');
    expect(mockClient.post).toHaveBeenCalledTimes(1);
  });
});
