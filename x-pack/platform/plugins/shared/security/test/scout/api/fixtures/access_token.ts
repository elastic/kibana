/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient, ScoutTestConfig } from '@kbn/scout';

/**
 * Mints an access token for the Scout `elastic` user through the Elasticsearch password grant.
 * The caller owns the token: invalidate it with `esClient.security.invalidateToken` when done.
 */
export async function createAccessToken(esClient: EsClient, config: ScoutTestConfig) {
  const { access_token: accessToken, authentication } = await esClient.security.getToken({
    grant_type: 'password',
    username: config.auth.username,
    password: config.auth.password,
  });

  return { accessToken, authentication };
}
