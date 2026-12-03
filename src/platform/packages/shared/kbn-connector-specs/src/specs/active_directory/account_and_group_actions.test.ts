/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import type { LdapEntry } from '../../lib/clients';
import type { LdapSearchPage, LdapSearchRequest } from '../../lib/clients/ldap/ldap_client';
import { ActiveDirectoryConnector } from './active_directory';

const USER_DN = 'CN=Jane Doe,OU=Staff,DC=example,DC=com';
const GROUP_DN = 'CN=VPN,OU=Groups,DC=example,DC=com';
const NEW_PASSWORD = 'Canary-Pa55word-7f3a';

const withCode = (message: string, code: number) => Object.assign(new Error(message), { code });

// objectSid S-1-5-21-1-2-3-1105
const userSid = () =>
  Buffer.from('010500000000000515000000010000000200000003000000' + '51040000', 'hex');

const page = (overrides: Partial<LdapSearchPage> = {}): LdapSearchPage => ({
  entries: [],
  hasMore: false,
  sizeLimitExceeded: false,
  url: 'ldaps://dc1.example.com:636',
  ...overrides,
});

const makeLdap = (
  overrides: Record<string, unknown> = {},
  entries: Record<string, Record<string, string | string[]>> = {}
) => ({
  read: jest.fn(async (...args: unknown[]) => {
    const dn = String(args[0]);
    return entries[dn] ? { dn, attributes: { distinguishedName: dn, ...entries[dn] } } : null;
  }),
  searchPage: jest.fn().mockResolvedValue(page()),
  modify: jest.fn().mockResolvedValue(undefined),
  modifyDN: jest.fn().mockResolvedValue(undefined),
  add: jest.fn().mockResolvedValue(undefined),
  del: jest.fn().mockResolvedValue(undefined),
  ...overrides,
});

const makeContext = (ldap: unknown, config: Record<string, unknown> = {}) =>
  ({
    config: {
      domainControllerUrls: 'ldaps://dc1.example.com:636',
      baseDn: 'DC=example,DC=com',
      ...config,
    },
    log: { info: jest.fn(), debug: jest.fn(), error: jest.fn() },
    getClient: jest.fn().mockResolvedValue(ldap),
  }) as unknown as ActionContext;

const run = (
  action: string,
  ldap: unknown,
  input: Record<string, unknown>,
  config: Record<string, unknown> = {}
) => {
  const spec = ActiveDirectoryConnector.actions[action];
  return spec.handler(makeContext(ldap, config), spec.input ? spec.input.parse(input) : input);
};

