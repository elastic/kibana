/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// eslint-disable-next-line import/no-nodejs-modules
import { webcrypto } from 'crypto';
import { CiscoDuo } from './cisco_duo';
import type { ActionContext } from '../../connector_spec';

// Inject the Node.js Web Crypto API for the test environment (same pattern as
// kbn-connector-vendor-api-tooling/src/record_connectors/contract/create_contract_context.ts).
if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    configurable: true,
  });
}

// ---------------------------------------------------------------------------
// Helper: create a mock ActionContext
// ---------------------------------------------------------------------------

const mockAxios = (
  overrides?: Partial<{ request: jest.Mock; defaults: Record<string, unknown> }>
) => ({
  request: overrides?.request ?? jest.fn(),
  defaults: { timeout: 30_000, ...overrides?.defaults },
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  delete: jest.fn(),
});

const mockCtx = (opts?: {
  config?: Record<string, unknown>;
  secrets?: Record<string, unknown>;
  request?: jest.Mock;
  timeout?: number;
}): ActionContext =>
  ({
    client: mockAxios({
      request: opts?.request,
      defaults: { timeout: opts?.timeout ?? 30_000 },
    }),
    config: {
      apiUrl: 'https://api-test1234.duosecurity.com',
      ...opts?.config,
    },
    secrets: {
      integrationKey: 'DIXXXXXXXXXXXXXXXXXX',
      secretKey: 'test-secret-key-0000000000000000000000',
      authIntegrationKey: 'DIAAAAAAAAAAAAAAAA',
      authSecretKey: 'test-auth-secret-key-00000000000000',
      ...opts?.secrets,
    },
    log: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } as unknown,
  }) as unknown as ActionContext;

const OK_RESPONSE = (response: unknown, metadata?: unknown) => ({
  data: { stat: 'OK', response, ...(metadata ? { metadata } : {}) },
});

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

