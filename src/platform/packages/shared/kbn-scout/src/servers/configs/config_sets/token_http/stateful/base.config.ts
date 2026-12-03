/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutServerConfig } from '../../../../../types';
import { JWKS_PATH } from '../../../constants';
import { defaultConfig } from '../../default/stateful/base.config';
import { securityAuditServerArgs } from '../../security_audit/shared';
import {
  addOrReplaceArg,
  preCreateSamlProvider,
  TEST_ENDPOINTS_PLUGIN_PATH,
} from '../../session_management/shared';

const kbnServerArgs = [...defaultConfig.kbnTestServer.serverArgs];

// There is deliberately no `basic` provider: with `basic` listed in `http.schemes`, the `__http__`
// provider serves `Authorization: Basic` requests, and the specs assert exactly that. Scout only
// needs the SAML provider for its startup login.
addOrReplaceArg(
  kbnServerArgs,
  'xpack.security.authc.providers',
  JSON.stringify({
    token: { token: { order: 0 } },
    saml: { ...preCreateSamlProvider(1) },
  })
);
addOrReplaceArg(
  kbnServerArgs,
  'xpack.security.authc.http.schemes',
  JSON.stringify(['apikey', 'bearer', 'basic'])
);
// The plugin registers the `/authentication/*` routes that the token specs call.
kbnServerArgs.push(`--plugin-path=${TEST_ENDPOINTS_PLUGIN_PATH}`);
// The audit log specs read the events from the file that Kibana writes.
kbnServerArgs.push(...securityAuditServerArgs);

export const tokenHttpConfig: ScoutServerConfig = {
  ...defaultConfig,
  esTestCluster: {
    ...defaultConfig.esTestCluster,
    serverArgs: [
      ...defaultConfig.esTestCluster.serverArgs,
      // A short token lifetime lets the specs expire an access token within seconds.
      'xpack.security.authc.token.timeout=15s',

      // JWT realm that requires a shared secret. Orders follow the mock IdP realm, which uses 0.
      'xpack.security.authc.realms.jwt.jwt_with_secret.allowed_audiences=elasticsearch',
      'xpack.security.authc.realms.jwt.jwt_with_secret.allowed_issuer=https://kibana.elastic.co/jwt/',
      'xpack.security.authc.realms.jwt.jwt_with_secret.allowed_signature_algorithms=[RS256]',
      'xpack.security.authc.realms.jwt.jwt_with_secret.allowed_subjects=elastic-agent',
      'xpack.security.authc.realms.jwt.jwt_with_secret.claims.principal=sub',
      'xpack.security.authc.realms.jwt.jwt_with_secret.client_authentication.type=shared_secret',
      'xpack.security.authc.realms.jwt.jwt_with_secret.client_authentication.shared_secret=my_super_secret',
      'xpack.security.authc.realms.jwt.jwt_with_secret.order=1',
      `xpack.security.authc.realms.jwt.jwt_with_secret.pkc_jwkset_path=${JWKS_PATH}`,
      'xpack.security.authc.realms.jwt.jwt_with_secret.token_type=access_token',

      // JWT realm that does not require a shared secret.
      'xpack.security.authc.realms.jwt.jwt_without_secret.allowed_audiences=elasticsearch',
      'xpack.security.authc.realms.jwt.jwt_without_secret.allowed_issuer=https://kibana.elastic.co/jwt/no-secret',
      'xpack.security.authc.realms.jwt.jwt_without_secret.allowed_signature_algorithms=[RS256]',
      'xpack.security.authc.realms.jwt.jwt_without_secret.allowed_subjects=elastic-agent-no-secret',
      'xpack.security.authc.realms.jwt.jwt_without_secret.claims.principal=sub',
      'xpack.security.authc.realms.jwt.jwt_without_secret.client_authentication.type=none',
      'xpack.security.authc.realms.jwt.jwt_without_secret.order=2',
      `xpack.security.authc.realms.jwt.jwt_without_secret.pkc_jwkset_path=${JWKS_PATH}`,
      'xpack.security.authc.realms.jwt.jwt_without_secret.token_type=access_token',
    ],
  },
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: kbnServerArgs,
  },
};
