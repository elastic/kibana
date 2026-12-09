/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { withoutBookkeeping } from './client';
import { DIRECTORY, USER, accepts, createContext, googleError, run, sent } from './test_helpers';

const TOKEN = {
  kind: 'admin#directory#token',
  etag: '"t"',
  clientId: '123-abc.apps.googleusercontent.com',
  displayText: 'Example App',
  scopes: ['https://www.googleapis.com/auth/drive'],
  userKey: '104512345678901234567',
  anonymous: false,
  nativeApp: false,
};

const ASP = {
  kind: 'admin#directory#asp',
  etag: '"a"',
  codeId: 42,
  name: 'Mail client',
  creationTime: '1700000000000',
  lastTimeUsed: '1710000000000',
  userKey: '104512345678901234567',
};

describe('Google Workspace Admin account security actions', () => {
  beforeEach(() => {});

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('listUserTokens', () => {
    it('returns the grants without kind and etag', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { kind: 'x', items: [TOKEN] } });
      const result = await run('listUserTokens', ctx, { userKey: 'jdoe@example.com' });
      expect(sent(request).url).toBe(`${DIRECTORY}/users/jdoe%40example.com/tokens`);
      const expected = withoutBookkeeping(TOKEN);
      expect(result).toEqual({ items: [expected] });
    });

    it('returns an empty list when Google omits items', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { kind: 'admin#directory#tokenList' } });
      expect(await run('listUserTokens', ctx, { userKey: 'jdoe@example.com' })).toEqual({
        items: [],
      });
    });
  });

  describe('revokeUserToken', () => {
    const input = { userKey: 'jdoe@example.com', clientId: TOKEN.clientId };

    it('deletes the grant and reports revoked', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 204, data: '' });
      expect(await run('revokeUserToken', ctx, input)).toEqual({ ...input, status: 'revoked' });
      expect(sent(request)).toEqual({
        method: 'DELETE',
        url: `${DIRECTORY}/users/jdoe%40example.com/tokens/123-abc.apps.googleusercontent.com`,
        params: undefined,
        data: undefined,
      });
    });

    it.each([
      [404, 'Resource Not Found'],
      [403, 'Not Authorized to access this resource/api'],
    ])(
      "throws Google's %s with its message and sends no other request",
      async (status, message) => {
        const { ctx, request } = createContext();
        request.mockRejectedValue(googleError(status, message));
        await expect(run('revokeUserToken', ctx, input)).rejects.toThrow(
          `Google Workspace API error (${status}): ${message}`
        );
        expect(request).toHaveBeenCalledTimes(1);
      }
    );

    it('rejects a client ID with a path separator before any request', () => {
      expect(accepts('revokeUserToken', { userKey: 'a@example.com', clientId: '../users' })).toBe(
        false
      );
    });

    it.each([
      ['revokeUserToken', { userKey: 'a@example.com', clientId: '..' }],
      ['revokeUserToken', { userKey: 'a@example.com', clientId: '.' }],
      ['revokeUserToken', { userKey: '..', clientId: 'client-1' }],
      ['revokeAppPasswords', { userKey: '.', codeId: 1 }],
      ['signOutUser', { userKey: '..' }],
    ] as const)('rejects the dot segment in %s %j before any request', (name, actionInput) => {
      expect(accepts(name, actionInput)).toBe(false);
    });
  });

  describe('listAppPasswords and revokeAppPasswords', () => {
    it('lists app passwords without kind and etag', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { items: [ASP] } });
      const result = await run('listAppPasswords', ctx, { userKey: 'jdoe@example.com' });
      expect(sent(request).url).toBe(`${DIRECTORY}/users/jdoe%40example.com/asps`);
      const expected = withoutBookkeeping(ASP);
      expect(result).toEqual({ items: [expected] });
    });

    it('deletes one app password by code ID', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 204, data: '' });
      expect(
        await run('revokeAppPasswords', ctx, { userKey: 'jdoe@example.com', codeId: 42 })
      ).toEqual({ userKey: 'jdoe@example.com', codeId: 42, status: 'revoked' });
      expect(sent(request).method).toBe('DELETE');
      expect(sent(request).url).toBe(`${DIRECTORY}/users/jdoe%40example.com/asps/42`);
    });

    it.each([
      [400, 'Invalid Input'],
      [404, 'Resource Not Found'],
    ])(
      "throws Google's %s with its message and sends no other request",
      async (status, message) => {
        const { ctx, request } = createContext();
        request.mockRejectedValue(googleError(status, message));
        await expect(
          run('revokeAppPasswords', ctx, { userKey: 'jdoe@example.com', codeId: 7 })
        ).rejects.toThrow(`Google Workspace API error (${status}): ${message}`);
        expect(request).toHaveBeenCalledTimes(1);
      }
    );

    it.each([-1, 1.5, 2147483648])('rejects code ID %s before any request', (codeId) => {
      expect(accepts('revokeAppPasswords', { userKey: 'a@example.com', codeId })).toBe(false);
    });

    it('accepts a code ID rendered as text by a workflow template', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 204, data: '' });
      expect(
        await run('revokeAppPasswords', ctx, { userKey: 'jdoe@example.com', codeId: '42' })
      ).toEqual({ userKey: 'jdoe@example.com', codeId: 42, status: 'revoked' });
      expect(sent(request).url).toBe(`${DIRECTORY}/users/jdoe%40example.com/asps/42`);
    });

    it.each(['', '-1', '1.5', '42abc'])('rejects code ID text %j before any request', (codeId) => {
      expect(accepts('revokeAppPasswords', { userKey: 'a@example.com', codeId })).toBe(false);
    });
  });

  describe('listVerificationCodes', () => {
    it('returns the count and owner of each code, never the code values', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({
        status: 200,
        data: {
          kind: 'admin#directory#verificationCodesList',
          items: [
            { kind: 'k', etag: 'e', userId: USER.id, verificationCode: '90817263' },
            { kind: 'k', etag: 'e', userId: USER.id, verificationCode: '55443322' },
          ],
        },
      });
      const result = await run('listVerificationCodes', ctx, { userKey: 'jdoe@example.com' });
      expect(sent(request).url).toBe(`${DIRECTORY}/users/jdoe%40example.com/verificationCodes`);
      expect(result).toEqual({ count: 2, items: [{ userId: USER.id }, { userId: USER.id }] });
      expect(JSON.stringify(result)).not.toMatch(/90817263|55443322|verificationCode/);
    });

    it('returns count 0 when the user has no valid codes', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: {} });
      expect(await run('listVerificationCodes', ctx, { userKey: 'jdoe@example.com' })).toEqual({
        count: 0,
        items: [],
      });
    });
  });

  describe('invalidateVerificationCodes', () => {
    it('posts the invalidation and reports invalidated', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 204, data: '' });
      expect(
        await run('invalidateVerificationCodes', ctx, { userKey: 'jdoe@example.com' })
      ).toEqual({ userKey: 'jdoe@example.com', invalidated: true, status: 'invalidated' });
      expect(sent(request)).toEqual({
        method: 'POST',
        url: `${DIRECTORY}/users/jdoe%40example.com/verificationCodes/invalidate`,
        params: undefined,
        data: undefined,
      });
    });

    it('succeeds again on a repeated invalidation', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 204, data: '' });
      await run('invalidateVerificationCodes', ctx, { userKey: 'jdoe@example.com' });
      expect(
        await run('invalidateVerificationCodes', ctx, { userKey: 'jdoe@example.com' })
      ).toEqual({ userKey: 'jdoe@example.com', invalidated: true, status: 'invalidated' });
    });

    it.each([
      [400, 'Invalid Input'],
      [412, 'Precondition failed'],
    ])(
      "throws Google's %s with its message and sends no other request",
      async (status, message) => {
        const { ctx, request } = createContext();
        request.mockRejectedValue(googleError(status, message));
        await expect(
          run('invalidateVerificationCodes', ctx, { userKey: 'jdoe@example.com' })
        ).rejects.toThrow(`Google Workspace API error (${status}): ${message}`);
        expect(request).toHaveBeenCalledTimes(1);
      }
    );
  });
});
