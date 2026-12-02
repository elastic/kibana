/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getUnitOrigin } from './client';
import { Fortigate } from './fortigate';
import {
  BASE,
  expectInputs,
  httpError,
  mockCtx,
  okResponse,
  runAction,
  sentRequests,
} from './test_helpers';

const API_ONLY = [
  'createFirewallPolicy',
  'updateFirewallPolicy',
  'moveFirewallPolicy',
  'deleteFirewallPolicy',
  'updateFirewallAddressGroup',
  'unblockIp',
  'unblockDomain',
  'unbanIp',
  'deleteFirewallAddress',
];
const htmlPage = { status: 200, data: '<html><body>Please sign in</body></html>' };

describe('FortiGate connector spec', () => {
  it('registers the type id, display name and features', () => {
    expect(Fortigate.metadata).toMatchObject({
      id: '.fortigate',
      displayName: 'Fortinet FortiGate',
      supportedFeatureIds: ['workflows', 'agentBuilder'],
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
    });
    expect(String(Fortigate.metadata.description).length).toBeLessThanOrEqual(140);
  });

  it('exposes the twenty-one actions, hides the policy actions and every action that removes enforcement from agents', () => {
    const actions = Fortigate.actions ?? {};
    expect(Object.keys(actions)).toHaveLength(21);
    const hidden = Object.entries(actions)
      .filter(([, a]) => !a.isTool)
      .map(([n]) => n);
    expect(hidden.sort()).toEqual([...API_ONLY].sort());
    // The skill is read by agents, so it never tells them to run an action they cannot call.
    const named = API_ONLY.filter((name) => String(Fortigate.skill).includes(`\`${name}\``));
    expect(named).toEqual([]);
  });

  it('classifies reads as read, creations as write and changes as destroy', () => {
    const scopes = Object.fromEntries(
      Object.entries(Fortigate.actions ?? {}).map(([n, a]) => [n, a.scope])
    );
    expect(scopes).toEqual({
      testConnectivity: 'read',
      listVdoms: 'read',
      listFirewallAddresses: 'read',
      listAddressGroups: 'read',
      listFirewallPolicies: 'read',
      listBannedIps: 'read',
      listUrlFilterEntries: 'read',
      blockIp: 'write',
      blockDomain: 'write',
      blockUrl: 'write',
      banIp: 'write',
      createFirewallAddress: 'write',
      createFirewallPolicy: 'write',
      unblockIp: 'destroy',
      unblockDomain: 'destroy',
      unbanIp: 'destroy',
      deleteFirewallAddress: 'destroy',
      updateFirewallAddressGroup: 'destroy',
      updateFirewallPolicy: 'destroy',
      moveFirewallPolicy: 'destroy',
      deleteFirewallPolicy: 'destroy',
    });
  });

  it('takes a bearer token and an https management address, and rejects an unknown key', () => {
    expect((Fortigate.auth?.types[0] as { type: string }).type).toBe('bearer');
    expect(Fortigate.schema?.safeParse({ apiUrl: 'https://fw.example.com' }).success).toBe(true);
    const atLimit = `https://fw.example.com/${'a'.repeat(2025)}`;
    expect(Fortigate.schema?.safeParse({ apiUrl: atLimit }).success).toBe(true);
    expect(Fortigate.schema?.safeParse({ apiUrl: 'https://fw.example.com', x: 1 }).success).toBe(
      false
    );
    // Refused at save time: a non-https address and an address longer than 2048 characters.
    for (const apiUrl of ['http://fw.example.com', `${atLimit}a`]) {
      expect({ apiUrl, accepted: Fortigate.schema?.safeParse({ apiUrl }).success }).toEqual({
        apiUrl,
        accepted: false,
      });
    }
    expect(Fortigate.schema?.shape.apiUrl.meta()).toMatchObject({
      widget: 'text',
      validate: { allowedHosts: true },
    });
    for (const apiUrl of ['http://fw.example.com', 'http://localhost:8443']) {
      expect(() => getUnitOrigin(mockCtx({ config: { apiUrl } }))).toThrow(
        'FortiGate management address must use https.'
      );
    }
    for (const name of ['blockIp', 'banIp', 'deleteFirewallPolicy']) {
      expect(Fortigate.actions?.[name].input.safeParse({ unexpectedField: 'x' }).success).toBe(
        false
      );
    }
  });

  it('enables the Test connector button and names the permission it checks', () => {
    expect(Fortigate.test?.enabled).toBe(true);
    expect(String(Fortigate.test?.description)).toMatch(/Firewall address read permission/);
  });
});

