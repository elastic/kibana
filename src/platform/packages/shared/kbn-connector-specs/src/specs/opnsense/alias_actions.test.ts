/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { aliasActions } from './alias_actions';
import { answering, API_URL, NOT_OPNSENSE, PORTAL_PAGE, run } from './test_helpers';

const { listAliases, listAliasAddresses, findAliasesByIp, blockIp, unblockIp } = aliasActions;
const alias = 'elastic_blocklist';
const ip = '192.0.2.1';

// The answers of OPNsense 26.7.11, from AliasController.php, AliasUtilController.php,
// list_table.py, and find_table_references.py in opnsense/core.
const ALIAS = {
  uuid: '7a1c4c0e-54a4-4a3b-9b6e-1d2f3a4b5c6d',
  enabled: '1',
  name: alias,
  type: 'urltable',
  '%type': 'URL Table (IPs)',
  authtype: 'Basic',
  username: 'feed',
  password: 'feed-password',
  content: 'https://feed.example.com/list.txt',
  description: 'Blocked by Kibana',
  current_items: '2',
  last_updated: '2026-12-08T10:00:00.000000',
};
const ADDRESSES = {
  total: 2,
  rowCount: 2,
  current: 1,
  rows: [
    { ip, in_block_p: 12, in_block_b: 720 },
    { ip: '2001:db8::10', in_block_p: 0, in_block_b: 0 },
  ],
};

describe('OPNsense alias actions', () => {
  describe('listAliases', () => {
    it('returns chosen fields only, never the credentials or the content of an alias', async () => {
      const request = answering({ total: 1, rowCount: 1, current: 1, rows: [ALIAS] });
      await expect(run(listAliases, request, {})).resolves.toEqual({
        total: 1,
        aliases: [
          {
            uuid: ALIAS.uuid,
            name: alias,
            type: 'urltable',
            enabled: '1',
            description: 'Blocked by Kibana',
            current_items: '2',
            last_updated: '2026-12-08T10:00:00.000000',
          },
        ],
      });
      expect(request.mock.calls).toEqual([
        [
          {
            method: 'GET',
            url: `${API_URL}/firewall/alias/search_item`,
            params: { rowCount: 50, current: 1 },
          },
        ],
      ]);
    });

    it('reads another page', async () => {
      const request = answering({ total: 1, rowCount: 0, current: 3, rows: [] });
      await expect(run(listAliases, request, { limit: 10, page: 3 })).resolves.toEqual({
        total: 1,
        aliases: [],
      });
      expect(request.mock.calls[0][0].params).toEqual({ rowCount: 10, current: 3 });
    });
  });

  describe('listAliasAddresses', () => {
    it('returns the addresses without their counters', async () => {
      const request = answering(ADDRESSES);
      const input = { alias, search: '192.0.2.', limit: 10, page: 2 };
      await expect(run(listAliasAddresses, request, input)).resolves.toEqual({
        alias,
        total: 2,
        addresses: [ip, '2001:db8::10'],
      });
      expect(request.mock.calls).toEqual([
        [
          {
            method: 'POST',
            url: `${API_URL}/firewall/alias_util/list/elastic_blocklist`,
            data: { searchPhrase: '192.0.2.', rowCount: 10, current: 2 },
          },
        ],
      ]);
    });

    it('sends no search when there is none, and encodes the alias', async () => {
      const request = answering(ADDRESSES);
      await run(listAliasAddresses, request, { alias: '../flush?x' });
      const [{ url, data }] = request.mock.calls[0];
      expect(url).toBe(`${API_URL}/firewall/alias_util/list/..%2Fflush%3Fx`);
      expect(JSON.stringify(data)).toBe('{"rowCount":100,"current":1}');
    });
  });

  it.each([
    [listAliases, {}],
    [listAliasAddresses, { alias }],
  ])('does not read a sign-in page as an empty list', async (action, input) => {
    await expect(run(action, answering(PORTAL_PAGE), input)).rejects.toThrow(NOT_OPNSENSE);
  });

  describe('findAliasesByIp', () => {
    it.each([
      [ip, ip, [alias, 'bogons']],
      ['2001:DB8::10', '2001:db8::10', []],
    ])('looks for %s', async (input, sent, matches) => {
      const request = answering({ status: 'ok', matches });
      await expect(run(findAliasesByIp, request, { ip: input })).resolves.toEqual({
        ip: sent,
        aliases: matches,
      });
      expect(request.mock.calls).toEqual([
        [
          {
            method: 'POST',
            url: `${API_URL}/firewall/alias_util/find_references`,
            data: { ip: sent },
          },
        ],
      ]);
    });

    it('fails when OPNsense refuses the address with HTTP 200', async () => {
      const request = answering({ status: 'Invalid IP specified!' });
      await expect(run(findAliasesByIp, request, { ip })).rejects.toThrow(
        'OPNsense refused the request: Invalid IP specified!'
      );
    });
  });

  describe.each([
    ['blockIp', blockIp, 'add'],
    ['unblockIp', unblockIp, 'delete'],
  ])('%s', (_name, action, command) => {
    it.each([
      [ip, ip],
      ['2001:DB8:0:0:0:0:0:10', '2001:db8::10'],
      ['::ffff:cb00:710a', '::ffff:203.0.113.10'],
    ])('sends %s once', async (input, sent) => {
      const request = answering({ status: 'done' });
      await expect(run(action, request, { alias, ip: input })).resolves.toEqual({
        alias,
        ip: sent,
        status: 'done',
      });
      expect(request.mock.calls).toEqual([
        [
          {
            method: 'POST',
            url: `${API_URL}/firewall/alias_util/${command}/elastic_blocklist`,
            data: { address: sent },
          },
        ],
      ]);
    });

    it.each([
      [
        { status: 'failed', status_msg: 'nonexistent alias elastic_blocklist' },
        'OPNsense refused the request: nonexistent alias elastic_blocklist',
      ],
      [{ status: 'not_an_address' }, 'OPNsense refused the request: not_an_address'],
      [{ status: 'failed' }, 'OPNsense refused the request: failed'],
      [PORTAL_PAGE, NOT_OPNSENSE],
    ])('does not report %j as done', async (body, message) => {
      const request = answering(body);
      await expect(run(action, request, { alias, ip })).rejects.toThrow(message);
      expect(request).toHaveBeenCalledTimes(1);
    });
  });

  it('never sends the word that empties a whole alias', async () => {
    const request = jest.fn();
    await expect(run(unblockIp, request, { alias, ip: 'ALL' })).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
});
