/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Helpers shared by the `oidc` config set and any set that needs an OIDC realm. Not a config set
// itself: there are no servers here.

import { resolve } from 'path';

import { CA_CERT_PATH } from '@kbn/dev-utils';
import { REPO_ROOT } from '@kbn/repo-info';
import type { ScoutServerConfig } from '../../../../types';
import { JWKS_PATH } from '../../constants';

/** The mock OpenID Connect provider: token and userinfo endpoints that Elasticsearch calls on Kibana. */
export const OIDC_PROVIDER_PLUGIN_PATH = resolve(
  REPO_ROOT,
  'x-pack/platform/test_plugins/security_api_integration/plugins/oidc_provider'
);

const OIDC_CLIENT_ID = '0oa8sqpov3TxMWJOt356';

export interface OidcRealmOptions {
  name: string;
  order: number;
  /**
   * Issuer of the mock provider this realm trusts. It is only an identifier, nothing contacts it.
   * Elasticsearch finds a realm by issuer for third-party initiated login, so two realms must not
   * share one.
   */
  issuer: string;
  responseType?: 'code' | 'id_token token';
  /** Path of the mock provider's token endpoint on Kibana. Omit for flows that never exchange a code. */
  tokenEndpointPath?: string;
}

export function oidcRealmEsArgs(config: ScoutServerConfig, options: OidcRealmOptions): string[] {
  const { hostname, port } = config.servers.kibana;
  const kibanaUrl = `http://${hostname}:${port}`;
  const realm = `xpack.security.authc.realms.oidc.${options.name}`;

  return [
    `${realm}.order=${options.order}`,
    `${realm}.rp.client_id=${OIDC_CLIENT_ID}`,
    `${realm}.rp.client_secret=${OIDC_CLIENT_ID}`,
    `${realm}.rp.response_type=${options.responseType ?? 'code'}`,
    `${realm}.rp.redirect_uri=${kibanaUrl}/api/security/oidc/callback`,
    `${realm}.op.authorization_endpoint=${options.issuer}/oauth2/v1/authorize`,
    `${realm}.op.endsession_endpoint=${options.issuer}/oauth2/v1/endsession`,
    ...(options.tokenEndpointPath
      ? [`${realm}.op.token_endpoint=${kibanaUrl}${options.tokenEndpointPath}`]
      : []),
    `${realm}.op.userinfo_endpoint=${kibanaUrl}/api/oidc_provider/userinfo_endpoint`,
    `${realm}.op.issuer=${options.issuer}`,
    `${realm}.op.jwkset_path=${JWKS_PATH}`,
    `${realm}.claims.principal=sub`,
    // Elasticsearch calls the token endpoint on Kibana. Scout's `http2` flag rewrites the Kibana URLs
    // above to https but only adds a trusted CA for SAML realms, so the OIDC realm needs its own.
    `${realm}.ssl.certificate_authorities=${CA_CERT_PATH}`,
  ];
}
