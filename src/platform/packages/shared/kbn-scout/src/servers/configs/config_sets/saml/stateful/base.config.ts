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
  withSaml1Realm,
} from '../../session_management/shared';

const kbnServerArgs = [...defaultConfig.kbnTestServer.serverArgs];

// The provider names are asserted by the SAML API specs: `saml` must be the first interactive
// provider (it is the `auth_provider_hint` of an unauthenticated handshake) and the basic
// provider must be called `basic`.
addOrReplaceArg(
  kbnServerArgs,
  'xpack.security.authc.providers',
  JSON.stringify({
    saml: {
      saml: { order: 0, realm: 'saml1', maxRedirectURLSize: '100b' },
      ...preCreateSamlProvider(2),
    },
    basic: { basic: { order: 1 } },
  })
);
// The plugin registers the `/authentication/*` routes that the post-authentication specs call.
kbnServerArgs.push(`--plugin-path=${TEST_ENDPOINTS_PLUGIN_PATH}`);
// The audit log specs read the events from the file that Kibana writes.
kbnServerArgs.push(...securityAuditServerArgs);

export const samlConfig: ScoutServerConfig = {
  ...defaultConfig,
  esTestCluster: withSaml1Realm(defaultConfig, {
    order: 1,
    // A short token lifetime lets the specs expire an access token within seconds.
    extraEsArgs: ['xpack.security.authc.token.timeout=15s'],
  }),
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: kbnServerArgs,
  },
};
