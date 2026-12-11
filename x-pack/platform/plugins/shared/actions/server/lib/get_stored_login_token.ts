/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { ConnectorToken, ConnectorTokenClientContract } from '../types';

interface GetStoredLoginTokenOpts {
  connectorId?: string;
  connectorTokenClient?: ConnectorTokenClientContract;
  logger: Logger;
  /** How long a new token is reused by the next executions of the connector. */
  lifetimeSec: number;
  /** Signs in and returns a new token. */
  signIn: () => Promise<string>;
}

/**
 * The session token of a connector whose auth type signs in with a username and password
 * (`basic_login_header_token`, `json_login_token`): the stored one while it is valid, otherwise a
 * new sign-in, which is stored for the next executions of the connector.
 */
export const getStoredLoginToken = async ({
  connectorId,
  connectorTokenClient,
  logger,
  lifetimeSec,
  signIn,
}: GetStoredLoginTokenOpts): Promise<string> => {
  let connectorToken: ConnectorToken | null = null;
  let hasErrors = false;

  if (connectorId && connectorTokenClient) {
    ({ connectorToken, hasErrors } = await connectorTokenClient.get({ connectorId }));
    if (
      connectorToken &&
      (!connectorToken.expiresAt || Date.parse(connectorToken.expiresAt) > Date.now())
    ) {
      return connectorToken.token;
    }
  }

  const tokenRequestDate = Date.now();
  const token = await signIn();

  if (connectorId && connectorTokenClient) {
    try {
      await connectorTokenClient.updateOrReplace({
        connectorId,
        token: connectorToken,
        newToken: token,
        tokenRequestDate,
        expiresInSec: lifetimeSec,
        deleteExisting: hasErrors,
      });
    } catch (err) {
      logger.warn(
        `Not able to update connector token for connectorId: ${connectorId} due to error: ${err.message}`
      );
    }
  }
  return token;
};
