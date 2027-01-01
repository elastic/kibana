/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { SetAccountPasswordInputSchema } from './types';
import { BASE, createContext, httpError, run, sent } from './test_helpers';

describe('Idira PAM SaaS credential actions', () => {
  it.each([
    [{ accountId: '12_3' }, false],
    [{ accountId: '12_3', changeEntireGroup: false }, false],
    [{ accountId: '12_3', changeEntireGroup: true }, true],
  ])('changeAccountPassword %j sends both group flags as %s', async (input, group) => {
    const { ctx, request } = createContext();
    request.mockResolvedValue({ status: 200, data: '' });

    await expect(run('changeAccountPassword', ctx, input)).resolves.toEqual({ accountId: '12_3' });
    // Omitted, the vendor default would rotate every account in the account group.
    expect(sent(request)).toEqual({
      method: 'POST',
      url: `${BASE}/Accounts/12_3/Change`,
      data: { ChangeEntireGroup: group, ChangeCredsForGroup: group },
    });
  });

  it.each([
    ['reconcileAccountCredentials', 'Reconcile'],
    ['verifyAccountCredentials', 'Verify'],
  ] as const)('%s posts to /%s and returns the account ID', async (name, operation) => {
    const { ctx, request } = createContext();
    request.mockResolvedValue({ status: 200, data: '' });

    await expect(run(name, ctx, { accountId: '12_3' })).resolves.toEqual({ accountId: '12_3' });
    expect(sent(request)).toEqual({
      method: 'POST',
      url: `${BASE}/Accounts/12_3/${operation}`,
    });
  });

  describe('setAccountPassword', () => {
    const CANARY = 'Canary-Secret-9d41!';
    const input = { accountId: '12_3', newCredentials: CANARY };

    it('sends the password in the body and returns only the account ID', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: CANARY });

      await expect(
        run('setAccountPassword', ctx, { ...input, changeImmediately: true })
      ).resolves.toEqual({ accountId: '12_3' });
      expect(sent(request)).toEqual({
        method: 'POST',
        url: `${BASE}/Accounts/12_3/SetNextPassword`,
        data: { NewCredentials: CANARY, ChangeImmediately: true },
      });
    });

    it('keeps the password out of the error message when the vendor repeats it', async () => {
      const { ctx, request } = createContext();
      const failure = httpError(400, { ErrorMessage: `${CANARY} violates the policy` });
      request.mockRejectedValue(failure);

      await expect(run('setAccountPassword', ctx, input)).rejects.toBe(failure);
      expect(failure.message).toBe('Request failed with status code 400');
    });

    it.each([
      ['x'.repeat(128), true],
      ['x'.repeat(129), false],
      ['', false],
    ])('newCredentials of length %#', (newCredentials, valid) => {
      expect(
        SetAccountPasswordInputSchema.safeParse({ accountId: '12_3', newCredentials }).success
      ).toBe(valid);
    });
  });
});