it('tells agents what each action returns and which action reverses it', () => {
  const pins: Record<string, RegExp> = {
    createFirewallAddress: /created true, or alreadyExists true/,
    blockUrl: /Returns the table id \(urlFilterId\), the entry id, alreadyBlocked and verified\./,
    banIp: /Returns the addresses banned, the expiry and a note/,
    listBannedIps: /at most count entries \(default 100\)/,
    blockIp: /use banIp\./,
    unblockIp: /use unbanIp\./,
    unbanIp: /use unblockIp\./,
    deleteFirewallAddress: /with updateFirewallAddressGroup\./,
  };
  for (const [name, pin] of Object.entries(pins)) {
    expect(String(Fortigate.actions?.[name].description)).toMatch(pin);
  }
});

describe('testConnectivity', () => {
  it('reads one address name with the virtual domain as a query key, once', async () => {
    const request = jest.fn().mockResolvedValue(okResponse({ results: [] }));
    const ctx = mockCtx({ request });
    const result = await runAction('testConnectivity', ctx, { vdom: 'root' });
    expect(sentRequests(ctx)).toEqual([
      expect.objectContaining({
        method: 'GET',
        url: `${BASE}/cmdb/firewall/address`,
        params: { count: 1, format: 'name', vdom: 'root' },
      }),
    ]);
    expect(result.message).toBe('Connected to FortiGate v8.0.2 (build 251) in virtual domain root');
  });

  it('fails on a portal page or an answer without a results list', async () => {
    for (const answer of [htmlPage, okResponse({})]) {
      const ctx = mockCtx({ request: jest.fn().mockResolvedValue(answer) });
      await expect(runAction('testConnectivity', ctx, {})).rejects.toThrow(
        /not with a FortiOS API response/
      );
    }
  });

  it('is not retried on 429 and throws the platform error with its status', async () => {
    const request = jest.fn().mockRejectedValue(httpError(429));
    await expect(runAction('testConnectivity', mockCtx({ request }), {})).rejects.toMatchObject({
      response: { status: 429 },
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('checks its input', () => {
    expectInputs('testConnectivity', [
      [{}, true],
      [{ vdom: 'x'.repeat(31) }, true],
      [{ vdom: 'x'.repeat(32) }, false],
      [{ vdom: '   ' }, false],
    ]);
  });
});

describe('every answer must be a FortiOS answer', () => {
  it('fails a read and a write on a 200 that carries no FortiOS envelope', async () => {
    const read = mockCtx({ request: jest.fn().mockResolvedValue(htmlPage) });
    await expect(runAction('listFirewallAddresses', read, {})).rejects.toThrow(
      /not with a FortiOS API response/
    );
    const write = mockCtx({
      request: jest.fn().mockResolvedValue({ status: 200, data: { results: [] } }),
    });
    await expect(runAction('banIp', write, { ipAddresses: ['203.0.113.10'] })).rejects.toThrow(
      /not with a FortiOS API response/
    );
  });

  it('reports a 200 whose status is error with the FortiOS error number', async () => {
    const data = { status: 'error', error: -3, http_status: 500 };
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue({ status: 200, data }) });
    await expect(runAction('listVdoms', ctx, {})).rejects.toThrow(/error -3/);
  });

  it('sends the virtual domain verbatim and throws the platform error with HTTP 424', async () => {
    const request = jest.fn().mockRejectedValue(httpError(424, { status: 'error' }));
    const ctx = mockCtx({ request });
    await expect(runAction('listAddressGroups', ctx, { vdom: 'ROOT' })).rejects.toMatchObject({
      response: { status: 424 },
    });
    expect(sentRequests(ctx)[0].params).toMatchObject({ vdom: 'ROOT' });
  });
});
