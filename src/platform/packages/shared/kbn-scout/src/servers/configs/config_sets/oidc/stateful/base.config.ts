/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutServerConfig } from '../../../../../types';
import { defaultConfig } from '../../default/stateful/base.config';
import { securityAuditServerArgs } from '../../security_audit/shared';
import {
  addOrReplaceArg,
  preCreateSamlProvider,
  TEST_ENDPOINTS_PLUGIN_PATH,
} from '../../session_management/shared';
import { OIDC_PROVIDER_PLUGIN_PATH, oidcRealmEsArgs } from '../shared';

const kbnServerArgs = [...defaultConfig.kbnTestServer.serverArgs];

// The provider names are asserted by the OIDC API specs: `oidc1` must be the first interactive provider
// (it is the `auth_provider_hint` of an unauthenticated handshake) and the basic provider must be
// called `basic`. Each OIDC provider is named after its realm. `oidc2` and `oidc_implicit` serve the
// multiple-realm and implicit-flow specs.
addOrReplaceArg(
  kbnServerArgs,
  'xpack.security.authc.providers',
  JSON.stringify({
    oidc: {
      oidc1: { order: 0, realm: 'oidc1' },
      oidc2: { order: 1, realm: 'oidc2' },
      oidc_implicit: { order: 2, realm: 'oidc_implicit' },
    },
    basic: { basic: { order: 3 } },
    saml: { ...preCreateSamlProvider(4) },
  })
);
// Elasticsearch calls the token and userinfo endpoints of the mock OpenID Connect provider on Kibana.
// Those routes are internal APIs, and Elasticsearch cannot send the internal-origin header that Scout's
// default restriction requires, so the restriction has to be off for this set.
addOrReplaceArg(kbnServerArgs, 'server.restrictInternalApis', 'false');
// The mock OpenID Connect provider and the `/authentication/*` routes that the specs call.
kbnServerArgs.push(`--plugin-path=${OIDC_PROVIDER_PLUGIN_PATH}`);
kbnServerArgs.push(`--plugin-path=${TEST_ENDPOINTS_PLUGIN_PATH}`);
// The audit log specs read the events from the file that Kibana writes.
kbnServerArgs.push(...securityAuditServerArgs);

export const oidcConfig: ScoutServerConfig = {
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
      ...oidcRealmEsArgs(defaultConfig, {
        name: 'oidc2',
        order: 2,
        issuer: 'https://test-op-2.elastic.co',
        tokenEndpointPath: `/api/oidc_provider/token_endpoint/${encodeURIComponent(
          'https://test-op-2.elastic.co'
        )}`,
      }),
      // The implicit flow returns the tokens in the redirect, so this realm has no token endpoint.
      ...oidcRealmEsArgs(defaultConfig, {
        name: 'oidc_implicit',
        order: 3,
        issuer: 'https://test-op-implicit.elastic.co',
        responseType: 'id_token token',
      }),
    ],
  },
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: kbnServerArgs,
  },
};
