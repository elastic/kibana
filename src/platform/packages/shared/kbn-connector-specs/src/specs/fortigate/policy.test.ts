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
  mockCtx,
  okResponse,
  readNotFound,
  runAction,
  sentRequests,
} from './test_helpers';

const POLICY = {
  srcintf: ['port1'],
  dstintf: ['port2'],
  srcaddr: ['all'],
  dstaddr: ['kbn-soar-blocklist'],
  service: ['ALL'],
  schedule: 'always',
};
const order = (ids: number[]) => okResponse({ results: ids.map((id) => ({ policyid: id })) });

describe('createFirewallPolicy', () => {
  it('sends list fields as objects with a name key and defaults to deny', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(okResponse({ mkey: 12 })) });
    const result = await runAction('createFirewallPolicy', ctx, {
      ...POLICY,
      name: 'kbn-soar-probe-policy',
      status: 'disable',
    });
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'POST',
      url: `${BASE}/cmdb/firewall/policy`,
      data: {
        name: 'kbn-soar-probe-policy',
        action: 'deny',
        status: 'disable',
        schedule: 'always',
        srcintf: [{ name: 'port1' }],
        dstintf: [{ name: 'port2' }],
        srcaddr: [{ name: 'all' }],
        dstaddr: [{ name: 'kbn-soar-blocklist' }],
        service: [{ name: 'ALL' }],
      },
    });
    expect(result).toMatchObject({ policyid: 12, action: 'deny' });
  });

  it('checks the inputs', () => {
    expectInputs('createFirewallPolicy', [
      [POLICY, true],
      [{ ...POLICY, action: 'accept' }, true],
      [{ ...POLICY, srcintf: undefined }, false],
      [{ ...POLICY, schedule: '' }, false],
      [{ ...POLICY, action: '__not_in_enum__' }, false],
      [{ ...POLICY, srcaddr: [] }, false],
    ]);
  });
});

describe('updateFirewallPolicy', () => {
  it('sends only the fields that were given', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(okResponse({ mkey: 12 })) });
    const result = await runAction('updateFirewallPolicy', ctx, {
      policyid: 12,
      srcaddr: ['kbn-soar-blocklist'],
      vdom: 'root',
    });
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'PUT',
      url: `${BASE}/cmdb/firewall/policy/12`,
      params: { vdom: 'root' },
    });
    expect(sentRequests(ctx)[0].data).toEqual({ srcaddr: [{ name: 'kbn-soar-blocklist' }] });
    expect(result.changedFields).toEqual(['srcaddr']);
  });

  it('checks the inputs', () => {
    expectInputs('updateFirewallPolicy', [
      [{ policyid: 1, status: 'disable' }, true],
      [{ policyid: 1 }, false],
      [{ status: 'disable' }, false],
      [{ policyid: 1, status: '__not_in_enum__' }, false],
      [{ policyid: 4294967295, status: 'disable' }, false],
      [{ policyid: 1, dstaddr: Array.from({ length: 50 }, (_, i) => `a${i}`) }, true],
      [{ policyid: 1, dstaddr: Array.from({ length: 51 }, (_, i) => `a${i}`) }, false],
    ]);
  });
});

describe('moveFirewallPolicy', () => {
  it('moves with action=move in the query and reports the order before and after', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(order([5, 12]))
      .mockResolvedValueOnce(okResponse())
      .mockResolvedValueOnce(order([12, 5]));
    const ctx = mockCtx({ request });
    const result = await runAction('moveFirewallPolicy', ctx, { policyid: 12, before: 5 });
    expect(sentRequests(ctx)[1]).toMatchObject({
      method: 'PUT',
      url: `${BASE}/cmdb/firewall/policy/12`,
      params: { action: 'move', before: 5 },
    });
    expect(result).toMatchObject({ orderBefore: [5, 12], orderAfter: [12, 5], orderChanged: true });
  });

  it('fails when the policy id does not exist', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(order([5]))
      .mockRejectedValueOnce(readNotFound('99'));
    const ctx = mockCtx({ request });
    await expect(runAction('moveFirewallPolicy', ctx, { policyid: 99, after: 5 })).rejects.toThrow(
      /does not exist/
    );
  });

  it('checks the inputs', () => {
    expectInputs('moveFirewallPolicy', [
      [{ policyid: 1, before: 2 }, true],
      [{ policyid: 1 }, false],
      [{ policyid: 1, before: 2, after: 3 }, false],
    ]);
  });
});

describe('deleteFirewallPolicy', () => {
  it('deletes the policy id in the path and reports a missing id as not found', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(okResponse()) });
    expect(await runAction('deleteFirewallPolicy', ctx, { policyid: 12 })).toMatchObject({
      deleted: true,
    });
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'DELETE',
      url: `${BASE}/cmdb/firewall/policy/12`,
    });
    const missing = mockCtx({ request: jest.fn().mockRejectedValue(readNotFound('99')) });
    expect(await runAction('deleteFirewallPolicy', missing, { policyid: 99 })).toMatchObject({
      deleted: false,
      notFound: true,
      reason: 'No firewall policy 99 exists in the default virtual domain.',
    });
  });

  it('checks the inputs', () => {
    expectInputs('deleteFirewallPolicy', [
      [{ policyid: 1 }, true],
      [{}, false],
      [{ policyid: 'one' }, false],
    ]);
  });
});
