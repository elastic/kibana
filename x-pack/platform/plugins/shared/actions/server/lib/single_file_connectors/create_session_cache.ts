/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { SessionCache } from '@kbn/connector-specs';
import type { ConnectorTokenClientContract } from '../../types';

export const SESSION_TOKEN_TYPE = 'connector_session_cache';
const MAX_SESSION_TOKEN_LENGTH = 8192;

interface CreateSessionCacheOpts {
  connectorId: string;
  connectorTokenClient: ConnectorTokenClientContract;
  logger: Logger;
}

/** Creates a connector-scoped encrypted session cache backed by the `connector_token` saved object. */
export const createSessionCache = ({
  connectorId,
  connectorTokenClient,
  logger,
}: CreateSessionCacheOpts): SessionCache => ({
  get: async () => {
    const { connectorToken, hasErrors } = await connectorTokenClient.get({
      connectorId,
      tokenType: SESSION_TOKEN_TYPE,
    });
    if (hasErrors || !connectorToken) {
      return null;
    }
    if (!connectorToken.expiresAt || Date.parse(connectorToken.expiresAt) <= Date.now()) {
      return null;
    }
    return connectorToken.token;
  },

  set: async (token, { expiresInSec }) => {
    if (!token || token.length > MAX_SESSION_TOKEN_LENGTH) {
      throw new Error(
        `Session token must be a non-empty string of at most ${MAX_SESSION_TOKEN_LENGTH} characters.`
      );
    }
    if (!Number.isFinite(expiresInSec) || expiresInSec <= 0) {
      throw new Error('Session token expiresInSec must be a positive finite number.');
    }

    const expiresAtMillis = new Date(Date.now() + expiresInSec * 1000).toISOString();

    try {
      const { connectorToken, hasErrors } = await connectorTokenClient.get({
        connectorId,
        tokenType: SESSION_TOKEN_TYPE,
      });

      if (connectorToken?.id) {
        await connectorTokenClient.update({
          id: connectorToken.id,
          token,
          expiresAtMillis,
          tokenType: SESSION_TOKEN_TYPE,
        });
      } else {
        if (hasErrors) {
          await connectorTokenClient.deleteConnectorTokens({
            connectorId,
            tokenType: SESSION_TOKEN_TYPE,
          });
        }
        await connectorTokenClient.create({
          connectorId,
          token,
          expiresAtMillis,
          tokenType: SESSION_TOKEN_TYPE,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn(
        `Not able to update session token for connectorId: ${connectorId} due to error: ${message}`
      );
    }
  },

  delete: async (expectedToken) => {
    try {
      if (expectedToken !== undefined) {
        const { connectorToken } = await connectorTokenClient.get({
          connectorId,
          tokenType: SESSION_TOKEN_TYPE,
        });
        if (!connectorToken || connectorToken.token !== expectedToken) {
          return;
        }
      }
      await connectorTokenClient.deleteConnectorTokens({
        connectorId,
        tokenType: SESSION_TOKEN_TYPE,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn(
        `Not able to delete session token for connectorId: ${connectorId} due to error: ${message}`
      );
    }
  },
});
