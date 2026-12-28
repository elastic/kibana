/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  ACCOUNT_SAVED_FILTERS,
  AccountIdInputSchema,
  AddAccountInputSchema,
  ListAccountsInputSchema,
  UpdateAccountInputSchema,
} from './types';
import { buildAccountsFilter } from './account_actions';
import { ACCOUNT, BASE, createContext, run, sent } from './test_helpers';

describe('Idira PAM SaaS account actions', () => {
  describe('listAccounts', () => {
    it('sends every filter, the sort and the paging, and returns the page as the API sent it', async () => {
      const { ctx, request } = createContext();
      const page = { value: [ACCOUNT], count: 120, nextLink: 'api/accounts?offset=60&limit=10' };
      request.mockResolvedValue({ status: 200, data: page });

      const result = await run('listAccounts', ctx, {
        search: ' svc-backup 10.0.0.5 ',
        searchType: 'startswith',
        safeName: 'SOC-Servers',
        filter: 'modificationTime gte 1700000000',
        savedFilter: 'FailedChange',
        sort: 'userName asc',
        offset: 50,
        limit: 10,
      });

      expect(sent(request)).toEqual({
        method: 'GET',
        url: `${BASE}/Accounts`,
        params: {
          search: 'svc-backup 10.0.0.5',
          searchType: 'startswith',
          filter: 'safeName eq SOC-Servers AND modificationTime gte 1700000000',
          savedfilter: 'FailedChange',
          sort: 'userName asc',
          offset: 50,
          limit: 10,
        },
      });
      expect(result).toEqual(page);
    });

    it('sends no parameter that is not set or holds only spaces', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { value: [], count: 0 } });

      await run('listAccounts', ctx, { search: '   ', filter: '\t ', sort: ' ' });
      expect(Object.values(sent(request).params).every((value) => value === undefined)).toBe(true);
    });

    describe('input bounds', () => {
      const parse = (input: unknown) => ListAccountsInputSchema.safeParse(input).success;

      it.each([
        [{ limit: 1000 }, true],
        [{ limit: 1001 }, false],
        [{ limit: 0 }, false],
        [{ offset: -1 }, false],
        [{ offset: 10_000_000 }, true],
        [{ offset: 10_000_001 }, false],
        [{ search: 'x'.repeat(500) }, true],
        [{ search: 'x'.repeat(501) }, false],
        [{ search: `  ${'x'.repeat(500)}  ` }, true],
        [{ filter: 'x'.repeat(500) }, true],
        [{ filter: 'x'.repeat(501) }, false],
        [{ filter: ` ${'x'.repeat(500)} ` }, true],
        [{ sort: 'x'.repeat(100) }, true],
        [{ sort: 'x'.repeat(101) }, false],
        [{ sort: ` ${'x'.repeat(100)} ` }, true],
        [{ savedFilter: 'FailedChange' }, true],
        [{ savedFilter: 'Failed Change' }, false],
        [{ searchType: 'exact' }, false],
      ])('%j -> %s', (input, valid) => {
        expect(parse(input)).toBe(valid);
      });

      it.each([
        ['SOC-Servers', true],
        ['Finance Admins (EU)', true],
        ['x'.repeat(28), true],
        ['x'.repeat(29), false],
        ['a.b', false],
        ['a/b', false],
        ['a\\b', false],
        ['a"b', false],
        ['a|b', false],
        ['a?b', false],
        ['a*b', false],
        ['a<b', false],
        ['a:b', false],
        ['a\nb', false],
        ['', false],
      ])('safeName %j -> %s', (safeName, valid) => {
        expect(parse({ safeName })).toBe(valid);
      });
    });

    it.each(ACCOUNT_SAVED_FILTERS.map((name) => [name]))('accepts the documented %s', (name) => {
      expect(ListAccountsInputSchema.safeParse({ savedFilter: name }).success).toBe(true);
    });

    it.each([['Failed Change'], ['failedchange'], ['Unknown']])('rejects %p', (name) => {
      expect(ListAccountsInputSchema.safeParse({ savedFilter: name }).success).toBe(false);
    });
  });

  describe('buildAccountsFilter', () => {
    it.each([
      [
        { safeName: 'S1', filter: 'modificationTime gte 1' },
        'safeName eq S1 AND modificationTime gte 1',
      ],
      [{ safeName: 'SOC Servers' }, 'safeName eq SOC Servers'],
      [{ filter: 'modificationTime gte 1' }, 'modificationTime gte 1'],
      [{}, undefined],
    ])('%j -> %p', (input, expected) => {
      expect(buildAccountsFilter(input)).toBe(expected);
    });
  });

  describe('getAccountDetails', () => {
    it('returns the account record', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: ACCOUNT });

      await expect(run('getAccountDetails', ctx, { accountId: '12_3' })).resolves.toEqual(ACCOUNT);
      expect(sent(request)).toEqual({ method: 'GET', url: `${BASE}/Accounts/12_3` });
    });

    it.each([
      ['12_3', true],
      ['0_0', true],
      ['12345678901234567890_1', true],
      [`${'1'.repeat(31)}_${'2'.repeat(32)}`, true],
      [`${'1'.repeat(32)}_${'2'.repeat(32)}`, false],
      ['12-3', false],
      ['12_3/../../Users', false],
      ['abc', false],
      ['12_', false],
      ['_3', false],
      ['', false],
      ['.', false],
      ['..', false],
      ['%2e%2e', false],
      ['12_3%2F..', false],
      ['12_3/', false],
      ['12_3?x=1', false],
      ['12_3#x', false],
      ['١٢_٣', false],
    ])('accountId %j -> %s', (accountId, valid) => {
      expect(AccountIdInputSchema.safeParse({ accountId }).success).toBe(valid);
    });
  });

  describe('getAccountActivity', () => {
    it('returns the activities as the API sent them', async () => {
      const { ctx, request } = createContext();
      const activity = {
        Date: 1760000000,
        User: 'jsmith',
        Action: 'Retrieve Password',
        ActionID: 7,
      };
      const data = { Activities: [activity], Total: 1 };
      request.mockResolvedValue({ status: 200, data });

      await expect(run('getAccountActivity', ctx, { accountId: '12_3' })).resolves.toEqual(data);
      expect(sent(request)).toEqual({ method: 'GET', url: `${BASE}/Accounts/12_3/Activities` });
    });
  });

  describe('addAccount', () => {
    const required = { safeName: 'SOC-Servers', platformId: 'UnixSSHKeys' };

    it('posts the account and returns the created record', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 201, data: ACCOUNT });
      const input = {
        ...required,
        address: '10.0.0.5',
        userName: 'svc-backup',
        platformAccountProperties: { LogonDomain: 'corp' },
        secretManagement: { automaticManagementEnabled: true },
      };

      await expect(run('addAccount', ctx, input)).resolves.toEqual(ACCOUNT);
      expect(sent(request)).toEqual({ method: 'POST', url: `${BASE}/Accounts`, data: input });
    });

    it('never sends a credential, even when the input carries one', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 201, data: ACCOUNT });

      await run('addAccount', ctx, { ...required, secretType: 'key', secret: 'Initial-Canary-1' });
      expect(sent(request).data).toEqual(required);
    });

    it.each(['Operating System-UnixSSH-db01', 'db01_svc'])(
      'accepts the account name %s',
      (name) => {
        expect(AddAccountInputSchema.safeParse({ ...required, name }).success).toBe(true);
      }
    );

    it.each(['a/b', 'a\\b', 'a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a|b', 'a\tb'])(
      'rejects the account name %p, which the vault does not allow',
      (name) => {
        expect(AddAccountInputSchema.safeParse({ ...required, name }).success).toBe(false);
      }
    );

    it.each(['a'.repeat(29), 'SOC%Servers', 'SOC&Servers', 'SOC+Servers', 'SOC.Servers'])(
      'rejects the safe name %s, which the vault does not allow',
      (safeName) => {
        expect(AddAccountInputSchema.safeParse({ ...required, safeName }).success).toBe(false);
        expect(ListAccountsInputSchema.safeParse({ safeName }).success).toBe(false);
      }
    );
  });

  describe('updateAccount', () => {
    it('sends the JSON Patch operations as the body and returns the updated record', async () => {
      const { ctx, request } = createContext();
      const updated = { ...ACCOUNT, address: '10.0.0.6' };
      request.mockResolvedValue({ status: 200, data: updated });
      const operations = [
        { op: 'replace', path: '/address', value: '10.0.0.6' },
        { op: 'replace', path: '/platformAccountProperties/LogonDomain', value: 'corp2' },
      ];

      await expect(run('updateAccount', ctx, { accountId: '12_3', operations })).resolves.toEqual(
        updated
      );
      expect(sent(request)).toEqual({
        method: 'PATCH',
        url: `${BASE}/Accounts/12_3`,
        data: operations,
      });
    });

    const op = (path: string, extra: Record<string, unknown> = {}) => ({
      accountId: '12_3',
      operations: [{ op: 'replace', path, value: 'v', ...extra }],
    });

    it.each([
      ['/address', true],
      ['/name', true],
      ['/platformId', true],
      ['/userName', true],
      ['/platformAccountProperties/LogonDomain', true],
      ['/secretManagement/automaticManagementEnabled', false],
      ['/safeName', false],
      ['/platformAccountProperties/', false],
      ['/platformAccountProperties/a/b', false],
      ['address', false],
    ])('path %s -> %s', (path, valid) => {
      expect(UpdateAccountInputSchema.safeParse(op(path)).success).toBe(valid);
    });

    it('accepts only replace operations, 1 to 50 of them', () => {
      expect(UpdateAccountInputSchema.safeParse(op('/address', { op: 'remove' })).success).toBe(
        false
      );
      expect(
        UpdateAccountInputSchema.safeParse({ accountId: '12_3', operations: [] }).success
      ).toBe(false);
      const many = (n: number) => ({
        accountId: '12_3',
        operations: Array.from({ length: n }, () => ({
          op: 'replace',
          path: '/address',
          value: 'v',
        })),
      });
      expect(UpdateAccountInputSchema.safeParse(many(50)).success).toBe(true);
      expect(UpdateAccountInputSchema.safeParse(many(51)).success).toBe(false);
    });
  });
});