describe('Active Directory group and account actions', () => {
  describe('getUserGroups', () => {
    interface GroupsPage {
      groups: Array<{ name: string }>;
      count: number;
      cursor: string | null;
    }

    const groupEntry = (cn: string): LdapEntry => ({
      dn: `CN=${cn},OU=Groups,DC=example,DC=com`,
      attributes: { cn },
    });

    const user = (overrides: Record<string, unknown> = {}): LdapEntry => ({
      dn: USER_DN,
      attributes: {
        memberOf: [GROUP_DN],
        objectSid: userSid(),
        primaryGroupID: '513',
        ...overrides,
      },
    });

    it.each([
      ['memberOf', [user()]],
      [
        'a ranged memberOf',
        [
          user({ memberOf: [], 'memberOf;range=0-0': ['CN=X'] }),
          { dn: USER_DN, attributes: { 'memberOf;Range=1-*': [GROUP_DN] } },
        ],
      ],
    ])('lists nested and direct groups from %s, primary group first', async (_name, reads) => {
      const read = jest.fn();
      reads.forEach((entry) => read.mockResolvedValueOnce(entry));
      const searchPage = jest
        .fn()
        .mockResolvedValueOnce(page({ entries: [groupEntry('Domain Users')] }))
        .mockResolvedValueOnce(page({ entries: [groupEntry('VPN'), groupEntry('Remote')] }));
      const result = await run('getUserGroups', makeLdap({ read, searchPage }), {
        userDn: USER_DN,
      });

      expect(read.mock.calls.slice(1)).toEqual(
        reads.slice(1).map(() => [USER_DN, ['memberOf;range=1-*']])
      );
      expect(searchPage.mock.calls[1][0]).toMatchObject({
        filter:
          '(&(objectClass=group)(member:1.2.840.113556.1.4.1941:=CN=Jane Doe,OU=Staff,DC=example,DC=com))',
        pageSize: 999,
      });
      const groupSid = userSid();
      groupSid.writeUInt32LE(513, 24);
      expect(searchPage.mock.calls[0][0]).toMatchObject({
        filter: `(objectSid=${[...groupSid].map((b) => `\\${b.toString(16).padStart(2, '0')}`).join('')})`,
        sizeLimit: 1,
      });
      const group = (cn: string, direct: boolean, primary = false) => ({
        dn: `CN=${cn},OU=Groups,DC=example,DC=com`,
        name: cn,
        direct,
        primary,
      });
      expect(result).toEqual({
        userDn: USER_DN,
        groups: [group('Domain Users', true, true), group('VPN', true), group('Remote', false)],
        primaryGroup: group('Domain Users', true, true),
        count: 3,
        hasMore: false,
        cursor: null,
      });
    });

    it('fails when memberOf has more ranges than the connector reads', async () => {
      const read = jest.fn().mockResolvedValue(user({ 'memberOf;range=0-1': [] }));

      await expect(run('getUserGroups', makeLdap({ read }), { userDn: USER_DN })).rejects.toThrow(
        'getUserGroups: memberOf still has more values after 21 ranges'
      );
      expect(read).toHaveBeenCalledTimes(21);
    });

    it("looks up the primary group in the user's domain for a narrower base DN, and fails for an unknown user", async () => {
      const ldap = makeLdap({ read: jest.fn().mockResolvedValue(user()) });

      await run(
        'getUserGroups',
        ldap,
        { userDn: USER_DN },
        { baseDn: 'OU=Groups,DC=example,DC=com' }
      );

      expect(ldap.searchPage.mock.calls[0][0].baseDn).toBe('DC=example,DC=com');
      expect(ldap.searchPage.mock.calls[1][0].baseDn).toBe('OU=Groups,DC=example,DC=com');
      await expect(run('getUserGroups', makeLdap(), { userDn: USER_DN })).rejects.toThrow(
        'getUserGroups: no entry exists at userDn'
      );
    });

    it.each([1, 3, 7, 1000])(
      'walks every page of %i without losing or repeating a group',
      async (pageSize) => {
        const members = ['A', 'B', 'C', 'Domain Users', 'D', 'E', 'F'].map(groupEntry);
        const searchPage = jest.fn(async (request: LdapSearchRequest) => {
          if (request.filter.startsWith('(objectSid=')) {
            return page({ entries: [groupEntry('Domain Users')] });
          }
          const start = request.pagesRead * request.pageSize;
          return page({
            entries: members.slice(start, start + request.pageSize),
            hasMore: start + request.pageSize < members.length,
          });
        });
        const ldap = makeLdap({ read: jest.fn().mockResolvedValue(user()), searchPage });

        const names: string[] = [];
        let cursor: string | undefined;
        do {
          const result = (await run('getUserGroups', ldap, {
            userDn: USER_DN,
            pageSize,
            cursor,
          })) as GroupsPage;
          expect(result.groups.length).toBeLessThanOrEqual(pageSize);
          expect(result.count).toBe(result.groups.length);
          names.push(...result.groups.map(({ name }) => name));
          cursor = result.cursor ?? undefined;
        } while (cursor);

        expect(names).toEqual(['Domain Users', 'A', 'B', 'C', 'D', 'E', 'F']);
      }
    );

    it.each([
      [12, ['\\01\\01\\00\\00\\00\\00\\00\\05\\01\\02\\00\\00']],
      [11, []],
    ])(
      'looks up the primary group for an objectSid of %i bytes only with a RID',
      async (length, filters) => {
        const sid = Buffer.alloc(length);
        sid[0] = 1;
        sid[1] = 1;
        sid.writeUIntBE(5, 2, 6);
        if (length === 12) sid.writeUInt32LE(18, 8);
        const ldap = makeLdap({ read: jest.fn().mockResolvedValue(user({ objectSid: sid })) });

        await run('getUserGroups', ldap, { userDn: USER_DN });

        expect(
          ldap.searchPage.mock.calls
            .map(([args]: [LdapSearchRequest]) => args.filter)
            .filter((filter: string) => filter.startsWith('(objectSid='))
        ).toEqual(filters.map((bytes) => `(objectSid=${bytes})`));
      }
    );
  });

  const account = (attributes: Record<string, string | string[]> = {}) =>
    makeLdap({}, { [USER_DN]: { userAccountControl: '512', ...attributes } });

  describe('protected targets', () => {
    it.each([
      [
        'case and spaces',
        'CN=Admin,DC=example,DC=com; cn=jane doe , ou = staff, dc=example, dc=com',
      ],
      ['hex escapes', 'CN=Jane\\20Doe,OU=\\53taff,DC=example,DC=com'],
      ['inner space runs', 'CN=Jane  \\20Doe,OU=Staff,DC=example,DC=com'],
      ['the DN as typed', 'CN=S,DC=x', 'CN=S,DC=x'],
    ])(
      'refuses an excluded DN before any write, ignoring %s',
      async (_name, excludedDns, distinguishedName = USER_DN) => {
        const ldap = account({ distinguishedName });

        await expect(run('disableUser', ldap, { dn: USER_DN }, { excludedDns })).rejects.toThrow(
          "disableUser: dn is on the connector's exclusion list"
        );
        expect(ldap.modify).not.toHaveBeenCalled();
      }
    );

    it('refuses every change while an exclusion entry is not a valid DN', async () => {
      const ldap = account();

      await expect(
        run('disableUser', ldap, { dn: USER_DN }, { excludedDns: 'CN="Doe, Jane",DC=example' })
      ).rejects.toThrow(
        `disableUser: the connector's Excluded DNs setting holds "CN="Doe, Jane",DC=example", which is not a valid DN; no change is made until the setting is corrected`
      );
      expect(ldap.read).not.toHaveBeenCalled();
      await expect(
        run('disableUser', account({ distinguishedName: [] }), { dn: USER_DN })
      ).rejects.toThrow('disableUser: the DN of dn could not be checked');
      expect(ldap.modify).not.toHaveBeenCalled();
    });

    it('refuses an adminCount=1 account unless protection is switched off', async () => {
      const ldap = account({ adminCount: '1' });

      for (const config of [{}, { protectAdminCountAccounts: 'on' }]) {
        await expect(run('disableUser', ldap, { dn: USER_DN }, config)).rejects.toThrow(
          'disableUser: dn is a protected account or group (adminCount=1) and adminCount protection is on'
        );
      }
      expect(ldap.modify).not.toHaveBeenCalled();

      await run('disableUser', ldap, { dn: USER_DN }, { protectAdminCountAccounts: 'off' });
      expect(ldap.modify).toHaveBeenCalledTimes(1);
    });
  });

  describe('disableUser and enableUser', () => {
    it.each([
      [
        'sets ACCOUNTDISABLE, keeps other flags, writes once for two calls',
        'disableUser',
        0x10200,
        0x10202,
      ],
      [
        'clears only ACCOUNTDISABLE, skips the write when already enabled and refuses a non-account',
        'enableUser',
        0x10202,
        0x10200,
      ],
    ])('%s', async (_title, action, previous, next) => {
      const entries = { [USER_DN]: { userAccountControl: String(previous) } };
      const ldap = makeLdap({}, entries);
      ldap.modify.mockImplementation(async (_dn: string, [change]: Array<{ values: string[] }>) => {
        entries[USER_DN] = { userAccountControl: change.values[0] };
      });

      const first = await run(action, ldap, { dn: USER_DN });
      const second = await run(action, ldap, { dn: USER_DN });

      expect(ldap.modify.mock.calls).toEqual([
        [USER_DN, [{ operation: 'replace', attribute: 'userAccountControl', values: [`${next}`] }]],
      ]);
      expect(first).toEqual({
        dn: USER_DN,
        changed: true,
        accountDisabled: action === 'disableUser',
        userAccountControl: next,
        previousUserAccountControl: previous,
      });
      expect(second).toMatchObject({ changed: false, userAccountControl: next });
      await expect(run(action, makeLdap({}, { [USER_DN]: {} }), { dn: USER_DN })).rejects.toThrow(
        `${action}: the entry has no userAccountControl, so it is not a user or computer account`
      );
    });
  });

  describe('resetPassword', () => {
    it('writes unicodePwd as the quoted UTF-16LE password and never returns it', async () => {
      const ldap = makeLdap({}, { [USER_DN]: {} });
      const reset = () => run('resetPassword', ldap, { dn: USER_DN, newPassword: NEW_PASSWORD });

      expect(await reset()).toEqual({ dn: USER_DN, changed: true });
      const [dn, [change]] = ldap.modify.mock.calls[0];
      expect(dn).toBe(USER_DN);
      expect(change.attribute).toBe('unicodePwd');
      expect(change.values[0].equals(Buffer.from(`"${NEW_PASSWORD}"`, 'utf16le'))).toBe(true);
      ldap.modify.mockRejectedValue(withCode('0000052D: Constraint violation', 19));
      await expect(reset()).rejects.toThrow(
        /^resetPassword: 0000052D: Constraint violation \(result 19\)$/
      );
    });
  });

  describe('unlockAccount and forcePasswordChange', () => {
    const LOCKED = 'unlockAccount for an account that is';
    const FORCE = 'forcePasswordChange for';
    it.each([
      [`${LOCKED} locked`, { lockoutTime: '133000000000000000' }, true],
      [`${LOCKED} at 0`, { lockoutTime: '0' }, false],
      [`${LOCKED} never locked`, {}, false],
      [`${FORCE} password last set`, { pwdLastSet: '133000000000000000' }, true],
      [`${FORCE} a change already required`, { pwdLastSet: '0' }, false],
      [`${FORCE} a password that never expires`, { userAccountControl: '66048' }, null],
    ])('%s', async (title, attributes, changed) => {
      const action = title.split(' ')[0];
      const attribute = action === 'unlockAccount' ? 'lockoutTime' : 'pwdLastSet';
      const ldap = account(attributes);
      const result = run(action, ldap, { dn: USER_DN });

      await (changed === null
        ? expect(result).rejects.toThrow(`${action}: the account is set to password never expires`)
        : expect(result).resolves.toEqual({ dn: USER_DN, changed }));
      expect(ldap.modify.mock.calls).toEqual(
        changed ? [[USER_DN, [{ operation: 'replace', attribute, values: ['0'] }]]] : []
      );
    });
  });

  describe('addToGroup and removeFromGroup', () => {
    const entries = { [USER_DN]: {}, [GROUP_DN]: {} };
    const members = { groupDn: GROUP_DN, memberDn: USER_DN };

    it('adds the member DN to the group and fails when the member does not exist', async () => {
      const ldap = makeLdap({}, entries);

      const result = await run('addToGroup', ldap, members);

      expect(ldap.modify).toHaveBeenCalledWith(GROUP_DN, [
        { operation: 'add', attribute: 'member', values: [USER_DN] },
      ]);
      expect(result).toEqual({ ...members, changed: true });

      const noMember = makeLdap({}, { [GROUP_DN]: {} });
      await expect(run('addToGroup', noMember, members)).rejects.toThrow(
        'addToGroup: no entry exists at memberDn'
      );
      expect(noMember.modify).not.toHaveBeenCalled();
    });

    // Active Directory answers 68 and 53 where LDAP says 20 and 16, so those need a membership read.
    const primary = {
      [USER_DN]: { primaryGroupID: '1183' },
      [GROUP_DN]: { primaryGroupToken: '1183' },
    };
    it.each([
      ['addToGroup', 20, entries, [], 0, false],
      ['addToGroup', 68, entries, [{ dn: GROUP_DN }], 1, false],
      ['addToGroup', 68, primary, [], 0, false],
      ['removeFromGroup', 16, entries, [], 0, false],
      ['removeFromGroup', 53, entries, [], 1, false],
      ['addToGroup', 68, entries, [], 1, true],
      ['removeFromGroup', 53, entries, [{ dn: GROUP_DN }], 1, true],
      ['removeFromGroup', 53, primary, [], 0, true],
      ['removeFromGroup', 20, entries, [], 0, true],
    ])(
      '%s on result %s returns changed false only when membership confirms it',
      async (action, code, directory, found, searches, fails) => {
        const ldap = makeLdap({}, directory);
        ldap.modify.mockRejectedValue(withCode('refused', code));
        ldap.searchPage.mockResolvedValue({ entries: found, hasMore: false });
        const result = run(action, ldap, members);

        await (fails
          ? expect(result).rejects.toThrow(`${action}: refused (result ${code})`)
          : expect(result).resolves.toEqual({ ...members, changed: false }));
        expect(ldap.searchPage).toHaveBeenCalledTimes(searches);
      }
    );

    it('confirms membership with the stored, escaped member DN on the group only', async () => {
      const stored = 'CN=Jane (Doe),OU=Staff,DC=example,DC=com';
      const ldap = makeLdap({}, { [USER_DN]: { distinguishedName: stored }, [GROUP_DN]: {} });
      ldap.modify.mockRejectedValue(withCode('not a member', 53));

      await run('removeFromGroup', ldap, members);

      expect(ldap.searchPage).toHaveBeenCalledWith(
        expect.objectContaining({
          baseDn: GROUP_DN,
          scope: 'base',
          filter: '(member=CN=Jane \\28Doe\\29,OU=Staff,DC=example,DC=com)',
        })
      );
    });

    it.each([
      ['groupDn', GROUP_DN],
      ['memberDn', USER_DN],
    ])('checks %s against the exclusion list too', async (label, excludedDns) => {
      const ldap = makeLdap({}, entries);

      await expect(run('removeFromGroup', ldap, members, { excludedDns })).rejects.toThrow(
        `removeFromGroup: ${label} is on the connector's exclusion list`
      );
      expect(ldap.modify).not.toHaveBeenCalled();
    });
  });

  describe('modifyEntry, moveEntry, addEntry and deleteEntry', () => {
    it('sends the changes in order in one request', async () => {
      const ldap = makeLdap({}, { [USER_DN]: {} });

      const result = await run('modifyEntry', ldap, {
        dn: USER_DN,
        changes: [
          { operation: 'replace', attribute: 'description', values: ['Contained'] },
          { operation: 'delete', attribute: 'description' },
        ],
      });

      expect(ldap.modify).toHaveBeenCalledWith(USER_DN, [
        { operation: 'replace', attribute: 'description', values: ['Contained'] },
        { operation: 'delete', attribute: 'description', values: [] },
      ]);
      expect(result).toEqual({ dn: USER_DN, changed: true, attributes: ['description'] });
    });

    it('moves an entry under the new parent keeping an escaped first RDN', async () => {
      const dn = 'CN=Doe\\, Jane,OU=Staff,DC=example,DC=com';
      const ldap = makeLdap({}, { [dn]: {} });

      const result = await run('moveEntry', ldap, {
        dn,
        newParentDn: 'OU=Disabled,DC=example,DC=com',
      });

      expect(ldap.modifyDN).toHaveBeenCalledWith(
        dn,
        'CN=Doe\\, Jane,OU=Disabled,DC=example,DC=com'
      );
      expect(result).toMatchObject({ newDn: 'CN=Doe\\, Jane,OU=Disabled,DC=example,DC=com' });

      ldap.modifyDN.mockClear();
      expect(
        await run('moveEntry', ldap, { dn, newParentDn: 'ou=staff, dc=example, dc=com' })
      ).toEqual({ dn, newDn: dn, changed: false });
      expect(ldap.modifyDN).not.toHaveBeenCalled();
    });

    it.each([
      [
        'on the exclusion list',
        'OU=Vault,DC=example,DC=com',
        "moveEntry: newParentDn is on the connector's exclusion list",
      ],
      ['not a valid DN', '<GUID=1234>', 'moveEntry: newParentDn is not a valid DN'],
    ])('refuses a new parent that is %s before any read', async (_name, newParentDn, message) => {
      const ldap = makeLdap({}, { [USER_DN]: {} });

      await expect(
        run(
          'moveEntry',
          ldap,
          { dn: USER_DN, newParentDn },
          { excludedDns: 'ou=vault,dc=example,dc=com' }
        )
      ).rejects.toThrow(message);
      expect(ldap.read).not.toHaveBeenCalled();
      expect(ldap.modifyDN).not.toHaveBeenCalled();
    });

    it('creates an entry with object classes and single values as lists', async () => {
      const ldap = makeLdap();
      const objectClass = ['top', 'person', 'organizationalPerson', 'user'];

      const result = await run('addEntry', ldap, {
        dn: USER_DN,
        objectClass,
        attributes: { sAMAccountName: 'jdoe', description: ['a', 'b'] },
      });

      expect(result).toEqual({ dn: USER_DN, changed: true });
      expect(ldap.add).toHaveBeenCalledWith(USER_DN, {
        objectClass,
        sAMAccountName: ['jdoe'],
        description: ['a', 'b'],
      });
    });

    it('deletes a leaf entry and reports the refusal for one with children', async () => {
      const ldap = makeLdap({}, { [USER_DN]: {} });

      expect(await run('deleteEntry', ldap, { dn: USER_DN })).toEqual({
        dn: USER_DN,
        changed: true,
      });
      expect(ldap.del).toHaveBeenCalledWith(USER_DN);

      ldap.del.mockRejectedValue(withCode('not leaf', 66));
      await expect(run('deleteEntry', ldap, { dn: USER_DN })).rejects.toThrow(
        'deleteEntry: not leaf (result 66)'
      );
    });
  });
});
