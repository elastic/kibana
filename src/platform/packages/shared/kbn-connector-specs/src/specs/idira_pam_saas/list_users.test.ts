/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ListUsersInputSchema } from './types';
import { BASE, httpError, createContext, run, sent } from './test_helpers';

describe('Idira PAM SaaS connector', () => {
  describe('listUsers', () => {
    const user = (id: number) => ({
      id,
      username: `user${id}`,
      source: 'CyberArk',
      userType: 'EPVUser',
      componentUser: false,
      location: '\\',
    });

    it('sends search, sort and ExtendedDetails and returns every user with the Total', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { Users: [user(42), user(43)], Total: 2 } });

      await expect(
        run('listUsers', ctx, {
          search: ' jsmith ',
          sort: ' lastname asc , firstname ',
          extendedDetails: true,
        })
      ).resolves.toEqual({ value: [user(42), user(43)], count: 2 });
      expect(sent(request)).toEqual({
        method: 'GET',
        url: `${BASE}/Users`,
        params: { search: 'jsmith', sort: 'lastname asc,firstname', ExtendedDetails: true },
        data: undefined,
      });
    });

    it('returns an empty list without an error', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { Users: [], Total: 0 } });

      await expect(run('listUsers', ctx, {})).resolves.toEqual({ value: [], count: 0 });
    });

    it('fails when the answer is not a Users list', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: '<html><title>Sign in</title></html>' });

      await expect(run('listUsers', ctx, {})).rejects.toThrow(
        /HTTP 200 and an HTML page titled "Sign in" instead of the Users list/
      );
    });

    it('keeps the HTTP error of a 403 and adds the vendor text', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(httpError(403, { ErrorCode: 'PASWS013E', ErrorMessage: 'denied' }));

      await expect(run('listUsers', ctx, {})).rejects.toThrow(
        'Request failed with status code 403: denied'
      );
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
