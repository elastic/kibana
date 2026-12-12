/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  API,
  GROUP_ID,
  OBJECT_ID,
  POLICY_ID,
  httpError,
  mockClient,
  ok,
  parse,
  run,
  sent,
} from './test_helpers';

const ZONE_ID = '005056B9-1A2B-0ed3-0000-004294967222';
const page = (items: unknown[]) =>
  ok({
    items,
    links: { self: 'https://fmc.example.com/self' },
    paging: {
      offset: 0,
      limit: 25,
      count: items.length,
      pages: 1,
      next: ['https://fmc.example.com/next'],
    },
  });

describe('listAccessPolicies, getAccessRules and listSecurityZones', () => {
  it('lists policies with the paging inputs and the name filter', async () => {
    mockClient.request.mockResolvedValue(page([{ id: POLICY_ID, name: 'Lab', links: {} }]));
    const result = await run('listAccessPolicies', {
      limit: 1000,
      offset: 0,
      expanded: true,
      name: ' Lab ',
    });
    expect(sent()).toMatchObject({
      method: 'GET',
      url: `${API}/policy/accesspolicies`,
      params: { offset: 0, limit: 1000, expanded: true, name: 'Lab' },
    });
    expect(result).toEqual({
      items: [{ id: POLICY_ID, name: 'Lab' }],
      paging: { offset: 0, limit: 25, count: 1, pages: 1 },
    });
  });

  it('reads the rules of one policy', async () => {
    mockClient.request.mockResolvedValue(page([]));
    const result = await run('getAccessRules', { policyId: POLICY_ID });
    expect(sent().url).toBe(`${API}/policy/accesspolicies/${POLICY_ID}/accessrules`);
    expect(result).toMatchObject({ policyId: POLICY_ID, items: [] });
  });

  it('lists security zones', async () => {
    mockClient.request.mockResolvedValue(page([{ id: ZONE_ID, name: 'outside' }]));
    await run('listSecurityZones', {});
    expect(sent().url).toBe(`${API}/object/securityzones`);
  });

  it('rejects a page size over 1000', () => {
    expect(parse('listSecurityZones', { limit: 1000 }).success).toBe(true);
    expect(parse('listSecurityZones', { limit: 1001 }).success).toBe(false);
  });
});

describe('createAccessRule', () => {
  it('posts a block rule with typed network and zone references and placement in the query', async () => {
    mockClient.request.mockResolvedValue(
      ok({
        id: 'rule-1',
        name: 'Block bad',
        action: 'BLOCK',
        metadata: { ruleIndex: 1 },
        links: {},
      })
    );
    const result = await run('createAccessRule', {
      policyId: POLICY_ID,
      name: 'Block bad',
      action: 'BLOCK',
      enabled: true,
      sourceNetworkIds: [{ id: GROUP_ID, type: 'NetworkGroup' }],
      destinationNetworkIds: [{ id: OBJECT_ID, type: 'Host' }],
      sourceZoneIds: [ZONE_ID],
      destinationZoneIds: [ZONE_ID],
      logBegin: false,
      section: 'mandatory',
      insertBefore: 1,
    });
    expect(sent()).toEqual({
      method: 'POST',
      url: `${API}/policy/accesspolicies/${POLICY_ID}/accessrules`,
      params: { section: 'mandatory', insertBefore: 1, insertAfter: undefined },
      data: {
        type: 'AccessRule',
        name: 'Block bad',
        action: 'BLOCK',
        enabled: true,
        sourceNetworks: { objects: [{ id: GROUP_ID, type: 'NetworkGroup' }] },
        destinationNetworks: { objects: [{ id: OBJECT_ID, type: 'Host' }] },
        sourceZones: { objects: [{ id: ZONE_ID, type: 'SecurityZone' }] },
        destinationZones: { objects: [{ id: ZONE_ID, type: 'SecurityZone' }] },
        logBegin: false,
      },
    });
    expect(result).toEqual({
      id: 'rule-1',
      name: 'Block bad',
      action: 'BLOCK',
      metadata: { ruleIndex: 1 },
    });
  });

  it('rejects a network reference without its FMC type', () => {
    const result = parse('createAccessRule', {
      policyId: POLICY_ID,
      name: 'r',
      action: 'BLOCK',
      destinationNetworkIds: [{ id: GROUP_ID }],
    });
    expect(result.error?.issues[0].path).toEqual(['destinationNetworkIds', 0, 'type']);
  });

  it('rejects insertBefore together with insertAfter', () => {
    const result = parse('createAccessRule', {
      policyId: POLICY_ID,
      name: 'r',
      action: 'BLOCK',
      insertBefore: 1,
      insertAfter: 2,
    });
    expect(result.error?.issues[0].message).toBe('Give insertBefore or insertAfter, not both');
  });

  it('accepts a rule name of 50 characters and rejects 51', () => {
    const input = (name: string) =>
      parse('createAccessRule', { policyId: POLICY_ID, name, action: 'BLOCK' });
    expect(input('r'.repeat(50)).success).toBe(true);
    expect(input('r'.repeat(51)).error?.issues).toEqual([
      expect.objectContaining({ path: ['name'], code: 'too_big', maximum: 50 }),
    ]);
  });

  it('rejects an action outside the FMC list', () => {
    expect(
      parse('createAccessRule', {
        policyId: POLICY_ID,
        name: 'r',
        action: 'DENY',
      }).success
    ).toBe(false);
  });

  it('throws a 400 with its status and sends the write once', async () => {
    mockClient.request.mockRejectedValue(httpError(400));
    await expect(
      run('createAccessRule', {
        policyId: POLICY_ID,
        name: 'r',
        action: 'BLOCK',
      })
    ).rejects.toMatchObject({ response: { status: 400 } });
    expect(mockClient.request).toHaveBeenCalledTimes(1);
  });
});