describe('Cisco Duo connector', () => {
  it('has the correct metadata', () => {
    expect(CiscoDuo.metadata.id).toBe('.cisco_duo');
    expect(CiscoDuo.metadata.displayName).toBe('Cisco Duo');
    expect(CiscoDuo.metadata.minimumLicense).toBe('enterprise');
    expect(CiscoDuo.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
  });

  it('has exactly 18 actions', () => {
    expect(Object.keys(CiscoDuo.actions).length).toBe(18);
  });

  it('has the expected action names', () => {
    const expected = [
      'listUsers',
      'getUser',
      'updateUser',
      'deleteUser',
      'getAuthenticationLogs',
      'createBypassCode',
      'listUserPhones',
      'deleteUserPhone',
      'getPhone',
      'addUserToGroup',
      'removeUserFromGroup',
      'listGroups',
      'listUserGroups',
      'getAdministratorLogs',
      'authenticate',
      'preauthUser',
      'getTelephonyLogs',
      'listUserTokens',
    ];
    expect(Object.keys(CiscoDuo.actions).sort()).toEqual(expected.sort());
  });

  // -------------------------------------------------------------------------
  // isTool flags (H3: risky actions get isTool: false)
  // -------------------------------------------------------------------------

  it('marks high-risk actions as isTool: false', () => {
    expect(CiscoDuo.actions.deleteUser.isTool).toBe(false);
    expect(CiscoDuo.actions.deleteUserPhone.isTool).toBe(false);
    expect(CiscoDuo.actions.removeUserFromGroup.isTool).toBe(false);
    // Bypass codes are credentials — keep out of autonomous agent tool calls.
    expect(CiscoDuo.actions.createBypassCode.isTool).toBe(false);
    // authenticate can send unsolicited push/SMS challenges — workflow-only.
    expect(CiscoDuo.actions.authenticate.isTool).toBe(false);
  });

  it('marks all other actions as isTool: true', () => {
    const nonToolActions = new Set([
      'deleteUser',
      'deleteUserPhone',
      'removeUserFromGroup',
      'createBypassCode',
      'authenticate',
    ]);
    for (const [name, action] of Object.entries(CiscoDuo.actions)) {
      if (nonToolActions.has(name)) continue;
      expect(action.isTool).toBe(true);
    }
  });

  // -------------------------------------------------------------------------
  // Scope
  // -------------------------------------------------------------------------

  it('assigns correct scope to each action', () => {
    expect(CiscoDuo.actions.listUsers.scope).toBe('read');
    expect(CiscoDuo.actions.getUser.scope).toBe('read');
    expect(CiscoDuo.actions.updateUser.scope).toBe('destroy');
    expect(CiscoDuo.actions.deleteUser.scope).toBe('destroy');
    expect(CiscoDuo.actions.getAuthenticationLogs.scope).toBe('read');
    expect(CiscoDuo.actions.createBypassCode.scope).toBe('write');
    expect(CiscoDuo.actions.listUserPhones.scope).toBe('read');
    expect(CiscoDuo.actions.deleteUserPhone.scope).toBe('destroy');
    expect(CiscoDuo.actions.getPhone.scope).toBe('read');
    expect(CiscoDuo.actions.addUserToGroup.scope).toBe('write');
    expect(CiscoDuo.actions.removeUserFromGroup.scope).toBe('destroy');
    expect(CiscoDuo.actions.listGroups.scope).toBe('read');
    expect(CiscoDuo.actions.listUserGroups.scope).toBe('read');
    expect(CiscoDuo.actions.getAdministratorLogs.scope).toBe('read');
    expect(CiscoDuo.actions.authenticate.scope).toBe('write');
    expect(CiscoDuo.actions.preauthUser.scope).toBe('read');
    expect(CiscoDuo.actions.getTelephonyLogs.scope).toBe('read');
    expect(CiscoDuo.actions.listUserTokens.scope).toBe('read');
  });

  // -------------------------------------------------------------------------
  // Test connection
  // -------------------------------------------------------------------------

  describe('test connection', () => {
    it('calls /admin/v1/info/summary with HMAC signing', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE({ telephony_credits_used: 42 }));
      const ctx = mockCtx({ request });
      const result = await CiscoDuo.test.handler(ctx);
      expect(result).toEqual({ connected: true, telephony_credits_used: 42 });
      expect(request).toHaveBeenCalledTimes(1);
      const callConfig = request.mock.calls[0][0];
      expect(callConfig.method).toBe('GET');
      expect(callConfig.url).toBe('https://api-test1234.duosecurity.com/admin/v1/info/summary');
      expect(callConfig.headers.Authorization).toMatch(/^Basic /);
      expect(callConfig.headers.Date).toBeDefined();
      expect(callConfig.maxRedirects).toBe(0);
    });

    it('throws when response body is unexpected', async () => {
      const request = jest.fn().mockResolvedValue({ data: { stat: 'OK', response: null } });
      const ctx = mockCtx({ request });
      await expect(CiscoDuo.test.handler(ctx)).rejects.toThrow(/unexpected response shape/i);
    });

    it('throws on FAIL stat', async () => {
      const request = jest.fn().mockResolvedValue({
        data: { stat: 'FAIL', code: 40103, message: 'Invalid integration key' },
      });
      const ctx = mockCtx({ request });
      await expect(CiscoDuo.test.handler(ctx)).rejects.toThrow(/Invalid integration key/);
    });
  });

  // -------------------------------------------------------------------------
  // HMAC signing verification
  // -------------------------------------------------------------------------

  describe('HMAC v2 signing', () => {
    it('produces Basic auth with ikey:hmac-sha1 structure', async () => {
      const request = jest
        .fn()
        .mockResolvedValue(
          OK_RESPONSE([{ user_id: 'DU1234', username: 'testuser' }], { total_objects: 1 })
        );
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.listUsers.handler(ctx, {});
      const auth = request.mock.calls[0][0].headers.Authorization;
      // Basic <base64(ikey:hmac)>
      expect(auth).toMatch(/^Basic /);
      const decoded = Buffer.from(auth.replace('Basic ', ''), 'base64').toString();
      expect(decoded).toMatch(/^DIXXXXXXXXXXXXXXXXXX:/);
      // HMAC-SHA1 produces 40 hex chars
      const hmac = decoded.split(':')[1];
      expect(hmac).toHaveLength(40);
    });
  });

  // -------------------------------------------------------------------------
  // listUsers
  // -------------------------------------------------------------------------

  describe('listUsers', () => {
    it('passes username filter as query param', async () => {
      const request = jest
        .fn()
        .mockResolvedValue(OK_RESPONSE([{ user_id: 'DU1234' }], { total_objects: 1 }));
      const ctx = mockCtx({ request });
      const result = await CiscoDuo.actions.listUsers.handler(ctx, { username: 'alice' });
      expect(result).toEqual({
        response: [{ user_id: 'DU1234' }],
        metadata: { total_objects: 1 },
      });
      const callConfig = request.mock.calls[0][0];
      expect(callConfig.params).toEqual({ username: 'alice' });
    });

    it('passes limit and offset', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE([], { total_objects: 0 }));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.listUsers.handler(ctx, { limit: 50, offset: 100 });
      const callConfig = request.mock.calls[0][0];
      expect(callConfig.params).toEqual({ limit: '50', offset: '100' });
    });
  });

  // -------------------------------------------------------------------------
  // getUser
  // -------------------------------------------------------------------------

  describe('getUser', () => {
    it('calls the correct path with user_id', async () => {
      const request = jest
        .fn()
        .mockResolvedValue(
          OK_RESPONSE({ user_id: 'DUYHV6TJBC3O4RITS1WC', username: 'alice', status: 'active' })
        );
      const ctx = mockCtx({ request });
      const result = await CiscoDuo.actions.getUser.handler(ctx, {
        user_id: 'DUYHV6TJBC3O4RITS1WC',
      });
      expect(result).toEqual({
        response: { user_id: 'DUYHV6TJBC3O4RITS1WC', username: 'alice', status: 'active' },
      });
      expect(request.mock.calls[0][0].url).toBe(
        'https://api-test1234.duosecurity.com/admin/v1/users/DUYHV6TJBC3O4RITS1WC'
      );
    });
  });

  // -------------------------------------------------------------------------
  // updateUser
  // -------------------------------------------------------------------------

  describe('updateUser', () => {
    it('sends status as form-encoded body', async () => {
      const request = jest
        .fn()
        .mockResolvedValue(OK_RESPONSE({ user_id: 'DU1234', status: 'disabled' }));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.updateUser.handler(ctx, {
        user_id: 'DU1234',
        status: 'disabled',
      });
      const callConfig = request.mock.calls[0][0];
      expect(callConfig.method).toBe('POST');
      expect(callConfig.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
      expect(callConfig.data).toContain('status=disabled');
    });
  });

  // -------------------------------------------------------------------------
  // deleteUser (isTool: false)
  // -------------------------------------------------------------------------

  describe('deleteUser', () => {
    it('sends DELETE request', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE(''));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.deleteUser.handler(ctx, { user_id: 'DU1234' });
      expect(request.mock.calls[0][0].method).toBe('DELETE');
      expect(request.mock.calls[0][0].url).toContain('/admin/v1/users/DU1234');
    });
  });

  // -------------------------------------------------------------------------
  // createBypassCode
  // -------------------------------------------------------------------------

  describe('createBypassCode', () => {
    it('creates bypass codes with parameters', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE(['123456', '789012']));
      const ctx = mockCtx({ request });
      const result = await CiscoDuo.actions.createBypassCode.handler(ctx, {
        user_id: 'DU1234',
        count: 2,
        valid_secs: 3600,
      });
      expect(result).toEqual({ response: ['123456', '789012'] });
      const callConfig = request.mock.calls[0][0];
      expect(callConfig.method).toBe('POST');
      expect(callConfig.data).toContain('count=2');
      expect(callConfig.data).toContain('valid_secs=3600');
    });
  });

  // -------------------------------------------------------------------------
  // Auth API actions
  // -------------------------------------------------------------------------

  describe('authenticate', () => {
    it('requires either username or user_id', async () => {
      const ctx = mockCtx();
      await expect(
        CiscoDuo.actions.authenticate.handler(ctx, { factor: 'push' as const })
      ).rejects.toThrow(/Either username or user_id is required/);
    });

    it('uses auth credentials for synchronous authentication', async () => {
      const request = jest
        .fn()
        .mockResolvedValueOnce(
          OK_RESPONSE({ result: 'allow', status: 'allow', status_msg: 'Success' })
        );
      const ctx = mockCtx({ request });
      const result = await CiscoDuo.actions.authenticate.handler(ctx, {
        username: 'alice',
        factor: 'push' as const,
        device: 'auto',
      });
      expect(result).toEqual({
        response: { result: 'allow', status: 'allow', status_msg: 'Success' },
      });
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0].url).toBe(
        'https://api-test1234.duosecurity.com/auth/v2/auth'
      );
      expect(request.mock.calls[0][0].data).not.toContain('async=1');
    });

    it('returns allow result for push factor', async () => {
      const request = jest.fn().mockResolvedValue(
        OK_RESPONSE({
          result: 'allow',
          status: 'allow',
          status_msg: 'Success. Logging you in...',
        })
      );
      const ctx = mockCtx({ request });
      const result = await CiscoDuo.actions.authenticate.handler(ctx, {
        user_id: 'DU1234',
        factor: 'push' as const,
        device: 'auto',
      });
      expect(result).toEqual({
        response: { result: 'allow', status: 'allow', status_msg: 'Success. Logging you in...' },
      });
    });
  });

  describe('preauthUser', () => {
    it('requires either username or user_id', async () => {
      const ctx = mockCtx();
      await expect(CiscoDuo.actions.preauthUser.handler(ctx, {})).rejects.toThrow(
        /Either username or user_id is required/
      );
    });

    it('calls /auth/v2/preauth with auth credentials', async () => {
      const request = jest.fn().mockResolvedValue(
        OK_RESPONSE({
          result: 'auth',
          status_msg: 'Account is active',
          devices: [{ device: 'DPXXXXXXXXXX', type: 'phone', capabilities: ['push', 'sms'] }],
        })
      );
      const ctx = mockCtx({ request });
      const result = await CiscoDuo.actions.preauthUser.handler(ctx, { username: 'alice' });
      expect(result).toEqual({
        response: {
          result: 'auth',
          status_msg: 'Account is active',
          devices: [{ device: 'DPXXXXXXXXXX', type: 'phone', capabilities: ['push', 'sms'] }],
        },
      });
      expect(request.mock.calls[0][0].url).toBe(
        'https://api-test1234.duosecurity.com/auth/v2/preauth'
      );
    });

    it('throws when auth credentials are missing', async () => {
      const request = jest.fn();
      const ctx = mockCtx({
        request,
        secrets: { authIntegrationKey: '', authSecretKey: '' },
      });
      await expect(
        CiscoDuo.actions.preauthUser.handler(ctx, { username: 'alice' })
      ).rejects.toThrow(/Auth API credentials.*not configured/);
    });
  });

  // -------------------------------------------------------------------------
  // Log actions
  // -------------------------------------------------------------------------

  describe('getAuthenticationLogs', () => {
    it('passes mintime and filters', async () => {
      // v2 API: body.response is { authlogs: [...], metadata: {...} }
      const request = jest
        .fn()
        .mockResolvedValue(OK_RESPONSE({ authlogs: [], metadata: { total_objects: 0 } }));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.getAuthenticationLogs.handler(ctx, {
        mintime: 1700000000000,
        limit: 50,
        sort: 'ts:desc' as const,
      });
      const callConfig = request.mock.calls[0][0];
      expect(callConfig.url).toBe(
        'https://api-test1234.duosecurity.com/admin/v2/logs/authentication'
      );
      expect(callConfig.params).toEqual(
        expect.objectContaining({
          mintime: '1700000000000',
          limit: '50',
          sort: 'ts:desc',
        })
      );
    });

    it('defaults maxtime to Date.now() when omitted', async () => {
      const FIXED_NOW = 1700000060000;
      jest.useFakeTimers();
      jest.setSystemTime(FIXED_NOW);
      try {
        const request = jest
          .fn()
          .mockResolvedValue(OK_RESPONSE({ authlogs: [], metadata: { total_objects: 0 } }));
        const ctx = mockCtx({ request });
        await CiscoDuo.actions.getAuthenticationLogs.handler(ctx, { mintime: 1700000000000 });
        const callConfig = request.mock.calls[0][0];
        expect(callConfig.params.maxtime).toBe(String(FIXED_NOW));
      } finally {
        jest.useRealTimers();
      }
    });

    it('uses repeat encoding for array filters (users, results, factors)', async () => {
      // Duo requires repeat encoding: users=DU1&users=DU2, not users[]=DU1&users[]=DU2.
      // This test verifies the paramsSerializer setting AND the wire format for all three
      // filter arrays so a regression in any of them is caught.
      const request = jest
        .fn()
        .mockResolvedValue(OK_RESPONSE({ authlogs: [], metadata: { total_objects: 0 } }));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.getAuthenticationLogs.handler(ctx, {
        mintime: 1700000000000,
        users: ['DU1', 'DU2'],
        results: ['success', 'denied'],
        factors: ['push', 'phone'],
      });
      const callConfig = request.mock.calls[0][0];
      // Verify the paramsSerializer prevents bracketed array keys (indexes: null = repeat encoding)
      expect(callConfig.paramsSerializer).toEqual({ indexes: null });
      // Serialize the way Axios will (indexes: null = repeat encoding, no brackets)
      const params = callConfig.params as Record<string, string | string[]>;
      const searchParams = new URLSearchParams(
        Object.entries(params).flatMap(([k, v]): [string, string][] =>
          Array.isArray(v) ? v.map((vi) => [k, vi]) : [[k, String(v)]]
        )
      );
      const qs = searchParams.toString();
      // users — repeat, no brackets
      expect(qs).toContain('users=DU1');
      expect(qs).toContain('users=DU2');
      expect(qs).not.toMatch(/users%5B|users\[/);
      // results — repeat, no brackets
      expect(qs).toContain('results=success');
      expect(qs).toContain('results=denied');
      expect(qs).not.toMatch(/results%5B|results\[/);
      // factors — repeat, no brackets
      expect(qs).toContain('factors=push');
      expect(qs).toContain('factors=phone');
      expect(qs).not.toMatch(/factors%5B|factors\[/);
    });

    it('sends next_offset as a single comma-joined value (wire format)', async () => {
      // Duo's v2 log endpoint takes next_offset=<ms>,<txid> as one value, not repeat-encoded.
      const request = jest.fn().mockResolvedValue(OK_RESPONSE({ authlogs: [], metadata: {} }));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.getAuthenticationLogs.handler(ctx, {
        mintime: 1700000000000,
        next_offset: ['1700000000000', 'abc-txid-123'],
      });
      const callConfig = request.mock.calls[0][0];
      expect(callConfig.params.next_offset).toBe('1700000000000,abc-txid-123');
      // Verify exactly one next_offset param in the serialized query
      const searchParams = new URLSearchParams(
        Object.entries(callConfig.params as Record<string, string>).map(
          ([k, v]) => [k, String(v)] as [string, string]
        )
      );
      expect(searchParams.getAll('next_offset')).toEqual(['1700000000000,abc-txid-123']);
    });

    it.each([
      ['getAuthenticationLogs', OK_RESPONSE({ authlogs: [], metadata: {} })] as const,
      ['getAdministratorLogs', OK_RESPONSE({ items: [], metadata: {} })] as const,
      ['getTelephonyLogs', OK_RESPONSE({ items: [], metadata: {} })] as const,
    ])(
      'omits next_offset for an empty array in %s (first-page request)',
      async (action, mockResponse) => {
        // An empty array must not send next_offset= (invalid cursor); it must be omitted.
        // All three v2 log handlers implement this fix independently.
        const request = jest.fn().mockResolvedValue(mockResponse);
        const ctx = mockCtx({ request });
        await (
          CiscoDuo.actions[action] as {
            handler: (ctx: unknown, input: unknown) => Promise<unknown>;
          }
        ).handler(ctx, { mintime: 1700000000000, next_offset: [] });
        expect(request.mock.calls[0][0].params).not.toHaveProperty('next_offset');
      }
    );
  });

  describe('getAdministratorLogs', () => {
    it('calls /admin/v2/logs/activity', async () => {
      // v2 API: body.response is { items: [...], metadata: {...} }
      const request = jest
        .fn()
        .mockResolvedValue(OK_RESPONSE({ items: [], metadata: { total_objects: 0 } }));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.getAdministratorLogs.handler(ctx, { mintime: 1700000000000 });
      expect(request.mock.calls[0][0].url).toBe(
        'https://api-test1234.duosecurity.com/admin/v2/logs/activity'
      );
    });

    it('defaults maxtime to Date.now() when omitted', async () => {
      const FIXED_NOW = 1700000060000;
      jest.useFakeTimers();
      jest.setSystemTime(FIXED_NOW);
      try {
        const request = jest
          .fn()
          .mockResolvedValue(OK_RESPONSE({ items: [], metadata: { total_objects: 0 } }));
        const ctx = mockCtx({ request });
        await CiscoDuo.actions.getAdministratorLogs.handler(ctx, { mintime: 1700000000000 });
        const callConfig = request.mock.calls[0][0];
        expect(callConfig.params.maxtime).toBe(String(FIXED_NOW));
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('getTelephonyLogs', () => {
    it('calls /admin/v2/logs/telephony', async () => {
      // v2 API: body.response is { items: [...], metadata: {...} }
      const request = jest
        .fn()
        .mockResolvedValue(OK_RESPONSE({ items: [], metadata: { total_objects: 0 } }));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.getTelephonyLogs.handler(ctx, { mintime: 1700000000000 });
      expect(request.mock.calls[0][0].url).toBe(
        'https://api-test1234.duosecurity.com/admin/v2/logs/telephony'
      );
    });

    it('defaults maxtime to Date.now() when omitted', async () => {
      const FIXED_NOW = 1700000060000;
      jest.useFakeTimers();
      jest.setSystemTime(FIXED_NOW);
      try {
        const request = jest
          .fn()
          .mockResolvedValue(OK_RESPONSE({ items: [], metadata: { total_objects: 0 } }));
        const ctx = mockCtx({ request });
        await CiscoDuo.actions.getTelephonyLogs.handler(ctx, { mintime: 1700000000000 });
        const callConfig = request.mock.calls[0][0];
        expect(callConfig.params.maxtime).toBe(String(FIXED_NOW));
      } finally {
        jest.useRealTimers();
      }
    });
  });

  // -------------------------------------------------------------------------
  // Group, phone, token actions
  // -------------------------------------------------------------------------

  describe('addUserToGroup', () => {
    it('sends group_id in POST body', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE(''));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.addUserToGroup.handler(ctx, {
        user_id: 'DU1234',
        group_id: 'DG5678',
      });
      const callConfig = request.mock.calls[0][0];
      expect(callConfig.method).toBe('POST');
      expect(callConfig.data).toContain('group_id=DG5678');
    });
  });

  describe('removeUserFromGroup', () => {
    it('sends DELETE to the correct path', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE(''));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.removeUserFromGroup.handler(ctx, {
        user_id: 'DU1234',
        group_id: 'DG5678',
      });
      const callConfig = request.mock.calls[0][0];
      expect(callConfig.method).toBe('DELETE');
      expect(callConfig.url).toContain('/users/DU1234/groups/DG5678');
    });
  });

  describe('listUserPhones', () => {
    it('calls the correct endpoint', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE([], { total_objects: 0 }));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.listUserPhones.handler(ctx, { user_id: 'DU1234' });
      expect(request.mock.calls[0][0].url).toContain('/users/DU1234/phones');
    });
  });

  describe('deleteUserPhone', () => {
    it('calls DELETE on the correct path', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE(''));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.deleteUserPhone.handler(ctx, {
        user_id: 'DU1234',
        phone_id: 'DP5678',
      });
      const callConfig = request.mock.calls[0][0];
      expect(callConfig.method).toBe('DELETE');
      expect(callConfig.url).toContain('/users/DU1234/phones/DP5678');
    });
  });

  describe('getPhone', () => {
    it('calls GET on the correct path', async () => {
      const request = jest
        .fn()
        .mockResolvedValue(OK_RESPONSE({ phone_id: 'DP5678', number: '+15551234567' }));
      const ctx = mockCtx({ request });
      const result = await CiscoDuo.actions.getPhone.handler(ctx, { phone_id: 'DP5678' });
      expect(result).toEqual({ response: { phone_id: 'DP5678', number: '+15551234567' } });
      expect(request.mock.calls[0][0].url).toContain('/phones/DP5678');
    });
  });

  describe('listGroups', () => {
    it('calls GET /admin/v1/groups', async () => {
      const request = jest
        .fn()
        .mockResolvedValue(
          OK_RESPONSE([{ group_id: 'DG1234', name: 'Quarantine' }], { total_objects: 1 })
        );
      const ctx = mockCtx({ request });
      const result = await CiscoDuo.actions.listGroups.handler(ctx, {});
      expect(result).toEqual({
        response: [{ group_id: 'DG1234', name: 'Quarantine' }],
        metadata: { total_objects: 1 },
      });
    });
  });

  describe('listUserGroups', () => {
    it('calls the correct path', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE([], { total_objects: 0 }));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.listUserGroups.handler(ctx, { user_id: 'DU1234' });
      expect(request.mock.calls[0][0].url).toContain('/users/DU1234/groups');
    });
  });

  describe('listUserTokens', () => {
    it('calls the correct path', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE([], { total_objects: 0 }));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.listUserTokens.handler(ctx, { user_id: 'DU1234' });
      expect(request.mock.calls[0][0].url).toContain('/users/DU1234/tokens');
    });
  });

  // -------------------------------------------------------------------------
  // Error handling
  // -------------------------------------------------------------------------

  describe('error handling', () => {
    it('surfaces Duo error message from FAIL stat in response body', async () => {
      const request = jest.fn().mockResolvedValue({
        data: {
          stat: 'FAIL',
          code: 40003,
          message: 'Invalid parameter',
          message_detail: 'username already exists',
        },
      });
      const ctx = mockCtx({ request });
      await expect(CiscoDuo.actions.listUsers.handler(ctx, {})).rejects.toThrow(
        /Invalid parameter.*username already exists.*40003/
      );
    });

    it('surfaces Duo error from axios error response', async () => {
      const error = new Error('Request failed') as Error & {
        response: { status: number; data: { stat: string; code: number; message: string } };
      };
      error.response = {
        status: 401,
        data: { stat: 'FAIL', code: 40102, message: 'Invalid signature in request credentials' },
      };
      const request = jest.fn().mockRejectedValue(error);
      const ctx = mockCtx({ request });
      await expect(CiscoDuo.actions.getUser.handler(ctx, { user_id: 'DU1234' })).rejects.toThrow(
        /Invalid signature.*HTTP 401/
      );
    });

    it('handles network errors without response', async () => {
      const request = jest.fn().mockRejectedValue(new Error('ECONNREFUSED'));
      const ctx = mockCtx({ request });
      await expect(CiscoDuo.actions.listGroups.handler(ctx, {})).rejects.toThrow(/ECONNREFUSED/);
    });

    it('throws when 2xx response has no stat (e.g. proxy HTML page)', async () => {
      const request = jest.fn().mockResolvedValue({ data: '<html>Proxy error</html>' });
      const ctx = mockCtx({ request });
      await expect(CiscoDuo.actions.listUsers.handler(ctx, {})).rejects.toThrow(
        /Unexpected Duo API response/i
      );
    });
  });

  // -------------------------------------------------------------------------
  // maxRedirects: 0
  // -------------------------------------------------------------------------

  describe('redirect handling', () => {
    it('sets maxRedirects to 0 on every request', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE([]));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.listUsers.handler(ctx, {});
      expect(request.mock.calls[0][0].maxRedirects).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // Input validation
  // -------------------------------------------------------------------------

  describe('input validation', () => {
    it('rejects user_id with dot segments', () => {
      const schema = CiscoDuo.actions.getUser.input;
      const result = schema.safeParse({ user_id: '../etc/passwd' });
      expect(result.success).toBe(false);
    });

    it('rejects user_id with encoded dot segments', () => {
      const schema = CiscoDuo.actions.getUser.input;
      const result = schema.safeParse({ user_id: '%2e%2e/foo' });
      expect(result.success).toBe(false);
    });

    it('accepts valid Duo user_id', () => {
      const schema = CiscoDuo.actions.getUser.input;
      const result = schema.safeParse({ user_id: 'DUYHV6TJBC3O4RITS1WC' });
      expect(result.success).toBe(true);
    });

    it('rejects empty user_id', () => {
      const schema = CiscoDuo.actions.getUser.input;
      const result = schema.safeParse({ user_id: '' });
      expect(result.success).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // Configured timeout usage (E31)
  // -------------------------------------------------------------------------

  describe('timeout handling (E31)', () => {
    it('uses configured timeout when lower', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE([]));
      const ctx = mockCtx({ request, timeout: 15_000 });
      await CiscoDuo.actions.listUsers.handler(ctx, {});
      expect(request.mock.calls[0][0].timeout).toBe(15_000);
    });

    it('uses the client timeout as configured', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE([]));
      const ctx = mockCtx({ request, timeout: 60_000 });
      await CiscoDuo.actions.listUsers.handler(ctx, {});
      expect(request.mock.calls[0][0].timeout).toBe(60_000);
    });

    it('authenticate: respects operator-configured timeout when lower than 70 s', async () => {
      const request = jest
        .fn()
        .mockResolvedValue(OK_RESPONSE({ result: 'allow', status: 'allow', status_msg: 'Ok' }));
      const ctx = mockCtx({ request, timeout: 15_000 });
      await CiscoDuo.actions.authenticate.handler(ctx, {
        username: 'alice',
        factor: 'push' as const,
        device: 'auto',
      });
      expect(request.mock.calls[0][0].timeout).toBe(15_000);
    });

    it('authenticate: caps at Kibana default (60 s) when operator sets responseTimeout to 60 s', async () => {
      const request = jest
        .fn()
        .mockResolvedValue(OK_RESPONSE({ result: 'allow', status: 'allow', status_msg: 'Ok' }));
      const ctx = mockCtx({ request, timeout: 60_000 });
      await CiscoDuo.actions.authenticate.handler(ctx, {
        username: 'alice',
        factor: 'push' as const,
        device: 'auto',
      });
      expect(request.mock.calls[0][0].timeout).toBe(60_000);
    });

    it('authenticate: defaults to 70 s when no timeout is configured', async () => {
      const request = jest
        .fn()
        .mockResolvedValue(OK_RESPONSE({ result: 'allow', status: 'allow', status_msg: 'Ok' }));
      const ctx = mockCtx({ request });
      (ctx.client.defaults as Record<string, unknown>).timeout = undefined;
      await CiscoDuo.actions.authenticate.handler(ctx, {
        username: 'alice',
        factor: 'push' as const,
        device: 'auto',
      });
      expect(request.mock.calls[0][0].timeout).toBe(70_000);
    });

    it('authenticate: defaults to 70 s when operator sets responseTimeout to 0 (disabled)', async () => {
      const request = jest
        .fn()
        .mockResolvedValue(OK_RESPONSE({ result: 'allow', status: 'allow', status_msg: 'Ok' }));
      const ctx = mockCtx({ request });
      (ctx.client.defaults as Record<string, unknown>).timeout = 0;
      await CiscoDuo.actions.authenticate.handler(ctx, {
        username: 'alice',
        factor: 'push' as const,
        device: 'auto',
      });
      expect(request.mock.calls[0][0].timeout).toBe(70_000);
    });
  });

  // -------------------------------------------------------------------------
  // HTTP policy tests (C-http-policy): retry behaviour, rate-limit headers
  // -------------------------------------------------------------------------

  describe('HTTP policy (C-http-policy)', () => {
    it('does not retry on 400 (client error)', async () => {
      const error = new Error('Bad Request') as Error & {
        response: { status: number; data: { stat: string; code: number; message: string } };
      };
      error.response = {
        status: 400,
        data: { stat: 'FAIL', code: 40002, message: 'Invalid parameters.' },
      };
      const request = jest.fn().mockRejectedValue(error);
      const ctx = mockCtx({ request });
      await expect(CiscoDuo.actions.listUsers.handler(ctx, {})).rejects.toThrow(
        /Invalid parameters/
      );
      // Only one attempt — no retry on 4xx
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('does not retry on 401 (auth error)', async () => {
      const error = new Error('Unauthorized') as Error & {
        response: { status: number; data: { stat: string; code: number; message: string } };
      };
      error.response = {
        status: 401,
        data: { stat: 'FAIL', code: 40103, message: 'Invalid signature in request credentials' },
      };
      const request = jest.fn().mockRejectedValue(error);
      const ctx = mockCtx({ request });
      await expect(CiscoDuo.actions.listUsers.handler(ctx, {})).rejects.toThrow(
        /Invalid signature/
      );
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('does not retry on 429 (rate limit)', async () => {
      // The connector does not implement its own retry; Kibana retry policy is external
      const error = new Error('Too Many Requests') as Error & {
        response: { status: number; data: { stat: string; code: number; message: string } };
      };
      error.response = {
        status: 429,
        data: { stat: 'FAIL', code: 42901, message: 'Rate limit exceeded.' },
      };
      const request = jest.fn().mockRejectedValue(error);
      const ctx = mockCtx({ request });
      await expect(CiscoDuo.actions.listUsers.handler(ctx, {})).rejects.toThrow(
        /Rate limit exceeded/
      );
      expect(request).toHaveBeenCalledTimes(1);
    });
  });

  // -------------------------------------------------------------------------
  // Edge case tests
  // -------------------------------------------------------------------------

  describe('edge cases', () => {
    it('Date header is set to current UTC time (Duo requires within 15 min)', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE([]));
      const ctx = mockCtx({ request });
      const before = new Date();
      await CiscoDuo.actions.listUsers.handler(ctx, {});
      const after = new Date();
      const dateHeader = request.mock.calls[0][0].headers.Date as string;
      expect(dateHeader).toBeDefined();
      const sent = new Date(dateHeader).getTime();
      // Within 1 second of test execution
      expect(sent).toBeGreaterThanOrEqual(before.getTime() - 1000);
      expect(sent).toBeLessThanOrEqual(after.getTime() + 1000);
    });

    it('throws when apiUrl is missing', async () => {
      const ctx = mockCtx({ config: { apiUrl: '' } });
      await expect(CiscoDuo.actions.listUsers.handler(ctx, {})).rejects.toThrow(
        /missing the required Duo API hostname/
      );
    });

    it('authenticate throws when authIntegrationKey is empty', async () => {
      const ctx = mockCtx({ secrets: { authIntegrationKey: '', authSecretKey: '' } });
      await expect(
        CiscoDuo.actions.authenticate.handler(ctx, {
          user_id: 'DU1234',
          factor: 'push' as const,
        })
      ).rejects.toThrow(/Auth API credentials.*not configured/);
    });

    it('authenticate schema rejects the passcode factor (OTPs logged in step history)', () => {
      const schema = CiscoDuo.actions.authenticate.input;
      // Even with a valid passcode value, the factor enum does not include 'passcode'
      const result = schema.safeParse({ user_id: 'DU1', factor: 'passcode', passcode: '123456' });
      expect(result.success).toBe(false);
    });

    it('getApiUrl rejects a non-loopback http URL', async () => {
      const ctx = mockCtx({ config: { apiUrl: 'http://api-external.example.com' } });
      await expect(CiscoDuo.actions.listUsers.handler(ctx, {})).rejects.toThrow(/HTTPS/);
    });

    it('getApiUrl rejects http://[::1] (loopback HTTP not allowed)', async () => {
      const ctx = mockCtx({ config: { apiUrl: 'http://[::1]' } });
      await expect(CiscoDuo.actions.listUsers.handler(ctx, {})).rejects.toThrow(/HTTPS/);
    });

    it('getApiUrl rejects a non-http non-https scheme on loopback', async () => {
      const ctx = mockCtx({ config: { apiUrl: 'ftp://[::1]' } });
      await expect(CiscoDuo.actions.listUsers.handler(ctx, {})).rejects.toThrow(/HTTPS/);
    });

    it('getApiUrl strips path/query/fragment from configured URL', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE({ users: [] }));
      const ctx = mockCtx({
        config: { apiUrl: 'https://api-test1234.duosecurity.com/some/path?q=1#frag' },
        request,
      });
      await CiscoDuo.actions.listUsers.handler(ctx, {});
      const reqUrl: string = request.mock.calls[0][0].url;
      expect(reqUrl).toMatch(/^https:\/\/api-test1234\.duosecurity\.com\//);
      expect(reqUrl).not.toContain('/some/path');
    });

    it('getApiUrl preserves a non-default HTTPS port', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE({ users: [] }));
      const ctx = mockCtx({
        config: { apiUrl: 'https://api-test1234.duosecurity.com:8443' },
        request,
      });
      await CiscoDuo.actions.listUsers.handler(ctx, {});
      const reqUrl: string = request.mock.calls[0][0].url;
      expect(reqUrl).toMatch(/^https:\/\/api-test1234\.duosecurity\.com:8443\//);
    });

    it('getApiUrl accepts a Duo Federal hostname (api-*.duofederal.com)', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE({ users: [] }));
      const ctx = mockCtx({
        config: { apiUrl: 'https://api-test1234.duofederal.com' },
        request,
      });
      await CiscoDuo.actions.listUsers.handler(ctx, {});
      const reqUrl: string = request.mock.calls[0][0].url;
      expect(reqUrl).toMatch(/^https:\/\/api-test1234\.duofederal\.com\//);
    });

    it('getApiUrl rejects a non-Duo hostname', async () => {
      const ctx = mockCtx({ config: { apiUrl: 'https://api-evil.example.com' } });
      await expect(CiscoDuo.actions.listUsers.handler(ctx, {})).rejects.toThrow(
        /must be a Duo tenant hostname/
      );
    });

    it('signRequest encodes RFC 3986 reserved characters in param values', async () => {
      const { signRequest } = await import('./client');
      const base = {
        date: 'Mon, 01 Jan 2024 00:00:00 GMT',
        method: 'POST',
        host: 'api-test.duosecurity.com',
        path: '/admin/v1/users',
        integrationKey: 'DIXXXXXXXXXXXXXXXXXX',
        secretKey: 'secret',
      };
      const special = await signRequest({ ...base, params: { notes: "O'Brien (IR-123)!" } });
      // Compute the expected signature: RFC 3986 encodes !'()* beyond encodeURIComponent.
      const rfc3986Encode = (s: string) =>
        encodeURIComponent(s).replace(
          /[!'()*]/g,
          (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
        );
      const canonical = [
        base.date,
        base.method.toUpperCase(),
        base.host.toLowerCase(),
        base.path,
        `notes=${rfc3986Encode("O'Brien (IR-123)!")}`,
      ].join('\n');
      const keyMaterial = new TextEncoder().encode(base.secretKey);
      const cryptoKey = await crypto.subtle.importKey(
        'raw',
        keyMaterial,
        { name: 'HMAC', hash: 'SHA-1' },
        false,
        ['sign']
      );
      const sigBuf = await crypto.subtle.sign(
        'HMAC',
        cryptoKey,
        new TextEncoder().encode(canonical)
      );
      const hex = Array.from(new Uint8Array(sigBuf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      const expectedHeader = `Basic ${Buffer.from(`${base.integrationKey}:${hex}`).toString('base64')}`;
      expect(special).toBe(expectedHeader);
    });

    it('preauthUser strips enroll_portal_url from the response', async () => {
      const request = jest.fn().mockResolvedValue(
        // Duo returns result=enroll with an enrollment URL when the user has no devices.
        // The URL authorizes enrollment and must not appear in model-visible results.
        OK_RESPONSE({
          result: 'enroll',
          status_msg: 'Account is not enrolled.',
          enroll_portal_url: 'https://api-test.duosecurity.com/portal?code=test',
        })
      );
      const ctx = mockCtx({ request });
      const result = await CiscoDuo.actions.preauthUser.handler(ctx, { username: 'newuser' });
      expect(result).toEqual({
        response: {
          result: 'enroll',
          status_msg: 'Account is not enrolled.',
          // enroll_portal_url must be absent
        },
      });
      expect((result as { response: Record<string, unknown> }).response).not.toHaveProperty(
        'enroll_portal_url'
      );
    });

    it('preauthUser does not accept trusted_device_token', () => {
      const schema = CiscoDuo.actions.preauthUser.input;
      const result = schema.safeParse({
        username: 'alice',
        trusted_device_token: 'some-token',
      });
      expect(result.success).toBe(false);
    });

    it('getAuthenticationLogs accepts valid results filter values', () => {
      const schema = CiscoDuo.actions.getAuthenticationLogs.input;
      const parsed = schema.safeParse({
        mintime: 1700000000000,
        results: ['success', 'denied', 'fraud'],
      });
      expect(parsed.success).toBe(true);
    });

    it('getAuthenticationLogs rejects invalid results filter values', () => {
      const schema = CiscoDuo.actions.getAuthenticationLogs.input;
      const parsed = schema.safeParse({
        mintime: 1700000000000,
        results: ['win'],
      });
      expect(parsed.success).toBe(false);
    });
  });
});
