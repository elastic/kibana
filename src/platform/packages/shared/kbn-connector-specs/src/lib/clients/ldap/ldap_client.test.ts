/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Client } from 'ldapts';
import { CONNECTION_LOST_CODE, LdapClient, type LdapSearchRequest } from './ldap_client';
import type { LdapTarget } from './ldap_utils';

const target = (host: string): LdapTarget => ({
  url: `ldaps://${host}:636`,
  hostname: host,
  port: 636,
  startTls: false,
});

const SERVERS = [target('dc1.example.com')];
const GC = [target('gc1.example.com')];

const entries = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({
    dn: `CN=u${from + i},DC=example,DC=com`,
    cn: `u${from + i}`,
  }));

/** A fake ldapts client whose paged search yields the given page sizes. */
const fakeClient = (pageSizes: number[] = []) => {
  const pages = pageSizes.map((size, i) => ({
    searchEntries: entries(
      pageSizes.slice(0, i).reduce((a, b) => a + b, 0),
      size
    ),
  }));
  return {
    isConnected: true,
    isBound: true,
    unbind: jest.fn().mockResolvedValue(undefined),
    search: jest.fn().mockResolvedValue({ searchEntries: [{ dn: 'DC=example,DC=com', cn: 'x' }] }),
    searchPaginated: jest.fn<AsyncGenerator<{ searchEntries: object[] }>, [string, object]>(() =>
      (async function* () {
        yield* pages;
      })()
    ),
    modify: jest.fn().mockResolvedValue(undefined),
    add: jest.fn().mockResolvedValue(undefined),
    del: jest.fn().mockResolvedValue(undefined),
    modifyDN: jest.fn().mockResolvedValue(undefined),
  };
};

type FakeClient = ReturnType<typeof fakeClient>;

const makeLdap = (clients: FakeClient[], readOnly: LdapTarget[] = [], maxBytes?: number) => {
  const queue = [...clients];
  const open = jest.fn(async (targets: LdapTarget[]) => ({
    client: queue.shift() as unknown as Client,
    url: targets[0].url,
  }));
  return { ldap: new LdapClient(open, SERVERS, readOnly, maxBytes), open };
};

const request = (overrides: Partial<LdapSearchRequest> = {}): LdapSearchRequest => ({
  baseDn: 'DC=example,DC=com',
  filter: '(objectClass=user)',
  scope: 'sub',
  pageSize: 2,
  pagesRead: 0,
  sizeLimit: 0,
  ...overrides,
});

