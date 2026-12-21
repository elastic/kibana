/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { resolve } from 'path';

import type { ScoutServerConfig } from '../../../../../types';
import { SAML_IDP_PLUGIN_PATH } from '../../../constants';
import { defaultConfig } from '../../default/stateful/base.config';
import {
  addOrReplaceArg,
  preCreateSamlProvider,
  TEST_ENDPOINTS_PLUGIN_PATH,
  withSaml1Realm,
} from '../../session_management/shared';

/**
 * Servers for the SAML URL capture UI specs. The browser logs in through the `saml_provider` plugin,
 * which the default config loads: its metadata sends the `saml1` realm to login and logout pages on
 * Kibana that answer without user input.
 *
 * Transports: the FTR covered HTTP/1.1 and HTTP/2, and so does Scout. This set adds `http2: true` and
 * `saml_url_capture_http` does not. The protocol changes the cookie attributes, the ACS URL and the
 * login redirects, so neither run stands in for the other.
 */

const kbnServerArgs = [...defaultConfig.kbnTestServer.serverArgs];

// With the login selector disabled, the lowest order provider handles unauthenticated browser requests.
// Scout needs `cloud-saml-kibana` for its startup login.
addOrReplaceArg(
  kbnServerArgs,
  'xpack.security.authc.providers',
  JSON.stringify({
    saml: {
      saml1: { order: 0, realm: 'saml1' },
      ...preCreateSamlProvider(2),
    },
    basic: { basic1: { order: 1 } },
  })
);
// Matches the FTR servers that these specs came from.
addOrReplaceArg(kbnServerArgs, 'server.restrictInternalApis', 'false');
kbnServerArgs.push(`--plugin-path=${TEST_ENDPOINTS_PLUGIN_PATH}`);

export const samlUrlCaptureConfig: ScoutServerConfig = {
  ...defaultConfig,
  // The default mock IdP realm has order 0.
  esTestCluster: withSaml1Realm(defaultConfig, {
    order: 1,
    idpMetadataPath: resolve(SAML_IDP_PLUGIN_PATH, 'metadata.xml'),
  }),
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: kbnServerArgs,
  },
};
