/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  AddSafeMemberInputSchema,
  ListSafeMembersInputSchema,
  RemoveSafeMemberInputSchema,
} from './types';
import { BASE, createContext, httpError, run, sent } from './test_helpers';

describe('Idira PAM SaaS safe member actions', () => {
  describe('listSafeMembers', () => {
    it('URL-encodes the safe name, sends the query and returns the page as the API sent it', async () => {
      const { ctx, request } = createContext();
      const page = {
        value: [{ memberName: 'SOC Analysts', memberType: 'Group', memberId: 2 }],
        count: 30,
        nextLink: 'api/safes/x/members?offset=25&limit=25',
      };
      request.mockResolvedValue({ status: 200, data: page });

      await expect(
        run('listSafeMembers', ctx, {
          safeName: 'Finance Admins (EU)',
          search: ' soc ',
          filter: 'memberType eq Group',
          sort: 'memberName asc',
          offset: 0,
          limit: 25,
        })
      ).resolves.toEqual(page);
      expect(sent(request)).toEqual({
        method: 'GET',
        url: `${BASE}/Safes/Finance%20Admins%20(EU)/Members`,
        params: {
          search: 'soc',
          filter: 'memberType eq Group',
          sort: 'memberName asc',
          offset: 0,
          limit: 25,
        },
      });
    });

    it('bounds the page size at 1000', () => {
      expect(ListSafeMembersInputSchema.safeParse({ safeName: 'S', limit: 1000 }).success).toBe(
        true
      );
      expect(ListSafeMembersInputSchema.safeParse({ safeName: 'S', limit: 1001 }).success).toBe(
        false
      );
    });

    it.each(['.', '..', '%2e%2e', 'a%2Fb', 'S1/', 'S1?x', '', '   '])(
      'rejects the safe name %p, which could leave its path segment',
      (safeName) => {
        expect(ListSafeMembersInputSchema.safeParse({ safeName }).success).toBe(false);
      }
    );

    it('encodes a fragment mark in a safe name, so it stays in its path segment', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { value: [], count: 0 } });

      await run('listSafeMembers', ctx, { safeName: 'S1#x' });
      expect(new URL(request.mock.calls[0][0].url).pathname).toBe(
        '/PasswordVault/API/Safes/S1%23x/Members'
      );
    });

    it('encodes a non-ASCII safe name and keeps it in its path segment', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { value: [], count: 0 } });

      await run('listSafeMembers', ctx, { safeName: 'Sécurité-Ops' });
      const url = request.mock.calls[0][0].url as string;
      expect(url).toBe(`${BASE}/Safes/S%C3%A9curit%C3%A9-Ops/Members`);
      expect(new URL(url).pathname).toBe('/PasswordVault/API/Safes/S%C3%A9curit%C3%A9-Ops/Members');
    });

    it('bounds sort at 100 characters', () => {
      const parse = (sort: string) =>
        ListSafeMembersInputSchema.safeParse({ safeName: 'S', sort }).success;
      expect(parse('x'.repeat(100))).toBe(true);
      expect(parse('x'.repeat(101))).toBe(false);
    });

    it.each(['search', 'filter'])('bounds %s at 200 characters, counted after trimming', (key) => {
      const parse = (value: string) =>
        ListSafeMembersInputSchema.safeParse({ safeName: 'S', [key]: value }).success;
      expect(parse('x'.repeat(200))).toBe(true);
      expect(parse('x'.repeat(201))).toBe(false);
      expect(parse(`  ${'x'.repeat(200)}  `)).toBe(true);
    });
  });

  describe('addSafeMember', () => {
    const input = {
      safeName: 'SOC-Servers',
      memberName: 'jsmith',
      memberType: 'User',
      searchIn: 'Vault',
      membershipExpirationDate: Math.floor(Date.now() / 1000) + 3600,
      permissions: { listAccounts: true, useAccounts: true },
    };

    it('posts the member and returns the record as the API sent it', async () => {
      const { ctx, request } = createContext();
      const { safeName, ...member } = input;
      const record = { ...member, safeName, memberId: 7 };
      request.mockResolvedValue({ status: 201, data: record });

      await expect(run('addSafeMember', ctx, input)).resolves.toEqual(record);
      expect(sent(request)).toEqual({
        method: 'POST',
        url: `${BASE}/Safes/SOC-Servers/Members`,
        data: member,
      });
    });

    it('fails with the HTTP 409 when the member is already in the safe', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(httpError(409, { ErrorMessage: 'already a member' }));

      await expect(run('addSafeMember', ctx, input)).rejects.toThrow(
        'Request failed with status code 409: already a member'
      );
    });

    it('gives a valid read-only permissions example that grants only read access', () => {
      const description = AddSafeMemberInputSchema.shape.permissions.description ?? '';
      const example = /Example for read-only access: (\{[^}]*\})/.exec(description)?.[1];
      expect(example).toBeDefined();
      const permissions = JSON.parse(example as string);
      // Read-only: see the accounts, never use them or retrieve their credentials.
      expect(permissions).toEqual({ listAccounts: true });
      expect(
        AddSafeMemberInputSchema.safeParse({
          safeName: 'SOC-Servers',
          memberName: 'jsmith',
          memberType: 'User',
          permissions,
        }).success
      ).toBe(true);
    });

    it.each([
      [{ permissions: { listAccounts: true } }, true],
      [{ permissions: { initiateCPMAccountManagementOperations: true } }, true],
      [{ permissions: { listAccounts: 'yes' } }, false],
      [{ permissions: { readEverything: true } }, false],
      [{ memberType: 'Computer' }, false],
      [{ memberName: 'x'.repeat(255) }, true],
      [{ memberName: 'x'.repeat(256) }, false],
      [{ searchIn: 'x'.repeat(100) }, true],
      [{ searchIn: 'x'.repeat(101) }, false],
      [{ membershipExpirationDate: 1000 }, false],
      [{ membershipExpirationDate: Math.floor(Date.now() / 1000) + 600 }, true],
      [{ membershipExpirationDate: 32_503_680_000 }, true],
      [{ membershipExpirationDate: 32_503_680_001 }, false],
    ])('%j -> %s', (override, valid) => {
      expect(
        AddSafeMemberInputSchema.safeParse({
          safeName: 'SOC-Servers',
          memberName: 'jsmith',
          memberType: 'User',
          permissions: {},
          ...override,
        }).success
      ).toBe(valid);
    });
  });

  describe('removeSafeMember', () => {
    it('deletes the URL-encoded member and returns the names', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 204, data: '' });
      const input = { safeName: 'SOC-Servers', memberName: 'jsmith@corp.example' };

      await expect(run('removeSafeMember', ctx, input)).resolves.toEqual(input);
      // The vendor needs a trailing slash when the URL contains a dot; without it the API
      // answers 404.
      expect(sent(request)).toEqual({
        method: 'DELETE',
        url: `${BASE}/Safes/SOC-Servers/Members/jsmith%40corp.example/`,
      });
    });

    it('fails with the HTTP 404 when the member is not in the safe', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(httpError(404));

      await expect(
        run('removeSafeMember', ctx, { safeName: 'S1', memberName: 'jsmith' })
      ).rejects.toThrow('status code 404');
    });

    it('sends no trailing slash for a member name without a dot', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 204, data: '' });

      await run('removeSafeMember', ctx, { safeName: 'SOC-Servers', memberName: 'SOC Analysts' });
      expect(request.mock.calls[0][0].url).toBe(`${BASE}/Safes/SOC-Servers/Members/SOC%20Analysts`);
    });

    it('encodes the characters a member name may contain', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 204, data: '' });

      await run('removeSafeMember', ctx, { safeName: 'S1', memberName: 'team #1=ops' });
      expect(request.mock.calls[0][0].url).toBe(`${BASE}/Safes/S1/Members/team%20%231%3Dops`);
    });

    it.each(['../../Users/1', 'a?b', 'a%2Fb', 'a&b', 'a+b', 'a\\b', 'a:b', 'a"b'])(
      'rejects the member name %s, which the vault does not allow',
      (memberName) => {
        expect(
          AddSafeMemberInputSchema.safeParse({
            safeName: 'S1',
            memberName,
            memberType: 'User',
            permissions: {},
          }).success
        ).toBe(false);
        expect(RemoveSafeMemberInputSchema.safeParse({ safeName: 'S1', memberName }).success).toBe(
          false
        );
      }
    );

    it.each(['.', '..', ' .. ', '%2e%2e', '%2F', 'a/', 'a?b', ''])(
      'rejects the member name %p before any request, so it cannot leave the member path',
      async (memberName) => {
        expect(
          AddSafeMemberInputSchema.safeParse({
            safeName: 'S1',
            memberName,
            memberType: 'User',
            permissions: {},
          }).success
        ).toBe(false);
        expect(RemoveSafeMemberInputSchema.safeParse({ safeName: 'S1', memberName }).success).toBe(
          false
        );
      }
    );

    it.each(['...', 'a..b', 'j.smith'])(
      'accepts the member name %p and keeps it in the member path',
      async (memberName) => {
        const { ctx, request } = createContext();
        request.mockResolvedValue({ status: 204, data: '' });

        await run('removeSafeMember', ctx, { safeName: 'S1', memberName });
        const url = request.mock.calls[0][0].url as string;
        expect(url).toBe(`${BASE}/Safes/S1/Members/${memberName}/`);
        expect(new URL(url).pathname).toBe(`/PasswordVault/API/Safes/S1/Members/${memberName}/`);
      }
    );

    it.each([
      ['jürgen', 'j%C3%BCrgen'],
      ['山田.太郎', '%E5%B1%B1%E7%94%B0.%E5%A4%AA%E9%83%8E/'],
    ])('encodes the non-ASCII member name %p in the member path', async (memberName, encoded) => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 204, data: '' });

      await run('removeSafeMember', ctx, { safeName: 'S1', memberName });
      const url = request.mock.calls[0][0].url as string;
      expect(url).toBe(`${BASE}/Safes/S1/Members/${encoded}`);
      expect(new URL(url).pathname).toBe(`/PasswordVault/API/Safes/S1/Members/${encoded}`);
    });
  });
});
