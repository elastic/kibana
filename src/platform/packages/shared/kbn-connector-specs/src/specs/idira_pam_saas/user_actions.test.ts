/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ListUsersInputSchema, UserIdInputSchema } from './types';
import { BASE, createContext, run, sent } from './test_helpers';

describe('Idira PAM SaaS vault user actions', () => {
  it.each([
    ['disableUser', 'disable'],
    ['enableUser', 'enable'],
  ] as const)('%s posts to /Users/{id}/%s and returns the user ID', async (name, route) => {
    const { ctx, request } = createContext();
    request.mockResolvedValue({ status: 200, data: '' });

    await expect(run(name, ctx, { userId: 42 })).resolves.toEqual({ userId: 42 });
    expect(sent(request)).toEqual({ method: 'POST', url: `${BASE}/Users/42/${route}` });
  });

  it.each([
    [42, true],
    [0, false],
    [-1, false],
    [1.5, false],
    ['42', false],
  ])('userId %p -> %s', (userId, valid) => {
    expect(UserIdInputSchema.safeParse({ userId }).success).toBe(valid);
  });

  it('getVaultUser returns the user as the API sent it', async () => {
    const { ctx, request } = createContext();
    const user = { id: 42, username: 'jdoe', enableUser: false, suspended: false };
    request.mockResolvedValue({ status: 200, data: user });

    await expect(run('getVaultUser', ctx, { userId: 42 })).resolves.toEqual(user);
    expect(sent(request)).toEqual({ method: 'GET', url: `${BASE}/Users/42` });
  });

  describe('listUsers', () => {
    it('sends search, sort and ExtendedDetails and returns the users as the API sent them', async () => {
      const { ctx, request } = createContext();
      const data = { Users: [{ id: 42, username: 'jsmith' }], Total: 1 };
      request.mockResolvedValue({ status: 200, data });

      await expect(
        run('listUsers', ctx, {
          search: ' jsmith ',
          sort: ' lastname asc , firstname ',
          extendedDetails: true,
        })
      ).resolves.toEqual(data);
      expect(sent(request)).toEqual({
        method: 'GET',
        url: `${BASE}/Users`,
        params: { search: 'jsmith', sort: 'lastname asc,firstname', ExtendedDetails: true },
      });
    });

    it.each([
      ['username'],
      ['lastname desc'],
      ['lastname asc, firstname'],
      ['userType DESC,source,location asc'],
    ])('accepts the sort %p', (sort) => {
      expect(ListUsersInputSchema.safeParse({ sort }).success).toBe(true);
    });

    it.each([
      ['password'],
      ['username up'],
      ['username, source, location, lastname'],
      ['username;source'],
    ])('rejects the sort %p', (sort) => {
      expect(ListUsersInputSchema.safeParse({ sort }).success).toBe(false);
    });
  });
});
