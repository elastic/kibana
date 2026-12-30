/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  BASE,
  expectInputs,
  groupResponse,
  mockCtx,
  okResponse,
  readNotFound,
  runAction,
  sentRequests,
} from './test_helpers';

describe('list actions', () => {
  it('listVdoms sends scope, start and count in the query', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(okResponse({ results: [{ name: 'root' }] })),
    });
    const result = await runAction('listVdoms', ctx, { scope: 'global', start: 0, count: 10 });
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'GET',
      url: `${BASE}/cmdb/system/vdom`,
      params: { scope: 'global', start: 0, count: 10 },
    });
    expect(result).toMatchObject({
      results: [{ name: 'root' }],
      returned: 1,
      nextStart: 1,
      limitReached: false,
    });
  });

  it('listFirewallAddresses lists a page, and reads one object by its encoded name', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(okResponse({ results: [] })) });
    await runAction('listFirewallAddresses', ctx, {
      filter: 'name=@block',
      format: 'name|subnet',
      start: 5,
      count: 10,
      vdom: 'root',
    });
    await runAction('listFirewallAddresses', ctx, { name: 'G Suite' });
    const sent = sentRequests(ctx);
    expect(sent[0]).toMatchObject({
      url: `${BASE}/cmdb/firewall/address`,
      params: { filter: 'name=@block', format: 'name|subnet', start: 5, count: 10, vdom: 'root' },
    });
    expect(sent[1].url).toBe(`${BASE}/cmdb/firewall/address/G%20Suite`);
    expect(sent[1].params).not.toHaveProperty('count');
  });

  it('listAddressGroups reads one group by name and reports a full page as possibly cut', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(groupResponse([])) });
    await runAction('listAddressGroups', ctx, { name: 'FQDN Block Domain', vdom: 'root' });
    expect(sentRequests(ctx)[0]).toMatchObject({
      url: `${BASE}/cmdb/firewall/addrgrp/FQDN%20Block%20Domain`,
      params: { vdom: 'root' },
    });
    const full = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(okResponse({ results: [{}, {}], limit_reached: true, next_idx: 9 })),
    });
    expect(await runAction('listAddressGroups', full, { count: 2, start: 4 })).toMatchObject({
      limitReached: true,
      nextIdx: 9,
      nextStart: 6,
    });
  });

  it('listFirewallPolicies reads one policy by id without a table limitReached', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(okResponse({ results: [{ policyid: 7 }], limit_reached: true })),
    });
    const result = await runAction('listFirewallPolicies', ctx, { policyid: 7 });
    expect(sentRequests(ctx)[0].url).toBe(`${BASE}/cmdb/firewall/policy/7`);
    expect(result.limitReached).toBe(false);
  });

  it('throws the platform error with HTTP 404 for a missing object (no FortiOS error number)', async () => {
    const ctx = mockCtx({ request: jest.fn().mockRejectedValue(readNotFound('nope')) });
    await expect(runAction('listFirewallAddresses', ctx, { name: 'nope' })).rejects.toMatchObject({
      response: { status: 404 },
    });
  });

  it('checks the inputs', () => {
    expectInputs('listVdoms', [
      [{}, true],
      [{ scope: '__not_in_enum__' }, false],
      [{ start: 2147483647 }, true],
      [{ start: 2147483648 }, false],
    ]);
    expectInputs('listFirewallAddresses', [
      [{ count: 1000 }, true],
      [{ count: 1001 }, false],
      [{ count: 0 }, false],
      [{ filter: 'x'.repeat(256) }, true],
      [{ filter: 'x'.repeat(257) }, false],
      [{ name: 'x'.repeat(80) }, false],
    ]);
    expectInputs('listFirewallPolicies', [
      [{ policyid: 4294967294 }, true],
      [{ policyid: 4294967295 }, false],
    ]);
  });
});
