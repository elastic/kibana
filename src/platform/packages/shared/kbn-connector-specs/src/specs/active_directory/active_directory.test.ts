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
import type { LdapSearchPage } from '../../lib/clients/ldap/ldap_client';
import { ActiveDirectoryConnector } from './active_directory';
import { encodeCursor } from './ad_utils';

const BASE_DN = 'DC=example,DC=com';
const USER_DN = 'CN=Jane Doe,OU=Staff,DC=example,DC=com';
const URL = 'ldaps://dc1.example.com:636';

const withCode = (message: string, code: number) => Object.assign(new Error(message), { code });

const defined = <T>(value: T | undefined, name: string): T => {
  if (value === undefined) throw new Error(`Active Directory spec is missing ${name}`);
  return value;
};

// objectSid S-1-5-21-1-2-3-1105
const userSid = () =>
  Buffer.from('010500000000000515000000010000000200000003000000' + '51040000', 'hex');

const page = (overrides: Partial<LdapSearchPage> = {}): LdapSearchPage => ({
  entries: [],
  hasMore: false,
  sizeLimitExceeded: false,
  url: URL,
  ...overrides,
});

const makeLdap = (
  overrides: Record<string, unknown> = {},
  entries: Record<string, Record<string, string | string[]>> = {}
) => ({
  url: URL,
  hasReadOnlyServers: false,
  maxResponseBytes: 1024 * 1024,
  read: jest.fn(async (...args: unknown[]) => {
    const dn = String(args[0]);
    return entries[dn] ? { dn, attributes: entries[dn] } : null;
  }),
  searchPage: jest.fn().mockResolvedValue(page()),
  filterAttributes: jest.fn().mockResolvedValue([]),
  ...overrides,
});