describe('LdapClient', () => {
  describe('pooled connection', () => {
    it('re-uses a bound connection', async () => {
      const pooled = fakeClient();
      const { ldap, open } = makeLdap([pooled]);

      await ldap.read('DC=example,DC=com');
      await ldap.read('DC=example,DC=com');

      expect(open).toHaveBeenCalledTimes(1);
    });

    it('opens a new TLS-bound connection when the pooled one is no longer bound', async () => {
      const first = fakeClient();
      const second = fakeClient();
      const { ldap, open } = makeLdap([first, second]);
      await ldap.connect();
      first.isBound = false;

      await ldap.read('DC=example,DC=com');

      expect(open).toHaveBeenCalledTimes(2);
      expect(first.unbind).toHaveBeenCalled();
      expect(first.search).not.toHaveBeenCalled();
      expect(second.search).toHaveBeenCalled();
    });

    it('shares one reconnect between concurrent callers and closes it on close', async () => {
      const [first, second, third] = [fakeClient(), fakeClient(), fakeClient()];
      const { ldap, open } = makeLdap([first, second, third]);
      await ldap.connect();
      first.isBound = false;

      const reads = Promise.all([ldap.read('DC=example,DC=com'), ldap.read('DC=example,DC=com')]);
      await ldap.close();
      await reads;

      expect(open).toHaveBeenCalledTimes(2);
      expect(first.unbind).toHaveBeenCalledTimes(1);
      expect(second.search).toHaveBeenCalledTimes(2);
      expect(second.unbind).toHaveBeenCalledTimes(1);
      expect(third.search).not.toHaveBeenCalled();
    });

    it('marks an operation that broke the socket as a lost connection', async () => {
      const pooled = fakeClient();
      pooled.modify.mockImplementation(async () => {
        pooled.isConnected = false;
        throw new Error('socket closed');
      });
      const { ldap } = makeLdap([pooled]);

      const error = await ldap.modify('CN=a,DC=example,DC=com', []).catch((err) => err);

      expect(error.code).toBe(CONNECTION_LOST_CODE);
      expect(error.message).toBe('The connection to the LDAP server was lost: socket closed');
    });

    it('passes an LDAP result error through unchanged', async () => {
      const pooled = fakeClient();
      const ldapError = Object.assign(new Error('Insufficient access'), { code: 50 });
      pooled.del.mockRejectedValue(ldapError);
      const { ldap } = makeLdap([pooled]);

      await expect(ldap.del('CN=a,DC=example,DC=com')).rejects.toBe(ldapError);
    });
  });

  describe('read', () => {
    it('reads with scope base and returns the entry', async () => {
      const pooled = fakeClient();
      const { ldap } = makeLdap([pooled]);

      const entry = await ldap.read('DC=example,DC=com', ['cn'], ['objectSid']);

      expect(pooled.search).toHaveBeenCalledWith('DC=example,DC=com', {
        scope: 'base',
        filter: '(objectClass=*)',
        attributes: ['cn'],
        explicitBufferAttributes: ['objectSid'],
      });
      expect(entry).toEqual({ dn: 'DC=example,DC=com', attributes: { cn: 'x' } });
    });

    it('returns null when the entry does not exist (result 32)', async () => {
      const pooled = fakeClient();
      pooled.search.mockRejectedValue(Object.assign(new Error('No such object'), { code: 32 }));
      const { ldap } = makeLdap([pooled]);

      expect(await ldap.read('CN=missing,DC=example,DC=com')).toBeNull();
    });
  });

  describe('searchPage', () => {
    it('returns the first page with hasMore on a dedicated connection that is closed after', async () => {
      const pooled = fakeClient();
      const dedicated = fakeClient([2, 2, 1]);
      const { ldap } = makeLdap([pooled, dedicated]);
      await ldap.connect();

      const page = await ldap.searchPage(request());

      expect(page.entries.map(({ dn }) => dn)).toEqual([
        'CN=u0,DC=example,DC=com',
        'CN=u1,DC=example,DC=com',
      ]);
      expect(page.hasMore).toBe(true);
      expect(page.sizeLimitExceeded).toBe(false);
      expect(dedicated.unbind).toHaveBeenCalled();
      expect(pooled.unbind).not.toHaveBeenCalled();
      expect(dedicated.searchPaginated).toHaveBeenCalledWith('DC=example,DC=com', {
        scope: 'sub',
        filter: '(objectClass=user)',
        attributes: undefined,
        explicitBufferAttributes: [],
        paged: { pageSize: 2 },
        sizeLimit: 0,
      });
    });

    it('ignores search references returned with the entries', async () => {
      const dedicated = fakeClient();
      dedicated.searchPaginated.mockImplementation(() =>
        (async function* () {
          yield {
            searchEntries: entries(0, 2),
            searchReferences: [{ uris: ['ldap://other.example.com/DC=other,DC=com'] }],
          };
        })()
      );
      const { ldap } = makeLdap([fakeClient(), dedicated]);
      await ldap.connect();

      const page = await ldap.searchPage(request());

      expect(page.entries.map(({ dn }) => dn)).toEqual([
        'CN=u0,DC=example,DC=com',
        'CN=u1,DC=example,DC=com',
      ]);
      expect(JSON.stringify(page)).not.toContain('other.example.com');
    });

    it('skips the pages already read and reports the last page', async () => {
      const { ldap } = makeLdap([fakeClient([2, 2, 1])]);

      const page = await ldap.searchPage(request({ pagesRead: 2 }));

      expect(page.entries.map(({ dn }) => dn)).toEqual(['CN=u4,DC=example,DC=com']);
      expect(page.hasMore).toBe(false);
    });

    it.each([
      ['a skipped page', [5, 2], 1],
      ['the returned page', [5, 2], 0],
      ['the page read ahead', [2, 5], 0],
    ])('stops at %s above the response limit', async (_name, pageSizes, pagesRead) => {
      const dedicated = fakeClient(pageSizes);
      const { ldap } = makeLdap([dedicated], [], 100);

      await expect(ldap.searchPage(request({ pagesRead }))).rejects.toThrow(
        'a page of the search is 145 bytes, above the 100-byte response limit; request fewer attributes or a smaller pageSize'
      );
      expect(dedicated.unbind).toHaveBeenCalled();
    });

    it('returns an empty last page when the cursor is past the end', async () => {
      const { ldap } = makeLdap([fakeClient([2])]);

      const page = await ldap.searchPage(request({ pagesRead: 3 }));

      expect(page).toEqual({
        entries: [],
        hasMore: false,
        sizeLimitExceeded: false,
        url: 'ldaps://dc1.example.com:636',
      });
    });

    it('asks for one entry more than the size limit and cuts the page at the limit', async () => {
      const dedicated = fakeClient([2, 2]);
      const { ldap } = makeLdap([dedicated]);

      const page = await ldap.searchPage(request({ pagesRead: 1, sizeLimit: 3 }));

      expect(dedicated.searchPaginated.mock.calls[0][1]).toMatchObject({ sizeLimit: 4 });
      expect(page.entries.map(({ dn }) => dn)).toEqual(['CN=u2,DC=example,DC=com']);
      expect(page.sizeLimitExceeded).toBe(true);
      expect(page.hasMore).toBe(false);
    });

    it('does not report the size limit when exactly the limit was found', async () => {
      const { ldap } = makeLdap([fakeClient([2])]);

      const page = await ldap.searchPage(request({ sizeLimit: 2 }));

      expect(page.entries).toHaveLength(2);
      expect(page.sizeLimitExceeded).toBe(false);
    });

    it.each([
      ['more entries match', [2, 2, 1], true],
      ['no more entries match', [2, 2], false],
    ])(
      'ends the paging when the limit is reached at the end of a page and %s',
      async (_name, pageSizes, exceeded) => {
        const { ldap } = makeLdap([fakeClient(pageSizes)]);

        const page = await ldap.searchPage(request({ pagesRead: 1, sizeLimit: 4 }));

        expect(page.entries.map(({ dn }) => dn)).toEqual([
          'CN=u2,DC=example,DC=com',
          'CN=u3,DC=example,DC=com',
        ]);
        expect(page.hasMore).toBe(false);
        expect(page.sizeLimitExceeded).toBe(exceeded);
      }
    );

    it('searches the read-only servers when asked', async () => {
      const { ldap, open } = makeLdap([fakeClient([1])], GC);

      const page = await ldap.searchPage(request({ readOnlyServers: true }));

      expect(open).toHaveBeenCalledWith(GC);
      expect(page.url).toBe('ldaps://gc1.example.com:636');
    });

    it('fails when read-only servers are asked for but none are configured', async () => {
      const { ldap } = makeLdap([]);

      await expect(ldap.searchPage(request({ readOnlyServers: true }))).rejects.toThrow(
        'No read-only servers are configured'
      );
    });
  });

  describe('filterAttributes', () => {
    it('lists the attributes a filter tests, an extensible match without one as empty', async () => {
      const { ldap } = makeLdap([]);

      expect(
        await ldap.filterAttributes(
          '(&(objectClass=user)(|(cn=a*)(!(ms-Mcs-AdmPwd=*)))(member:1.2.840.113556.1.4.1941:=CN=x)(:dn:2.5.13.5:=y))'
        )
      ).toEqual(['objectClass', 'cn', 'ms-Mcs-AdmPwd', 'member', '']);
    });

    it('names the filter when it cannot be parsed', async () => {
      const { ldap } = makeLdap([]);

      await expect(ldap.filterAttributes('(((')).rejects.toThrow(
        /^the filter is not valid: Unbalanced parens/
      );
    });
  });

  describe('writes', () => {
    it('sends a modify with one change per attribute and passes add, delete and modifyDN on', async () => {
      const pooled = fakeClient();
      const { ldap } = makeLdap([pooled]);
      const dn = 'CN=a,DC=example,DC=com';

      await ldap.modify(dn, [{ operation: 'replace', attribute: 'description', values: ['x'] }]);
      await ldap.add(dn, { objectClass: ['top'] });
      await ldap.del(dn);
      await ldap.modifyDN('CN=a,OU=A,DC=example,DC=com', 'CN=a,OU=B,DC=example,DC=com');

      const [modifiedDn, changes] = pooled.modify.mock.calls[0];
      expect(modifiedDn).toBe(dn);
      expect(changes).toHaveLength(1);
      expect(changes[0].operation).toBe('replace');
      expect(changes[0].modification.type).toBe('description');
      expect(changes[0].modification.values).toEqual(['x']);
      expect(pooled.add).toHaveBeenCalledWith(dn, { objectClass: ['top'] });
      expect(pooled.del).toHaveBeenCalledWith(dn);
      expect(pooled.modifyDN).toHaveBeenCalledWith(
        'CN=a,OU=A,DC=example,DC=com',
        'CN=a,OU=B,DC=example,DC=com'
      );
    });
  });
});
