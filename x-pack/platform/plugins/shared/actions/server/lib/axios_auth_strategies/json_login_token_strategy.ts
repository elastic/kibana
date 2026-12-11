/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GetTokenOpts } from '@kbn/connector-specs';
import { getJsonLoginToken } from '../get_json_login_token';
import { BasicLoginHeaderTokenStrategy } from './basic_login_header_token_strategy';
import type { AuthStrategyDeps } from './types';

/**
 * `json_login_token`: one stored token per connector, shared by all its executions (F5 BIG-IP).
 * Only the sign-in differs from `basic_login_header_token`: a 401 drops the stored token if it is
 * the one that was rejected, and other answers keep it.
 */
export class JsonLoginTokenStrategy extends BasicLoginHeaderTokenStrategy {
  async getToken(opts: GetTokenOpts, deps: AuthStrategyDeps): Promise<string | null> {
    if (opts.authType !== 'json_login_token') {
      throw new Error('JsonLoginTokenStrategy received non-json_login_token opts');
    }
    const { connectorId, connectorTokenClient, logger, configurationUtilities } = deps;
    return getJsonLoginToken({
      opts,
      connectorId,
      connectorTokenClient,
      logger,
      configurationUtilities,
    });
  }
}
