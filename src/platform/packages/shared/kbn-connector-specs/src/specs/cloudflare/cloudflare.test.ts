/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { Cloudflare } from './cloudflare';

const ACCOUNT = '01a7362d577a6c3019a474fd6f485823';

describe('Cloudflare connector', () => {
  const client = { get: jest.fn() };
  const ctx = { client, config: { accountId: ACCOUNT }, log: {} } as unknown as ActionContext;

  beforeEach(() => jest.resetAllMocks());

  it('declares the metadata, bearer auth and the agent tools', () => {
    expect(Cloudflare.metadata.id).toBe('.cloudflare');
    expect(Cloudflare.metadata.supportedFeatureIds).toEqual(['workflows', 'agentBuilder']);
    expect(Cloudflare.auth?.types).toEqual([expect.objectContaining({ type: 'bearer' })]);
    const tools = Object.entries(Cloudflare.actions)
      .filter(([, action]) => action.isTool)
      .map(([name]) => name)
      .sort();
    expect(tools).toEqual([
      'getFirewallEvents',
      'getIpListBulkOperation',
      'getZoneSecurityLevel',
      'listDnsRecords',
      'listFirewallRules',
      'listIpAccessRules',
      'listIpListItems',
      'listIpLists',
      'listZones',
    ]);
    for (const action of Object.values(Cloudflare.actions)) {
      expect(action.isTool ? action.scope : 'read').toBe('read');
    }
  });

  it('requires an account id and accepts an optional default zone id', () => {
    const { schema } = Cloudflare;
    expect(schema?.safeParse({}).success).toBe(false);
    expect(schema?.safeParse({ accountId: ACCOUNT }).success).toBe(true);
    expect(schema?.safeParse({ accountId: ACCOUNT, zoneId: '../zones' }).success).toBe(false);
    expect(schema?.safeParse({ accountId: 'a'.repeat(33) }).success).toBe(false);
  });

  it('test reads the account zones and reports success', async () => {
    client.get.mockResolvedValue({ data: { success: true, errors: [], result: [{ id: 'z' }] } });
    const result = await Cloudflare.test?.handler(ctx);
    expect(client.get).toHaveBeenCalledWith('https://api.cloudflare.com/client/v4/zones', {
      params: { 'account.id': ACCOUNT, per_page: 5 },
    });
    expect(result).toEqual({
      message: 'Connected to Cloudflare: 1 zone(s) visible on the first page',
    });
  });

  it('test fails on a body that is not a successful zone list', async () => {
    client.get.mockResolvedValueOnce({
      data: { success: false, errors: [{ message: 'Invalid API Token' }], result: null },
    });
    await expect(Cloudflare.test?.handler(ctx)).rejects.toThrow(
      'Cloudflare test failed: Invalid API Token'
    );
    client.get.mockResolvedValueOnce({ data: '<html>login</html>' });
    await expect(Cloudflare.test?.handler(ctx)).rejects.toThrow(
      'Cloudflare test failed: unexpected response from the zones API'
    );
  });
});
