/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { JuniperSrx } from './juniper_srx';
import { jsonReply, mockCtx, RPC_URL, xmlReply, xnmError } from './test_helpers';

const ACTION_NAMES = Object.keys(JuniperSrx.actions);

/**
 * Not offered to an agent: commitConfig and rollbackConfig change the whole device and can publish
 * or discard edits staged by other sessions, clearSession cuts live connections and cannot be
 * undone, and executeRpc runs a device request chosen by name. The framework enforces no per-call
 * confirmation for scope: 'destroy', so these stay callable from workflows and the API only.
 */
const NOT_AGENT_TOOLS = ['commitConfig', 'rollbackConfig', 'clearSession', 'executeRpc'];

describe('the Juniper SRX connector', () => {
  it('declares the agreed id, name, licence, preview state and features', () => {
    expect(JuniperSrx.metadata).toMatchObject({
      id: '.juniper_srx',
      displayName: 'Juniper SRX Firewall',
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
      supportedFeatureIds: ['agentBuilder', 'workflows'],
    });
  });

  it('authenticates with the device account and the shared certificate fields', () => {
    expect(JuniperSrx.auth?.types).toMatchObject([{ type: 'basic_with_tls' }]);
  });

  it('declares no inbound events: the connector only calls the device', () => {
    expect(JuniperSrx.events).toBeUndefined();
  });

  it('checks the device address as a URL field', () => {
    expect(JuniperSrx.validateUrls).toEqual({ fields: ['url'] });
  });

  it('exposes the fourteen agreed actions', () => {
    expect(ACTION_NAMES.sort()).toEqual(
      [
        'blockApplication',
        'blockIp',
        'clearSession',
        'commitConfig',
        'disableSecurityPolicy',
        'enableSecurityPolicy',
        'executeRpc',
        'getSystemInformation',
        'listActiveSessions',
        'listApplications',
        'listSecurityPolicies',
        'rollbackConfig',
        'unblockApplication',
        'unblockIp',
      ].sort()
    );
  });

  it.each(ACTION_NAMES)('gives %s a scope and a description written for the model', (name) => {
    const action = JuniperSrx.actions[name];
    // description is optional on the type, so narrow it here: a missing one falls back to the empty
    // string and still fails the length assertion below, which is the behaviour this test wants.
    const description = action.description ?? '';
    expect(typeof action.description).toBe('string');
    expect(description.length).toBeGreaterThan(80);
    expect(['read', 'write', 'destroy']).toContain(action.scope);
  });

  it('keeps the device-wide actions away from agents and marks every other one a tool', () => {
    for (const name of ACTION_NAMES) {
      expect({ name, isTool: JuniperSrx.actions[name].isTool }).toEqual({
        name,
        isTool: !NOT_AGENT_TOOLS.includes(name),
      });
    }
  });

  it('classifies every staging and clearing action as destroy', () => {
    for (const name of [
      'blockIp',
      'unblockIp',
      'blockApplication',
      'unblockApplication',
      'disableSecurityPolicy',
      'enableSecurityPolicy',
      'commitConfig',
      'rollbackConfig',
      'clearSession',
    ]) {
      expect({ name, scope: JuniperSrx.actions[name].scope }).toEqual({ name, scope: 'destroy' });
    }
  });

  it('never points an agent at an action agents cannot call', () => {
    for (const name of ACTION_NAMES) {
      const action = JuniperSrx.actions[name];
      if (action.isTool !== true) continue;
      for (const hidden of NOT_AGENT_TOOLS) {
        expect({ name, mentions: (action.description ?? '').includes(hidden) }).toEqual({
          name,
          mentions: false,
        });
      }
    }
  });

  it('keeps the skill text to actions an agent can actually call', () => {
    for (const hidden of NOT_AGENT_TOOLS) {
      expect({ hidden, mentioned: String(JuniperSrx.skill).includes(hidden) }).toEqual({
        hidden,
        mentioned: false,
      });
    }
  });

  it('tells an agent that what it stages is not live and that it cannot commit', () => {
    // The agent can stage a change but not publish it, so the skill text has to say both, or a
    // caller could report a block as though the device were already enforcing it.
    expect(JuniperSrx.skill).toContain('Nothing you stage takes effect until the candidate is');
    expect(JuniperSrx.skill).toContain('committing');
    expect(JuniperSrx.skill).toContain('not available to you');
  });

  it('warns the agent that the candidate it stages into is shared', () => {
    expect(JuniperSrx.skill).toContain('The candidate is shared');
  });

  it('says in the commit description that the commit publishes everybody else edits too', () => {
    expect(JuniperSrx.actions.commitConfig.description).toContain(
      'INCLUDING edits staged by any other user or session'
    );
  });
});

