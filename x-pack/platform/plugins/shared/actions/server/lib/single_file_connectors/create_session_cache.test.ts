/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { MockedLogger } from '@kbn/logging-mocks';
import { connectorTokenClientMock } from '../connector_token_client.mock';
import {
  AUTH_SESSION_TOKEN_TYPE,
  createSessionCache,
  SESSION_TOKEN_TYPE,
} from './create_session_cache';

describe('createSessionCache', () => {
  const connectorId = 'connector-1';
  let logger: MockedLogger;
  let connectorTokenClient: ReturnType<typeof connectorTokenClientMock.create>;

  const makeToken = (overrides: { token: string; expiresAt?: string }) => ({
    id: 'shared:tok-1',
    connectorId,
    tokenType: SESSION_TOKEN_TYPE,
    createdAt: new Date().toISOString(),
    ...overrides,
  });

  beforeEach(() => {
    logger = loggingSystemMock.createLogger();
    connectorTokenClient = connectorTokenClientMock.create();
  });

  describe('get', () => {
    it('returns the stored token when it exists and has not expired', async () => {
      connectorTokenClient.get.mockResolvedValueOnce({
        hasErrors: false,
        connectorToken: makeToken({
          token: 'sid-123',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        }),
      });

      const cache = createSessionCache({ connectorId, connectorTokenClient, logger });
      await expect(cache.get()).resolves.toBe('sid-123');
      expect(connectorTokenClient.get).toHaveBeenCalledWith({
        connectorId,
        tokenType: SESSION_TOKEN_TYPE,
      });
    });

    it('returns null when no token is stored', async () => {
      connectorTokenClient.get.mockResolvedValueOnce({
        hasErrors: false,
        connectorToken: null,
      });

      const cache = createSessionCache({ connectorId, connectorTokenClient, logger });
      await expect(cache.get()).resolves.toBeNull();
    });

    it('returns null when the stored token is expired', async () => {
      connectorTokenClient.get.mockResolvedValueOnce({
        hasErrors: false,
        connectorToken: makeToken({
          token: 'sid-expired',
          expiresAt: new Date(Date.now() - 1000).toISOString(),
        }),
      });

      const cache = createSessionCache({ connectorId, connectorTokenClient, logger });
      await expect(cache.get()).resolves.toBeNull();
    });

    it('returns null when the stored token has no expiration timestamp', async () => {
      connectorTokenClient.get.mockResolvedValueOnce({
        hasErrors: false,
        connectorToken: makeToken({ token: 'sid-no-expiry' }),
      });

      const cache = createSessionCache({ connectorId, connectorTokenClient, logger });
      await expect(cache.get()).resolves.toBeNull();
    });

    it('returns null when reading the stored token reports errors', async () => {
      connectorTokenClient.get.mockResolvedValueOnce({
        hasErrors: true,
        connectorToken: null,
      });

      const cache = createSessionCache({ connectorId, connectorTokenClient, logger });
      await expect(cache.get()).resolves.toBeNull();
    });
  });

  describe('set', () => {
    it('creates a new session token when none exists', async () => {
      connectorTokenClient.get.mockResolvedValueOnce({
        hasErrors: false,
        connectorToken: null,
      });

      const cache = createSessionCache({ connectorId, connectorTokenClient, logger });
      await cache.set('sid-new', { expiresInSec: 300 });

      expect(connectorTokenClient.create).toHaveBeenCalledWith({
        connectorId,
        token: 'sid-new',
        expiresAtMillis: expect.any(String),
        tokenType: SESSION_TOKEN_TYPE,
      });
      expect(connectorTokenClient.update).not.toHaveBeenCalled();
    });

    it('updates the existing session token when one already exists', async () => {
      connectorTokenClient.get.mockResolvedValueOnce({
        hasErrors: false,
        connectorToken: makeToken({ token: 'sid-old' }),
      });

      const cache = createSessionCache({ connectorId, connectorTokenClient, logger });
      await cache.set('sid-new', { expiresInSec: 300 });

      expect(connectorTokenClient.update).toHaveBeenCalledWith({
        id: 'shared:tok-1',
        token: 'sid-new',
        expiresAtMillis: expect.any(String),
        tokenType: SESSION_TOKEN_TYPE,
      });
      expect(connectorTokenClient.create).not.toHaveBeenCalled();
    });

    it('deletes corrupt session tokens before creating when get reports errors', async () => {
      connectorTokenClient.get.mockResolvedValueOnce({
        hasErrors: true,
        connectorToken: null,
      });

      const cache = createSessionCache({ connectorId, connectorTokenClient, logger });
      await cache.set('sid-new', { expiresInSec: 300 });

      expect(connectorTokenClient.deleteConnectorTokens).toHaveBeenCalledWith({
        connectorId,
        tokenType: SESSION_TOKEN_TYPE,
      });
      expect(connectorTokenClient.create).toHaveBeenCalledWith({
        connectorId,
        token: 'sid-new',
        expiresAtMillis: expect.any(String),
        tokenType: SESSION_TOKEN_TYPE,
      });
    });

    it('logs a warning instead of throwing when persisting fails', async () => {
      connectorTokenClient.get.mockResolvedValueOnce({
        hasErrors: false,
        connectorToken: null,
      });
      connectorTokenClient.create.mockRejectedValueOnce(new Error('es down'));

      const cache = createSessionCache({ connectorId, connectorTokenClient, logger });
      await expect(cache.set('sid-new', { expiresInSec: 300 })).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('es down'));
    });

    it('rejects empty tokens, oversized tokens, and non-positive TTLs', async () => {
      const cache = createSessionCache({ connectorId, connectorTokenClient, logger });
      await expect(cache.set('', { expiresInSec: 60 })).rejects.toThrow();
      await expect(cache.set('a'.repeat(8193), { expiresInSec: 60 })).rejects.toThrow();
      await expect(cache.set('sid', { expiresInSec: 0 })).rejects.toThrow();
      await expect(cache.set('sid', { expiresInSec: -10 })).rejects.toThrow();
      await expect(cache.set('sid', { expiresInSec: Number.NaN })).rejects.toThrow();
    });
  });

  describe('delete', () => {
    it('deletes only session tokens when no expectedToken is given', async () => {
      const cache = createSessionCache({ connectorId, connectorTokenClient, logger });
      await cache.delete();

      expect(connectorTokenClient.deleteConnectorTokens).toHaveBeenCalledWith({
        connectorId,
        tokenType: SESSION_TOKEN_TYPE,
      });
    });

    it('deletes when expectedToken matches the currently stored token', async () => {
      connectorTokenClient.get.mockResolvedValueOnce({
        hasErrors: false,
        connectorToken: makeToken({ token: 'sid-stale' }),
      });

      const cache = createSessionCache({ connectorId, connectorTokenClient, logger });
      await cache.delete('sid-stale');

      expect(connectorTokenClient.deleteConnectorTokens).toHaveBeenCalledWith({
        connectorId,
        tokenType: SESSION_TOKEN_TYPE,
      });
    });

    it('skips deletion when expectedToken does not match the currently stored token', async () => {
      connectorTokenClient.get.mockResolvedValueOnce({
        hasErrors: false,
        connectorToken: makeToken({ token: 'sid-fresh' }),
      });

      const cache = createSessionCache({ connectorId, connectorTokenClient, logger });
      await cache.delete('sid-stale');

      expect(connectorTokenClient.deleteConnectorTokens).not.toHaveBeenCalled();
    });

    it('logs a warning instead of throwing when deletion fails', async () => {
      connectorTokenClient.deleteConnectorTokens.mockRejectedValueOnce(new Error('delete boom'));

      const cache = createSessionCache({ connectorId, connectorTokenClient, logger });
      await expect(cache.delete()).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('delete boom'));
    });
  });

  it('uses a custom tokenType across get, set, and delete', async () => {
    connectorTokenClient.get.mockResolvedValue({
      hasErrors: false,
      connectorToken: null,
    });

    const cache = createSessionCache({
      connectorId,
      connectorTokenClient,
      logger,
      tokenType: AUTH_SESSION_TOKEN_TYPE,
    });

    await cache.get();
    await cache.set('auth-tok', { expiresInSec: 300 });
    await cache.delete();

    expect(connectorTokenClient.get).toHaveBeenCalledWith({
      connectorId,
      tokenType: AUTH_SESSION_TOKEN_TYPE,
    });
    expect(connectorTokenClient.create).toHaveBeenCalledWith({
      connectorId,
      token: 'auth-tok',
      expiresAtMillis: expect.any(String),
      tokenType: AUTH_SESSION_TOKEN_TYPE,
    });
    expect(connectorTokenClient.deleteConnectorTokens).toHaveBeenCalledWith({
      connectorId,
      tokenType: AUTH_SESSION_TOKEN_TYPE,
    });
  });
});
