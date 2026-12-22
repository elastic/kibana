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

const kbnServerArgs = [...defaultConfig.kbnTestServer.serverArgs];

// The anonymous provider signs in as the native user `anonymous_user` with a username and password,
// which the specs create and delete themselves. It must be the first provider so that an unauthenticated
// page request signs in anonymously, and the basic provider must be called `basic1`. The `anonymous_authc`
// config set covers the other mode, where Elasticsearch itself serves anonymous access.
addOrReplaceArg(
  kbnServerArgs,
  'xpack.security.authc.providers',
  JSON.stringify({
    anonymous: {
      anonymous1: {
        order: 0,
        credentials: { username: 'anonymous_user', password: 'changeme' },
      },
    },
    basic: { basic1: { order: 1 } },
    saml: { ...preCreateSamlProvider(2) },
  })
);
// The plugin registers the `/authentication/*` routes that the minimal authentication spec calls.
kbnServerArgs.push(`--plugin-path=${TEST_ENDPOINTS_PLUGIN_PATH}`);
// The audit log spec reads the events from the file that Kibana writes.
kbnServerArgs.push(...securityAuditServerArgs);

export const anonymousCredentialsConfig: ScoutServerConfig = {
  ...defaultConfig,
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: kbnServerArgs,
  },
};
