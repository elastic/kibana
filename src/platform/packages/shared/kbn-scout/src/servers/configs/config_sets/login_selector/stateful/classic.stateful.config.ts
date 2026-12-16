/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { resolve } from 'path';

import { REPO_ROOT } from '@kbn/repo-info';
import type { ScoutServerConfig } from '../../../../../types';
import { SAML_IDP_PLUGIN_PATH } from '../../../constants';
import { defaultConfig } from '../../default/stateful/base.config';
import {
  addOrReplaceArg,
  preCreateSamlProvider,
  TEST_ENDPOINTS_PLUGIN_PATH,
} from '../../session_management/shared';

// The `saml_provider` test plugin (already loaded by the default set) serves both IdPs: `saml1`
// completes the handshake at `/saml_provider/login`, and `saml_never` stops at
// `/saml_provider/never_login`, which only counts the attempts.
const SAML1_IDP_METADATA_PATH = resolve(SAML_IDP_PLUGIN_PATH, 'metadata.xml');
const SAML_NEVER_IDP_METADATA_PATH = resolve(
  REPO_ROOT,
  'x-pack/platform/test_plugins/security_api_integration/packages/helpers/saml/idp_metadata_never_login.xml'
);

const { hostname, port, protocol } = defaultConfig.servers.kibana;
const kbnOrigin = `${protocol}://${hostname}:${port}`;

const samlRealmEsArgs = (realm: string, order: number, metadataPath: string): string[] => [
  `xpack.security.authc.realms.saml.${realm}.order=${order}`,
  `xpack.security.authc.realms.saml.${realm}.idp.metadata.path=${metadataPath}`,
  `xpack.security.authc.realms.saml.${realm}.idp.entity_id=http://www.elastic.co/saml1`,
  `xpack.security.authc.realms.saml.${realm}.sp.entity_id=${kbnOrigin}`,
  `xpack.security.authc.realms.saml.${realm}.sp.logout=${kbnOrigin}/logout`,
  `xpack.security.authc.realms.saml.${realm}.sp.acs=${kbnOrigin}/api/security/saml/callback`,
  `xpack.security.authc.realms.saml.${realm}.attributes.principal=urn:oid:0.0.7`,
];

const kbnServerArgs = [...defaultConfig.kbnTestServer.serverArgs];

// The provider names, descriptions and origins are asserted by the login selector UI specs.
// `saml_hidden` and `saml_hidden_2` only allow origins that never match the test origin, so the
// selector must not render them.
addOrReplaceArg(
  kbnServerArgs,
  'xpack.security.authc.providers',
  JSON.stringify({
    basic: { basic1: { order: 0 } },
    saml: {
      saml1: {
        order: 1,
        realm: 'saml1',
        description: 'Log-in-with-SAML',
        icon: 'logoKibana',
        origin: kbnOrigin,
      },
      unknown_saml: {
        order: 2,
        realm: 'unknown_realm',
        description: 'Do-not-log-in-with-THIS-SAML',
        icon: 'logoAWS',
        origin: ['https://some-domain-that-doesnt-exist.com', kbnOrigin],
      },
      saml_never: {
        order: 4,
        realm: 'saml_never',
        description: 'Never-log-in-with-SAML',
        icon: 'logoKibana',
      },
      saml_hidden: {
        order: 5,
        realm: 'saml_never',
        description: 'This-SAML-should-be-hidden',
        origin: [
          'https://some-domain-that-doesnt-exist.com',
          'https://some-other-domain-that-doesnt-exist.com',
        ],
        icon: 'logoKibana',
      },
      saml_hidden_2: {
        order: 6,
        realm: 'saml_never',
        description: 'This-SAML-should-be-hidden',
        origin: 'https://some-domain-that-doesnt-exist.com',
        icon: 'logoKibana',
      },
      // Scout's startup step logs in through this provider. It is not part of the tested selector.
      'cloud-saml-kibana': {
        ...preCreateSamlProvider(7)['cloud-saml-kibana'],
        showInSelector: false,
      },
    },
    anonymous: {
      anonymous1: {
        order: 3,
        credentials: { username: 'anonymous_user', password: 'changeme' },
      },
    },
  })
);
addOrReplaceArg(kbnServerArgs, 'xpack.security.authc.selector.enabled', 'true');
addOrReplaceArg(kbnServerArgs, 'xpack.security.loginHelp', 'Some-login-help.');
// The plugin registers the `/authentication/app*` routes that the post-authentication specs call.
// They are internal routes, and the specs open them in the browser, which cannot send the
// internal origin header.
kbnServerArgs.push(`--plugin-path=${TEST_ENDPOINTS_PLUGIN_PATH}`);
addOrReplaceArg(kbnServerArgs, 'server.restrictInternalApis', 'false');

export const servers: ScoutServerConfig = {
  ...defaultConfig,
  esTestCluster: {
    ...defaultConfig.esTestCluster,
    serverArgs: [
      ...defaultConfig.esTestCluster.serverArgs,
      // The default set registers the mock IdP realm at order 0.
      ...samlRealmEsArgs('saml1', 1, SAML1_IDP_METADATA_PATH),
      ...samlRealmEsArgs('saml_never', 2, SAML_NEVER_IDP_METADATA_PATH),
    ],
  },
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: kbnServerArgs,
  },
};