describe('the connection settings', () => {
  const settings = { url: 'https://srx.example.com:3443', addressSetName: 'SOAR-BLOCK' };
  const accepts = (override: Record<string, unknown>) =>
    JuniperSrx.schema?.safeParse({ ...settings, ...override }).success;

  it('accepts a device address of at most 2048 characters and refuses a longer one', () => {
    // Padded with host labels rather than a path, because a path is refused on its own merits.
    // Every 64th character becomes a dot, so no DNS label is longer than the 63 characters allowed
    // and the total length stays exactly what the case asks for.
    const address = (length: number) => {
      const tail = '.example.com:3443';
      const hostLength = length - 'https://'.length - tail.length;
      const host = Array.from({ length: hostLength }, (_unused, index) =>
        index > 0 && index % 64 === 63 ? '.' : 'a'
      ).join('');
      return `https://${host}${tail}`;
    };
    expect(address(2048)).toHaveLength(2048);
    expect(accepts({ url: address(2048) })).toBe(true);
    expect(accepts({ url: address(2049) })).toBe(false);
  });

  it('refuses a device address that carries a path, a query, a fragment or a user name', () => {
    // The connector posts to the device's own RPC path, so only the origin is used. Without this
    // the mistake is only reported when an action runs, long after the connector was saved.
    for (const url of [
      'https://srx.example.com:3443/rpc',
      'https://proxy.example.com:443/srx',
      'https://srx.example.com:3443/?a=1',
      'https://srx.example.com:3443/#part',
      'https://user:secret@srx.example.com:3443',
    ]) {
      expect({ url, accepted: accepts({ url }) }).toEqual({ url, accepted: false });
    }
    expect(accepts({ url: 'https://srx.example.com:3443' })).toBe(true);
    expect(accepts({ url: 'https://srx.example.com:3443/' })).toBe(true);
  });

  it('accepts a Junos object name of 63 characters and refuses one of 64', () => {
    expect(accepts({ addressSetName: 'a'.repeat(63) })).toBe(true);
    expect(accepts({ addressSetName: 'a'.repeat(64) })).toBe(false);
    expect(accepts({ addressSetName: `-${'a'.repeat(5)}` })).toBe(false);
  });
});

describe('the connection test', () => {
  it('stays enabled, so the Test button works', () => {
    expect(JuniperSrx.test.enabled).toBe(true);
  });

  it('reads the software information of the device', async () => {
    const request = jest.fn().mockResolvedValue(jsonReply({ 'software-information': [{}] }));
    await expect(JuniperSrx.test.handler(mockCtx({ request }))).resolves.toEqual({
      answered: true,
    });
    expect(request.mock.calls[0][0]).toMatchObject({
      method: 'POST',
      url: RPC_URL,
      data: '<get-software-information/>',
    });
  });

  it('fails when the answer is not software information, such as a login page', async () => {
    const request = jest
      .fn()
      .mockResolvedValue({ status: 200, data: '<html><body>Sign in</body></html>' });
    await expect(JuniperSrx.test.handler(mockCtx({ request }))).rejects.toThrow(
      'did not answer with software information'
    );
  });

  it('fails when the device refuses the request with HTTP 200 and an error element', async () => {
    const request = jest.fn().mockResolvedValue(xmlReply(xnmError('x', 'permission denied')));
    await expect(JuniperSrx.test.handler(mockCtx({ request }))).rejects.toThrow(
      'permission denied'
    );
  });
});
