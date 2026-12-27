/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { firewallActions } from './firewall_actions';
import { answering, API_URL, NOT_OPNSENSE, PORTAL_PAGE, run } from './test_helpers';

const { listFirewallRules, listStates, killStatesByIp, killStateById } = firewallActions;
const ip = '192.0.2.1';

// The answers of OPNsense 26.7.11, from FilterController.php, FirewallController.php, and
// lib/states.py in opnsense/core.
const RULE = {
  uuid: 'c3f1f3b2-0d0e-4c43-8a4f-5b6c7d8e9f00',
  enabled: '1',
  action: 'block',
  quick: '1',
  interface: 'wan',
  direction: 'in',
  ipprotocol: 'inet46',
  source_net: 'elastic_blocklist',
  source_not: '0',
  destination_net: 'any',
  description: 'Blocked by Kibana',
  pf_rules: 2,
};
// OPNsense adds the first lines of each alias to the rule, for its own web interface.
const ALIAS_CONTENT = {
  alias_meta_source_net: [
    {
      uuid: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
      summary: '<strong>Feed</strong><br/>https://feeds.example.com/ips.txt?apikey=secret',
      description: 'Feed',
      value: 'elastic_blocklist',
      '%value': 'elastic_blocklist',
      isAlias: true,
    },
  ],
  alias_meta_destination_net: [{ value: 'any', '%value': 'any', isAlias: false, description: '' }],
};
// The base64 text of {"created":{"username":"root@192.0.2.1"}}.
const AUDIT = 'eyJjcmVhdGVkIjp7InVzZXJuYW1lIjoicm9vdEAxOTIuMC4yLjEifX0=';
const AUTOMATIC_RULE = {
  enabled: '1',
  action: 'block',
  quick: false,
  legacy: true,
  is_automatic: true,
  description: 'Default deny / state violation rule',
};
const STATE = {
  label: '',
  descr: '',
  nat_addr: null,
  iface: 'vtnet0',
  interface: 'WAN',
  proto: 'tcp',
  ipproto: 'ipv4',
  direction: 'in',
  src_addr: ip,
  src_port: '51000',
  dst_addr: '198.51.100.7',
  dst_port: '443',
  state: 'ESTABLISHED:ESTABLISHED',
  id: 'a1b2c3d400000001/5e6f7a8b',
};
const page = (...rows: unknown[]) => ({ total: 7, rowCount: rows.length, current: 1, rows });

describe('OPNsense firewall actions', () => {
  describe('listFirewallRules', () => {
    it('returns the rules in order, without alias contents and administrator names', async () => {
      const request = answering(page(AUTOMATIC_RULE, { ...RULE, ...ALIAS_CONTENT, audit: AUDIT }));
      const input = { search: 'wan elastic_blocklist', limit: 5, page: 2 };
      await expect(run(listFirewallRules, request, input)).resolves.toEqual({
        total: 7,
        rules: [AUTOMATIC_RULE, RULE],
      });
      expect(request.mock.calls).toEqual([
        [
          {
            method: 'POST',
            url: `${API_URL}/firewall/filter/search_rule`,
            data: {
              searchPhrase: 'wan elastic_blocklist',
              rowCount: 5,
              current: 2,
              show_all: '1',
            },
          },
        ],
      ]);
    });

    it('sends no search when there is none', async () => {
      const request = answering(page());
      await run(listFirewallRules, request, {});
      expect(JSON.stringify(request.mock.calls[0][0].data)).toBe(
        '{"rowCount":20,"current":1,"show_all":"1"}'
      );
    });
  });

  describe('listStates', () => {
    it('returns the connections as OPNsense sends them', async () => {
      const request = answering(page(STATE));
      await expect(run(listStates, request, { ip })).resolves.toEqual({
        total: 7,
        states: [STATE],
      });
      expect(request.mock.calls).toEqual([
        [
          {
            method: 'POST',
            url: `${API_URL}/diagnostics/firewall/query_states`,
            data: { searchPhrase: ip, rowCount: 50, current: 1 },
          },
        ],
      ]);
    });

    it('returns an empty list when no connection is open', async () => {
      const request = answering({ rows: [], rowCount: 0, total: 0, current: 1 });
      await expect(run(listStates, request, { ip })).resolves.toEqual({ total: 0, states: [] });
    });

    it('fails when OPNsense could not read its connections', async () => {
      const request = answering({ rows: [], rowCount: 0, total: 0, current: 0 });
      await expect(run(listStates, request, { ip })).rejects.toThrow(
        'OPNsense could not read its open connections.'
      );
    });
  });

  it.each([
    [listFirewallRules, {}],
    [listStates, { ip }],
  ])('does not read a sign-in page as an empty list', async (action, input) => {
    await expect(run(action, answering(PORTAL_PAGE), input)).rejects.toThrow(NOT_OPNSENSE);
  });

  describe('killStatesByIp', () => {
    it.each([3, 0])('returns the %d connections that OPNsense found', async (count) => {
      const request = answering({ result: 'ok', dropped_states: count });
      await expect(run(killStatesByIp, request, { ip })).resolves.toEqual({
        ip,
        dropped_states: count,
      });
      expect(request.mock.calls).toEqual([
        [
          {
            method: 'POST',
            url: `${API_URL}/diagnostics/firewall/kill_states`,
            data: { filter: ip },
          },
        ],
      ]);
    });

    it.each([
      [{ result: 'failed' }, 'OPNsense refused the request: failed'],
      [PORTAL_PAGE, NOT_OPNSENSE],
    ])('does not report %j as done', async (body, message) => {
      const request = answering(body);
      await expect(run(killStatesByIp, request, { ip })).rejects.toThrow(message);
      expect(request).toHaveBeenCalledTimes(1);
    });
  });

  describe('killStateById', () => {
    // OPNsense returns the output of pfctl, which ends with line breaks. The text is empty when the
    // command gave no answer.
    it.each([
      ['killed 1 states\n\n\n', 'killed 1 states'],
      ['killed 0 states\n\n\n', 'killed 0 states'],
      ['', ''],
    ])('splits the id in two, and returns the text %j as %j', async (text, result) => {
      const request = answering({ result: text });
      const stateId = 'a1b2/c3d4';
      await expect(run(killStateById, request, { stateId })).resolves.toEqual({ stateId, result });
      expect(request.mock.calls).toEqual([
        [
          {
            method: 'POST',
            url: `${API_URL}/diagnostics/firewall/del_state/a1b2/c3d4`,
            // OPNsense answers an empty JSON body with HTTP 400.
            data: {},
          },
        ],
      ]);
    });

    it('does not report a sign-in page as done', async () => {
      const request = answering(PORTAL_PAGE);
      await expect(run(killStateById, request, { stateId: 'a1b2/c3d4' })).rejects.toThrow(
        NOT_OPNSENSE
      );
    });
  });
});
