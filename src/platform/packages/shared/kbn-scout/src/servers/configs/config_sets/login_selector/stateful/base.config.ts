/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';

import { CA_CERT_PATH } from '@kbn/dev-utils';
import { REPO_ROOT } from '@kbn/repo-info';
import type { ScoutServerConfig } from '../../../../../types';
import { defaultConfig } from '../../default/stateful/base.config';
import { OIDC_PROVIDER_PLUGIN_PATH, oidcRealmEsArgs } from '../../oidc/shared';
import {
  addOrReplaceArg,
  preCreateSamlProvider,
  TEST_ENDPOINTS_PLUGIN_PATH,
} from '../../session_management/shared';

// The fixtures are owned by the security API integration helpers. They are referenced by repo-relative
// path so that this shared `kbn-scout` package does not depend on that private, devOnly package.
const HELPERS_PATH = resolve(
  REPO_ROOT,
  'x-pack/platform/test_plugins/security_api_integration/packages/helpers'
);
const KERBEROS_KEYTAB_PATH = resolve(HELPERS_PATH, 'kerberos/krb5.keytab');
const KERBEROS_CONFIG_PATH = resolve(HELPERS_PATH, 'kerberos/krb5.conf');
const SAML1_IDP_METADATA_PATH = resolve(HELPERS_PATH, 'saml/idp_metadata.xml');
const SAML2_IDP_METADATA_PATH = resolve(HELPERS_PATH, 'saml/idp_metadata_2.xml');

function samlRealmEsArgs(
  config: ScoutServerConfig,
  options: { name: string; order: number; idpMetadataPath: string }
): string[] {
  const { hostname, port } = config.servers.kibana;
  const realm = `xpack.security.authc.realms.saml.${options.name}`;

  return [
    `${realm}.order=${options.order}`,
    `${realm}.idp.metadata.path=${options.idpMetadataPath}`,
    `${realm}.idp.entity_id=http://www.elastic.co/${options.name}`,
    // Scout's `http2` flag rewrites these Kibana URLs to https.
    `${realm}.sp.entity_id=http://${hostname}:${port}`,
    `${realm}.sp.logout=http://${hostname}:${port}/logout`,
    `${realm}.sp.acs=http://${hostname}:${port}/api/security/saml/callback`,
    `${realm}.attributes.principal=urn:oid:0.0.7`,
  ];
}

const kbnServerArgs = [...defaultConfig.kbnTestServer.serverArgs];

// The provider names and the realm names behind them are asserted by the login selector specs.
// Scout's own startup login keeps using `cloud-saml-kibana`, which sits after the others.
addOrReplaceArg(
  kbnServerArgs,
  'xpack.security.authc.providers',
  JSON.stringify({
    basic: { basic1: { order: 0 } },
    saml: {
      saml1: { order: 1, realm: 'saml1' },
      saml2: {
        order: 5,
        realm: 'saml2',
        maxRedirectURLSize: '100b',
        useRelayStateDeepLink: true,
      },
      ...preCreateSamlProvider(7),
    },
    pki: { pki1: { order: 2 } },
    oidc: { oidc1: { order: 3, realm: 'oidc1' } },
    kerberos: { kerberos1: { order: 4 } },
    anonymous: {
      anonymous1: {
        order: 6,
        credentials: { username: 'anonymous_user', password: 'changeme' },
      },
    },
  })
);
addOrReplaceArg(kbnServerArgs, 'xpack.security.authc.selector.enabled', 'true');
// Kibana talks to Elasticsearch over TLS, and asks the client for a certificate without requiring one.
addOrReplaceArg(
  kbnServerArgs,
  'elasticsearch.hosts',
  `https://${defaultConfig.servers.elasticsearch.hostname}:${defaultConfig.servers.elasticsearch.port}`
);
addOrReplaceArg(kbnServerArgs, 'elasticsearch.ssl.certificateAuthorities', CA_CERT_PATH);
addOrReplaceArg(kbnServerArgs, 'server.ssl.clientAuthentication', 'optional');
// Elasticsearch calls the token and userinfo endpoints of the mock OpenID Connect provider on Kibana.
// Those routes are internal APIs, and Elasticsearch cannot send the internal-origin header that Scout's
// default restriction requires, so the restriction has to be off for this set.
addOrReplaceArg(kbnServerArgs, 'server.restrictInternalApis', 'false');
// The mock OpenID Connect provider, and the routes that refresh the session index.
kbnServerArgs.push(`--plugin-path=${OIDC_PROVIDER_PLUGIN_PATH}`);
kbnServerArgs.push(`--plugin-path=${TEST_ENDPOINTS_PLUGIN_PATH}`);

export const loginSelectorConfig: ScoutServerConfig = {
  ...defaultConfig,
  servers: {
    ...defaultConfig.servers,
    elasticsearch: {
      ...defaultConfig.servers.elasticsearch,
      protocol: 'https',
      certificateAuthorities: [readFileSync(CA_CERT_PATH)],
    },
  },
  esTestCluster: {
    ...defaultConfig.esTestCluster,
    ssl: true,
    serverArgs: [
      ...defaultConfig.esTestCluster.serverArgs,
      // A client certificate is optional so that PKI works next to the other providers.
      'xpack.security.http.ssl.client_authentication=optional',
      'xpack.security.http.ssl.verification_mode=certificate',
      // Realm orders follow the mock IdP realm, which uses 0.
      'xpack.security.authc.realms.native.native1.order=1',
      'xpack.security.authc.realms.kerberos.kerb1.order=2',
      `xpack.security.authc.realms.kerberos.kerb1.keytab.path=${KERBEROS_KEYTAB_PATH}`,
      'xpack.security.authc.realms.pki.pki1.order=3',
      'xpack.security.authc.realms.pki.pki1.delegation.enabled=true',
      `xpack.security.authc.realms.pki.pki1.certificate_authorities=${CA_CERT_PATH}`,
      ...samlRealmEsArgs(defaultConfig, {
        name: 'saml1',
        order: 4,
        idpMetadataPath: SAML1_IDP_METADATA_PATH,
      }),
      ...oidcRealmEsArgs(defaultConfig, {
        name: 'oidc1',
        order: 5,
        issuer: 'https://test-op.elastic.co',
        tokenEndpointPath: '/api/oidc_provider/token_endpoint',
      }),
      ...samlRealmEsArgs(defaultConfig, {
        name: 'saml2',
        order: 6,
        idpMetadataPath: SAML2_IDP_METADATA_PATH,
      }),
    ],
    // The specs reuse one SPNEGO token, so the replay cache has to be off or Elasticsearch rejects it.
    esJavaOpts: `-Djava.security.krb5.conf=${KERBEROS_CONFIG_PATH} -Dsun.security.krb5.rcache=none`,
  },
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: kbnServerArgs,
  },
};
