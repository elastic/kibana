/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { resolve } from 'path';

import { CA_CERT_PATH } from '@kbn/dev-utils';
import { REPO_ROOT } from '@kbn/repo-info';
import type { ScoutServerConfig } from '../../../../../types';
import { JWKS_PATH } from '../../../constants';
import { defaultConfig } from '../../default/stateful/base.config';
import {
  addOrReplaceArg,
  preCreateSamlProvider,
  TEST_ENDPOINTS_PLUGIN_PATH,
} from '../../session_management/shared';

/**
 * Servers for the OpenID Connect URL capture UI specs. Every OP endpoint of the `oidc1` realm is a route
 * of the `oidc_provider` plugin on Kibana; the issuer is only an identifier in the signed ID token.
 *
 * Transports: the FTR covered HTTP/1.1 and HTTP/2, and so does Scout. This set adds `http2: true` and
 * `oidc_url_capture_http` does not. Over HTTP/2, Elasticsearch calls the OP endpoints on Kibana over
 * TLS and the browser redirects change scheme, so neither run stands in for the other.
 */

const OIDC_PROVIDER_PLUGIN_PATH = resolve(
  REPO_ROOT,
  'x-pack/platform/test_plugins/security_api_integration/plugins/oidc_provider'
);

const OIDC_CLIENT_ID = '0oa8sqpov3TxMWJOt356';

const oidc1RealmEsArgs = (config: ScoutServerConfig, order: number): string[] => {
  const { hostname, port } = config.servers.kibana;
  // `http2: true` rewrites these Kibana URLs to https before the servers start.
  const kibanaUrl = `http://${hostname}:${port}`;
  const realm = 'xpack.security.authc.realms.oidc.oidc1';

  return [
    `${realm}.order=${order}`,
    `${realm}.rp.client_id=${OIDC_CLIENT_ID}`,
    `${realm}.rp.client_secret=${OIDC_CLIENT_ID}`,
    `${realm}.rp.response_type=code`,
    `${realm}.rp.redirect_uri=${kibanaUrl}/api/security/oidc/callback`,
    `${realm}.rp.post_logout_redirect_uri=${kibanaUrl}/security/logged_out`,
    `${realm}.op.authorization_endpoint=${kibanaUrl}/oidc_provider/authorize`,
    `${realm}.op.endsession_endpoint=${kibanaUrl}/oidc_provider/endsession`,
    `${realm}.op.token_endpoint=${kibanaUrl}/api/oidc_provider/token_endpoint`,
    `${realm}.op.userinfo_endpoint=${kibanaUrl}/api/oidc_provider/userinfo_endpoint`,
    `${realm}.op.issuer=https://test-op.elastic.co`,
    `${realm}.op.jwkset_path=${JWKS_PATH}`,
    `${realm}.claims.principal=sub`,
    // `http2: true` adds a trusted CA for SAML realms only; unused over plain HTTP.
    `${realm}.ssl.certificate_authorities=${CA_CERT_PATH}`,
  ];
};

const kbnServerArgs = [...defaultConfig.kbnTestServer.serverArgs];

// With the login selector disabled, the lowest order provider handles unauthenticated browser requests.
// Scout needs `cloud-saml-kibana` for its startup login.
addOrReplaceArg(
  kbnServerArgs,
  'xpack.security.authc.providers',
  JSON.stringify({
    oidc: { oidc1: { order: 0, realm: 'oidc1' } },
    basic: { basic1: { order: 1 } },
    saml: { ...preCreateSamlProvider(2) },
  })
);
// Elasticsearch calls the internal token and userinfo routes without the internal origin header.
addOrReplaceArg(kbnServerArgs, 'server.restrictInternalApis', 'false');
kbnServerArgs.push(`--plugin-path=${OIDC_PROVIDER_PLUGIN_PATH}`);
kbnServerArgs.push(`--plugin-path=${TEST_ENDPOINTS_PLUGIN_PATH}`);

export const oidcUrlCaptureConfig: ScoutServerConfig = {
  ...defaultConfig,
  esTestCluster: {
    ...defaultConfig.esTestCluster,
    serverArgs: [
      ...defaultConfig.esTestCluster.serverArgs,
      // The default mock IdP realm has order 0.
      ...oidc1RealmEsArgs(defaultConfig, 1),
    ],
  },
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: kbnServerArgs,
  },
};
