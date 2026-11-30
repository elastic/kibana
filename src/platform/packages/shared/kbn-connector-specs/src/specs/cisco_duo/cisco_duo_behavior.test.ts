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

if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    configurable: true,
  });
}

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
      integrationKey: 'DIXXXXXXXXXXXXXXXXXX',
      secretKey: 'test-secret-key-0000000000000000000000',
      authIntegrationKey: 'DIAAAAAAAAAAAAAAAA',
      authSecretKey: 'test-auth-secret-key-00000000000000',
      ...opts?.config,
    },
    secrets: {
      ...opts?.secrets,
    },
    log: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } as unknown,
  } as unknown as ActionContext);

const OK_RESPONSE = (response: unknown, metadata?: unknown) => ({
  data: { stat: 'OK', response, ...(metadata ? { metadata } : {}) },
});

// ---------------------------------------------------------------------------
// Behavior matrix (M1/M2): state-changing action scenarios
// ---------------------------------------------------------------------------

describe('Cisco Duo connector — behavior matrix', () => {
  const axiosError = (status: number, body: Record<string, unknown>) => {
    const err = new Error('Request failed') as Error & {
      response: { status: number; data: Record<string, unknown> };
    };
    err.response = { status, data: body };
    return err;
  };

  // --- updateUser ---
  describe('updateUser', () => {
    it('S1: succeeds when user is already in the target status', async () => {
      const request = jest
        .fn()
        .mockResolvedValue(OK_RESPONSE({ user_id: 'DU1234', status: 'disabled' }));
      const ctx = mockCtx({ request });
      const result = await CiscoDuo.actions.updateUser.handler(ctx, {
        user_id: 'DU1234',
        status: 'disabled',
      });
      expect(result).toEqual({
        response: { user_id: 'DU1234', status: 'disabled' },
      });
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('S6: surfaces vendor error for invalid parameter', async () => {
      const request = jest.fn().mockRejectedValue(
        axiosError(400, {
          stat: 'FAIL',
          code: 40003,
          message: 'Invalid parameter',
          message_detail: 'Invalid status',
        })
      );
      const ctx = mockCtx({ request });
      await expect(
        CiscoDuo.actions.updateUser.handler(ctx, {
          user_id: 'DU1234',
          status: 'disabled',
        })
      ).rejects.toThrow(/Invalid parameter.*Invalid status.*HTTP 400/);
    });

    it('S7: repeat call with same status succeeds (idempotent)', async () => {
      const request = jest
        .fn()
        .mockResolvedValue(OK_RESPONSE({ user_id: 'DU1234', status: 'disabled' }));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.updateUser.handler(ctx, {
        user_id: 'DU1234',
        status: 'disabled',
      });
      const result = await CiscoDuo.actions.updateUser.handler(ctx, {
        user_id: 'DU1234',
        status: 'disabled',
      });
      expect(result).toEqual({
        response: { user_id: 'DU1234', status: 'disabled' },
      });
    });
  });

  // --- deleteUser ---
  describe('deleteUser', () => {
    it('S1: vendor error when user does not exist (already deleted)', async () => {
      const request = jest.fn().mockRejectedValue(
        axiosError(404, {
          stat: 'FAIL',
          code: 40401,
          message: 'Resource not found',
        })
      );
      const ctx = mockCtx({ request });
      await expect(
        CiscoDuo.actions.deleteUser.handler(ctx, { user_id: 'DU_GONE' })
      ).rejects.toThrow(/Resource not found.*HTTP 404/);
    });

    it('S6: vendor error from bad request', async () => {
      const request = jest.fn().mockRejectedValue(
        axiosError(400, {
          stat: 'FAIL',
          code: 40003,
          message: 'Invalid request',
        })
      );
      const ctx = mockCtx({ request });
      await expect(
        CiscoDuo.actions.deleteUser.handler(ctx, { user_id: 'DU1234' })
      ).rejects.toThrow(/Invalid request.*HTTP 400/);
    });

    it('S7: repeat delete returns vendor 404 (already gone)', async () => {
      const request = jest
        .fn()
        .mockResolvedValueOnce(OK_RESPONSE(''))
        .mockRejectedValueOnce(
          axiosError(404, {
            stat: 'FAIL',
            code: 40401,
            message: 'Resource not found',
          })
        );
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.deleteUser.handler(ctx, { user_id: 'DU1234' });
      await expect(
        CiscoDuo.actions.deleteUser.handler(ctx, { user_id: 'DU1234' })
      ).rejects.toThrow(/Resource not found/);
    });
  });

  // --- createBypassCode ---
  describe('createBypassCode', () => {
    it('S6: vendor error for unknown user_id', async () => {
      const request = jest.fn().mockRejectedValue(
        axiosError(404, {
          stat: 'FAIL',
          code: 40401,
          message: 'Resource not found',
        })
      );
      const ctx = mockCtx({ request });
      await expect(
        CiscoDuo.actions.createBypassCode.handler(ctx, { user_id: 'DU_BOGUS' })
      ).rejects.toThrow(/Resource not found/);
    });

    it('S7: repeat call generates new codes each time', async () => {
      const request = jest
        .fn()
        .mockResolvedValueOnce(OK_RESPONSE(['111111']))
        .mockResolvedValueOnce(OK_RESPONSE(['222222']));
      const ctx = mockCtx({ request });
      const first = await CiscoDuo.actions.createBypassCode.handler(ctx, {
        user_id: 'DU1234',
        count: 1,
      });
      const second = await CiscoDuo.actions.createBypassCode.handler(ctx, {
        user_id: 'DU1234',
        count: 1,
      });
      expect(first).toEqual({ response: ['111111'] });
      expect(second).toEqual({ response: ['222222'] });
    });
  });

  // --- deleteUserPhone ---
  describe('deleteUserPhone', () => {
    it('S1: vendor error when phone is not associated with the user', async () => {
      const request = jest.fn().mockRejectedValue(
        axiosError(404, {
          stat: 'FAIL',
          code: 40401,
          message: 'Resource not found',
        })
      );
      const ctx = mockCtx({ request });
      await expect(
        CiscoDuo.actions.deleteUserPhone.handler(ctx, {
          user_id: 'DU1234',
          phone_id: 'DP_GONE',
        })
      ).rejects.toThrow(/Resource not found/);
    });

    it('S6: vendor error from invalid phone_id', async () => {
      const request = jest.fn().mockRejectedValue(
        axiosError(400, {
          stat: 'FAIL',
          code: 40003,
          message: 'Invalid parameter',
          message_detail: 'Invalid phone_id',
        })
      );
      const ctx = mockCtx({ request });
      await expect(
        CiscoDuo.actions.deleteUserPhone.handler(ctx, {
          user_id: 'DU1234',
          phone_id: 'DPBAD',
        })
      ).rejects.toThrow(/Invalid parameter.*Invalid phone_id/);
    });

    it('S7: repeat removal returns vendor 404 (already removed)', async () => {
      const request = jest
        .fn()
        .mockResolvedValueOnce(OK_RESPONSE(''))
        .mockRejectedValueOnce(
          axiosError(404, {
            stat: 'FAIL',
            code: 40401,
            message: 'Resource not found',
          })
        );
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.deleteUserPhone.handler(ctx, {
        user_id: 'DU1234',
        phone_id: 'DP5678',
      });
      await expect(
        CiscoDuo.actions.deleteUserPhone.handler(ctx, {
          user_id: 'DU1234',
          phone_id: 'DP5678',
        })
      ).rejects.toThrow(/Resource not found/);
    });
  });

  // --- addUserToGroup ---
  describe('addUserToGroup', () => {
    it('S1: succeeds when user is already in the group (idempotent)', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE(''));
      const ctx = mockCtx({ request });
      const result = await CiscoDuo.actions.addUserToGroup.handler(ctx, {
        user_id: 'DU1234',
        group_id: 'DG5678',
      });
      expect(result).toEqual({ response: '' });
    });

    it('S6: vendor error for unknown group_id', async () => {
      const request = jest.fn().mockRejectedValue(
        axiosError(404, {
          stat: 'FAIL',
          code: 40401,
          message: 'Resource not found',
        })
      );
      const ctx = mockCtx({ request });
      await expect(
        CiscoDuo.actions.addUserToGroup.handler(ctx, {
          user_id: 'DU1234',
          group_id: 'DG_BOGUS',
        })
      ).rejects.toThrow(/Resource not found/);
    });

    it('S7: repeat add succeeds (Duo is idempotent for group membership)', async () => {
      const request = jest.fn().mockResolvedValue(OK_RESPONSE(''));
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.addUserToGroup.handler(ctx, {
        user_id: 'DU1234',
        group_id: 'DG5678',
      });
      const result = await CiscoDuo.actions.addUserToGroup.handler(ctx, {
        user_id: 'DU1234',
        group_id: 'DG5678',
      });
      expect(result).toEqual({ response: '' });
    });
  });

  // --- removeUserFromGroup ---
  describe('removeUserFromGroup', () => {
    it('S1: vendor error when user is not in the group (already removed)', async () => {
      const request = jest.fn().mockRejectedValue(
        axiosError(404, {
          stat: 'FAIL',
          code: 40401,
          message: 'Resource not found',
        })
      );
      const ctx = mockCtx({ request });
      await expect(
        CiscoDuo.actions.removeUserFromGroup.handler(ctx, {
          user_id: 'DU1234',
          group_id: 'DG_GONE',
        })
      ).rejects.toThrow(/Resource not found/);
    });

    it('S6: vendor error from invalid combination', async () => {
      const request = jest.fn().mockRejectedValue(
        axiosError(400, {
          stat: 'FAIL',
          code: 40003,
          message: 'Invalid parameter',
        })
      );
      const ctx = mockCtx({ request });
      await expect(
        CiscoDuo.actions.removeUserFromGroup.handler(ctx, {
          user_id: 'DU1234',
          group_id: 'DGBAD',
        })
      ).rejects.toThrow(/Invalid parameter/);
    });

    it('S7: repeat removal returns vendor 404 (already not a member)', async () => {
      const request = jest
        .fn()
        .mockResolvedValueOnce(OK_RESPONSE(''))
        .mockRejectedValueOnce(
          axiosError(404, {
            stat: 'FAIL',
            code: 40401,
            message: 'Resource not found',
          })
        );
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.removeUserFromGroup.handler(ctx, {
        user_id: 'DU1234',
        group_id: 'DG5678',
      });
      await expect(
        CiscoDuo.actions.removeUserFromGroup.handler(ctx, {
          user_id: 'DU1234',
          group_id: 'DG5678',
        })
      ).rejects.toThrow(/Resource not found/);
    });
  });

  // --- authenticate ---
  describe('authenticate', () => {
    it('S2: fails when user_id is unknown', async () => {
      const request = jest.fn().mockRejectedValue(
        axiosError(400, {
          stat: 'FAIL',
          code: 40003,
          message: 'Invalid request',
          message_detail: 'Unknown user_id',
        })
      );
      const ctx = mockCtx({ request });
      await expect(
        CiscoDuo.actions.authenticate.handler(ctx, {
          user_id: 'DU_UNKNOWN',
          factor: 'push' as const,
          device: 'auto',
        })
      ).rejects.toThrow(/Invalid request.*Unknown user_id/);
    });

    it('S5: surfaces upstream error when auth service fails', async () => {
      const request = jest.fn().mockRejectedValue(
        axiosError(500, {
          stat: 'FAIL',
          code: 50001,
          message: 'Internal server error',
        })
      );
      const ctx = mockCtx({ request });
      await expect(
        CiscoDuo.actions.authenticate.handler(ctx, {
          username: 'alice',
          factor: 'push' as const,
          device: 'auto',
        })
      ).rejects.toThrow(/Internal server error.*HTTP 500/);
    });

    it('S6: returns deny when user denies the push', async () => {
      const request = jest
        .fn()
        .mockResolvedValueOnce(OK_RESPONSE({ txid: 'tx_deny' }))
        .mockResolvedValueOnce(
          OK_RESPONSE({ result: 'deny', status: 'deny', status_msg: 'Login request denied.' })
        );
      const ctx = mockCtx({ request });
      const result = await CiscoDuo.actions.authenticate.handler(ctx, {
        username: 'alice',
        factor: 'push' as const,
        device: 'auto',
      });
      expect(result).toEqual({
        response: { result: 'deny', status: 'deny', status_msg: 'Login request denied.' },
      });
    });

    it('S7: repeat auth sends a new request each time', async () => {
      const request = jest
        .fn()
        .mockResolvedValueOnce(OK_RESPONSE({ txid: 'tx1' }))
        .mockResolvedValueOnce(
          OK_RESPONSE({ result: 'allow', status: 'allow', status_msg: 'Ok' })
        )
        .mockResolvedValueOnce(OK_RESPONSE({ txid: 'tx2' }))
        .mockResolvedValueOnce(
          OK_RESPONSE({ result: 'allow', status: 'allow', status_msg: 'Ok' })
        );
      const ctx = mockCtx({ request });
      await CiscoDuo.actions.authenticate.handler(ctx, {
        username: 'alice',
        factor: 'push' as const,
        device: 'auto',
      });
      const second = await CiscoDuo.actions.authenticate.handler(ctx, {
        username: 'alice',
        factor: 'push' as const,
        device: 'auto',
      });
      expect(second).toEqual({
        response: { result: 'allow', status: 'allow', status_msg: 'Ok' },
      });
      // 4 total requests: auth + poll + auth + poll
      expect(request).toHaveBeenCalledTimes(4);
    });
  });
});
