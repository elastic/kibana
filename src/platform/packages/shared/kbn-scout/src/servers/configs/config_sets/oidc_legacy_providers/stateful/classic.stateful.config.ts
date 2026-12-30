/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { MOCK_IDP_REALM_NAME } from '@kbn/mock-idp-utils';

import type { ScoutServerConfig } from '../../../../../types';
import { defaultConfig } from '../../default/stateful/base.config';
import { securityAuditServerArgs } from '../../security_audit/shared';
import { TEST_ENDPOINTS_PLUGIN_PATH } from '../../session_management/shared';
import { OIDC_PROVIDER_PLUGIN_PATH, oidcRealmEsArgs } from '../../oidc/shared';

// The legacy provider format: `xpack.security.authc.providers` is an array of provider types, Kibana names
// each provider after its type (`oidc`, `basic` and `saml`), and one realm per type sits in
// `authc.<type>.realm`. The default config sets `authc.providers` in the current object format, so it has
// to go. The SAML provider is the one that Scout signs in with after startup.
const kbnServerArgs = defaultConfig.kbnTestServer.serverArgs.filter(
  (arg) => !arg.startsWith('--xpack.security.authc.providers=')
);
kbnServerArgs.push(
  `--xpack.security.authc.providers=${JSON.stringify(['oidc', 'basic', 'saml'])}`,
  '--xpack.security.authc.oidc.realm="oidc1"',
  `--xpack.security.authc.saml.realm="${MOCK_IDP_REALM_NAME}"`,
  // Elasticsearch calls the token and userinfo endpoints of the mock OpenID Connect provider on Kibana.
  // Those routes are internal APIs, and Elasticsearch cannot send the internal-origin header that
  // Scout's default restriction requires, so the restriction has to be off for this set.
  '--server.restrictInternalApis=false',
  `--plugin-path=${OIDC_PROVIDER_PLUGIN_PATH}`,
  `--plugin-path=${TEST_ENDPOINTS_PLUGIN_PATH}`,
  ...securityAuditServerArgs
);

export const servers: ScoutServerConfig = {
  ...defaultConfig,
  esTestCluster: {
    ...defaultConfig.esTestCluster,
    serverArgs: [
      ...defaultConfig.esTestCluster.serverArgs,
      // A short token lifetime lets the specs expire an access token within seconds.
      'xpack.security.authc.token.timeout=15s',
      // Realm orders follow the mock IdP realm, which uses 0.
      ...oidcRealmEsArgs(defaultConfig, {
        name: 'oidc1',
        order: 1,
        issuer: 'https://test-op.elastic.co',
        tokenEndpointPath: '/api/oidc_provider/token_endpoint',
      }),
    ],
  },
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: kbnServerArgs,
  },
};