const makeContext = (ldap: unknown, config: Record<string, unknown> = {}) =>
  ({
    config: { domainControllerUrls: URL, baseDn: BASE_DN, ...config },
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

describe('ActiveDirectoryConnector', () => {
  const configSchema = defined(ActiveDirectoryConnector.schema, 'a config schema');
  const input = (action: string) =>
    defined(ActiveDirectoryConnector.actions[action].input, `an input for ${action}`);

  describe('metadata and config', () => {
    it('keeps risky actions from agents', () => {
      expect(
        Object.entries(ActiveDirectoryConnector.actions)
          .filter(([, action]) => !action.isTool)
          .map(([name]) => name)
          .sort()
      ).toEqual([
        'addEntry',
        'deleteEntry',
        'forcePasswordChange',
        'modifyEntry',
        'moveEntry',
        'resetPassword',
        'unlockAccount',
      ]);
    });

    const config = (overrides: Record<string, unknown> = {}) => ({
      domainControllerUrls: 'ldaps://dc1.example.com',
      baseDn: BASE_DN,
      ...overrides,
    });

    it('accepts ldaps and ldap URLs and defaults adminCount protection to on', () => {
      const result = configSchema.parse(
        config({
          domainControllerUrls: 'ldaps://dc1.example.com, ldap://dc2.example.com:389',
          globalCatalogUrls: '',
        })
      ) as Record<string, unknown>;
      expect(result.protectAdminCountAccounts).toBe('on');
    });

    it.each([
      ['an http URL', { domainControllerUrls: 'http://dc1.example.com' }],
      ['an empty URL list', { domainControllerUrls: ' ' }],
      ['a URL with a path', { domainControllerUrls: 'ldaps://dc1.example.com/DC=example' }],
      ['an invalid Global Catalog URL', { globalCatalogUrls: 'ftp://gc.example.com' }],
      ['a blank base DN', { baseDn: '  ' }],
      ['a protection value other than off and on', { protectAdminCountAccounts: 'true' }],
    ])('rejects %s', (_name, overrides) => {
      expect(configSchema.safeParse(config(overrides)).success).toBe(false);
    });

    it('accepts a CA certificate of 65536 characters and refuses one more', () => {
      const parse = (length: number) =>
        configSchema.safeParse(config({ caCertificate: 'x'.repeat(length) }));
      expect(parse(65536).success).toBe(true);
      expect(parse(65537).error?.issues).toEqual([
        expect.objectContaining({ code: 'too_big', maximum: 65536, path: ['caCertificate'] }),
      ]);
    });
  });

  describe('test handler', () => {
    const rootDse: LdapEntry = {
      dn: '',
      attributes: { defaultNamingContext: BASE_DN, dnsHostName: 'dc1.example.com' },
    };
    const runTest = (ldap: unknown) =>
      defined(ActiveDirectoryConnector.test, 'a test').handler(makeContext(ldap));

    it('reads the root DSE and the base DN', async () => {
      const ldap = makeLdap({
        read: jest.fn(async (dn: string) =>
          dn === '' ? rootDse : { dn: BASE_DN, attributes: {} }
        ),
      });

      expect(await runTest(ldap)).toEqual({
        message: `Connected to ${URL} and read ${BASE_DN}`,
        url: URL,
        defaultNamingContext: BASE_DN,
        dnsHostName: 'dc1.example.com',
      });
      expect(ldap.read).toHaveBeenCalledWith(BASE_DN, ['distinguishedName']);
    });

    it.each([
      ['does not exist', async (dn: string) => (dn === '' ? rootDse : null)],
      [
        'cannot be read (result 50)',
        async (dn: string) => {
          if (dn === '') return rootDse;
          throw withCode('Insufficient access', 50);
        },
      ],
    ])('fails with a clear message when the base DN %s', async (_name, read) => {
      await expect(runTest(makeLdap({ read: jest.fn(read) }))).rejects.toThrow(
        `Connected and bound, but the service account cannot read the base DN ${BASE_DN}: check that it exists and that the account has read permission on it`
      );
    });

    it('fails when the bind is rejected while building the client', async () => {
      const ctx = {
        ...makeContext(null),
        getClient: jest.fn().mockRejectedValue(withCode('rejected bind', 49)),
      } as unknown as ActionContext;

      await expect(defined(ActiveDirectoryConnector.test, 'a test').handler(ctx)).rejects.toThrow(
        'rejected bind'
      );
    });

    it.each([
      ['the root DSE', ''],
      ['the base DN', BASE_DN],
    ])(
      'names the test in an LDAP error while reading %s, without the NUL byte',
      async (_n, bad) => {
        const ldap = makeLdap({
          read: jest.fn(async (dn: string) => {
            if (dn === bad) throw withCode("RefErr: ref 1: 'other.example'\n\u0000 Code: 0xa", 10);
            return rootDse;
          }),
        });

        const error = await runTest(ldap).catch((err) => err);

        expect(error.message).toBe("test: RefErr: ref 1: 'other.example'\n Code: 0xa (result 10)");
      }
    );
  });

  describe('input schemas', () => {
    const DN = 'CN=a,DC=example,DC=com';

    it.each([
      ['unicodePwd;binary', 'use resetPassword'],
      ['userAccountControl', 'use disableUser or enableUser'],
      ['MEMBER', 'use addToGroup or removeFromGroup'],
      ['pwdLastSet', 'use forcePasswordChange'],
      ['lockoutTime', 'use unlockAccount'],
      ['adminCount', 'the connector does not change it'],
      ['primaryGroupID', 'the connector does not change it'],
      ['UserPassword', 'use resetPassword'],
      [' 2.5.4.31;binary', ''],
      ['oid.2.5.4.31', ''],
    ])('refuses %s in modifyEntry and addEntry', (attribute, hint) => {
      const messages = [
        input('modifyEntry').safeParse({ dn: DN, changes: [{ operation: 'delete', attribute }] }),
        input('addEntry').safeParse({
          dn: DN,
          objectClass: ['top'],
          attributes: { [attribute]: '' },
        }),
      ].map((result) => result.error?.issues[0].message);
      const name = attribute.trim();
      expect(messages).toEqual(
        ['changed with modifyEntry', 'set with addEntry'].map((verb) =>
          hint
            ? `${name} cannot be ${verb}; ${hint}`
            : `${verb.split(' ')[2]}: name attributes by their LDAP display name, not by an OID (${name})`
        )
      );
    });

    it.each([
      [
        'objectClass in addEntry attributes',
        'addEntry',
        { dn: DN, objectClass: ['top'], attributes: { objectClass: 'x' } },
        'Set objectClass with the objectClass input',
      ],
      [
        'an add change without a value',
        'modifyEntry',
        { dn: DN, changes: [{ operation: 'add', attribute: 'description' }] },
        'operation add needs at least one value',
      ],
    ])('refuses %s', (_name, action, value, message) => {
      const result = input(action).safeParse(value);
      expect(result.success).toBe(false);
      expect(JSON.stringify(result.error)).toContain(message);
    });

    const values = (count: number) => Array.from({ length: count }, () => 'x');

    it.each([
      [
        'modifyEntry values',
        'modifyEntry',
        (n: number) => ({
          dn: DN,
          changes: [{ operation: 'replace', attribute: 'description', values: values(n) }],
        }),
        100,
        { code: 'too_big', maximum: 100, path: ['changes', 0, 'values'] },
      ],
      [
        'addEntry attributes',
        'addEntry',
        (n: number) => ({
          dn: DN,
          objectClass: ['top'],
          attributes: Object.fromEntries(
            values(n).map((value, i) => [`extensionAttribute${i}`, value])
          ),
        }),
        100,
        { code: 'custom', message: 'At most 100 attributes', path: ['attributes'] },
      ],
      [
        'an addEntry value in a list',
        'addEntry',
        (n: number) => ({
          dn: DN,
          objectClass: ['top'],
          attributes: { description: ['x'.repeat(n)] },
        }),
        4096,
        { code: 'too_big', maximum: 4096, path: ['attributes', 'description', 0] },
      ],
    ])('accepts %s at the limit and refuses one more', (_name, action, build, limit, issue) => {
      expect(input(action).safeParse(build(limit)).success).toBe(true);
      expect(input(action).safeParse(build(limit + 1)).error?.issues).toEqual([
        expect.objectContaining(issue),
      ]);
    });

    it('applies search defaults and bounds the page size and size limit', () => {
      const search = (extra: Record<string, unknown>) =>
        input('searchEntries').safeParse({ filter: '(cn=a)', ...extra }).success;

      expect(input('searchEntries').parse({ filter: '(cn=a)' })).toEqual({
        filter: '(cn=a)',
        scope: 'sub',
        pageSize: 100,
        sizeLimit: 1000,
        useGlobalCatalog: false,
      });
      const ok = [{ sizeLimit: 10000 }, { pageSize: 1000 }].map(search);
      const refused = [{ sizeLimit: 0 }, { sizeLimit: 10001 }, { pageSize: 1001 }].map(search);
      expect([...ok, ...refused]).toEqual([true, true, false, false, false]);
    });
  });

  describe('searchEntries', () => {
    it('returns one page with a cursor and formats objectSid and objectGUID', async () => {
      const guid = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
      const ldap = makeLdap({
        searchPage: jest.fn().mockResolvedValue(
          page({
            entries: [
              {
                dn: USER_DN,
                attributes: { cn: 'Jane Doe', objectSid: userSid(), objectGUID: guid },
              },
            ],
            hasMore: true,
          })
        ),
      });

      const result = await run('searchEntries', ldap, {
        filter: '(sAMAccountName=jdoe)',
        pageSize: 1,
      });

      expect(ldap.searchPage).toHaveBeenCalledWith({
        baseDn: BASE_DN,
        filter: '(sAMAccountName=jdoe)',
        scope: 'sub',
        attributes: undefined,
        binaryAttributes: ['objectSid', 'objectGUID'],
        pageSize: 1,
        pagesRead: 0,
        sizeLimit: 1000,
        readOnlyServers: false,
      });
      expect(result).toEqual({
        entries: [
          {
            dn: USER_DN,
            attributes: {
              cn: 'Jane Doe',
              objectSid: 'S-1-5-21-1-2-3-1105',
              objectGUID: '33221100-5544-7766-8899-aabbccddeeff',
            },
          },
        ],
        count: 1,
        hasMore: true,
        cursor: encodeCursor(1),
        sizeLimitExceeded: false,
        target: URL,
        redactedAttributes: [],
      });
    });

    it('never requests or returns secret attributes and lists them', async () => {
      const ldap = makeLdap({
        searchPage: jest.fn().mockResolvedValue(
          page({
            entries: [
              {
                dn: USER_DN,
                attributes: { cn: 'Jane Doe', 'msLAPS-Password': 'secret', '*': [] },
              },
            ],
          })
        ),
      });

      const result = await run('searchEntries', ldap, {
        filter: '(cn=*)',
        attributes: ['*', 'MS-MCS-ADMPWD;binary'],
      });

      expect(ldap.searchPage.mock.calls[0][0].attributes).toEqual(['*']);
      expect(result).toMatchObject({
        entries: [{ dn: USER_DN, attributes: { cn: 'Jane Doe' } }],
        redactedAttributes: ['MS-MCS-ADMPWD;binary', 'msLAPS-Password'],
      });
      expect(JSON.stringify(result)).not.toContain('secret');

      await run('searchEntries', ldap, { filter: '(cn=*)', attributes: ['unicodePwd'] });
      expect(ldap.searchPage.mock.calls[1][0].attributes).toEqual(['1.1']);
    });

    it.each([
      [
        ['cn', 'msFVE-RecoveryPassword'],
        'searchEntries: the filter tests msFVE-RecoveryPassword, which holds secrets the connector never reads; remove it from the filter',
      ],
      [
        ['1.2.840.113556.1.4.90'],
        'searchEntries: name attributes in the filter by their LDAP display name, not by an OID (1.2.840.113556.1.4.90)',
      ],
      [[''], 'searchEntries: an extensible match in the filter must name an attribute'],
    ])('refuses a filter that tests %j before searching', async (names, message) => {
      const ldap = makeLdap({ filterAttributes: jest.fn().mockResolvedValue(names) });

      await expect(run('searchEntries', ldap, { filter: '(cn=*)' })).rejects.toThrow(message);
      expect(ldap.searchPage).not.toHaveBeenCalled();
    });

    it('refuses a cursor that would skip the first 10000 entries', async () => {
      const ldap = makeLdap();
      const search = (pages: number) =>
        run('searchEntries', ldap, {
          filter: '(cn=*)',
          pageSize: 1000,
          cursor: encodeCursor(pages),
        });

      await expect(search(10)).rejects.toThrow(
        'searchEntries: paging stops after the first 10000 entries, because every page runs the search again; narrow the filter or the base DN'
      );
      expect(ldap.searchPage).not.toHaveBeenCalled();
      await search(9);
      expect(ldap.searchPage).toHaveBeenCalledTimes(1);
    });

    it('refuses a page above the response size limit', async () => {
      const ldap = makeLdap({
        maxResponseBytes: 500,
        searchPage: jest
          .fn()
          .mockResolvedValue(
            page({ entries: [{ dn: USER_DN, attributes: { description: 'x'.repeat(600) } }] })
          ),
      });

      await expect(run('searchEntries', ldap, { filter: '(cn=*)' })).rejects.toThrow(
        /^searchEntries: the result is \d+ bytes, above the 500-byte response limit; request fewer attributes or a smaller pageSize$/
      );
    });

    it.each(['bm90IGpzb24=', encodeCursor(0), Buffer.from('{"pagesRead":1.5}').toString('base64')])(
      'rejects an invalid cursor %s',
      async (cursor) => {
        await expect(
          run('searchEntries', makeLdap(), { filter: '(cn=*)', cursor })
        ).rejects.toThrow(
          'searchEntries: the cursor is not valid; start the search again without a cursor'
        );
      }
    );

    it('passes the base DN, cursor, size limit and Global Catalog choice on, and needs Global Catalog URLs', async () => {
      const ldap = makeLdap({
        hasReadOnlyServers: true,
        searchPage: jest.fn().mockResolvedValue(page({ sizeLimitExceeded: true })),
      });
      const search = {
        filter: '(cn=*)',
        baseDn: 'OU=Staff,DC=example,DC=com',
        cursor: encodeCursor(2),
        sizeLimit: 5,
        useGlobalCatalog: true,
      };

      const result = await run('searchEntries', ldap, search);

      expect(ldap.searchPage.mock.calls[0][0]).toMatchObject({
        baseDn: 'OU=Staff,DC=example,DC=com',
        pagesRead: 2,
        sizeLimit: 5,
        readOnlyServers: true,
      });
      expect(result).toMatchObject({ sizeLimitExceeded: true, hasMore: false, cursor: null });
      const withoutGc = makeLdap();
      await expect(run('searchEntries', withoutGc, search)).rejects.toThrow(
        'searchEntries: useGlobalCatalog needs Global Catalog URLs in the connector settings'
      );
      expect(withoutGc.searchPage).not.toHaveBeenCalled();
    });
  });

  describe('getEntry', () => {
    it('returns account flags, null flags for a non-account, and found false', async () => {
      const account: LdapEntry = {
        dn: USER_DN,
        attributes: { userAccountControl: '514', 'msDS-User-Account-Control-Computed': '16' },
      };
      const ou: LdapEntry = { dn: 'OU=Staff,DC=example,DC=com', attributes: { ou: 'Staff' } };
      const ldap = makeLdap({
        read: jest.fn().mockResolvedValueOnce(account).mockResolvedValueOnce(ou),
      });

      expect(await run('getEntry', ldap, { dn: USER_DN })).toMatchObject({
        found: true,
        dn: USER_DN,
        accountDisabled: true,
        lockedOut: true,
      });
      expect(ldap.read).toHaveBeenCalledWith(
        USER_DN,
        ['*', 'msDS-User-Account-Control-Computed'],
        ['objectSid', 'objectGUID']
      );
      expect(await run('getEntry', ldap, { dn: ou.dn, attributes: ['ou'] })).toMatchObject({
        found: true,
        accountDisabled: null,
        lockedOut: null,
      });
      expect(await run('getEntry', makeLdap(), { dn: USER_DN })).toEqual({
        found: false,
        dn: USER_DN,
      });
    });

    it('reads both flags and the stored DN for a named attribute list and returns only those', async () => {
      const ldap = makeLdap({
        read: jest.fn().mockResolvedValue({
          dn: USER_DN.toLowerCase(),
          attributes: {
            distinguishedName: USER_DN,
            sAMAccountName: 'jdoe',
            userAccountControl: '512',
            'msDS-User-Account-Control-Computed': '0',
            unicodePwd: 'secret',
          },
        }),
      });

      const result = await run('getEntry', ldap, {
        dn: USER_DN.toLowerCase(),
        attributes: ['sAMAccountName', 'unicodePwd'],
      });

      expect(ldap.read.mock.calls[0][1]).toEqual([
        'sAMAccountName',
        'userAccountControl',
        'msDS-User-Account-Control-Computed',
        'distinguishedName',
      ]);
      expect(result).toEqual({
        found: true,
        dn: USER_DN,
        accountDisabled: false,
        lockedOut: false,
        redactedAttributes: ['unicodePwd'],
        attributes: { sAMAccountName: 'jdoe' },
      });
    });
  });
});
