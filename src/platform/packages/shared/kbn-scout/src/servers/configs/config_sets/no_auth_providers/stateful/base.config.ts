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
import { addOrReplaceArg } from '../../session_management/shared';

const kbnServerArgs = [...defaultConfig.kbnTestServer.serverArgs];

// The only provider is disabled, so no authentication provider is enabled. Kibana still includes the
// `__http__` provider, which serves `Authorization: Basic` requests because `basic` is in `http.schemes`.
addOrReplaceArg(
  kbnServerArgs,
  'xpack.security.authc.providers',
  JSON.stringify({ basic: { basic1: { order: 0, enabled: false } } })
);
addOrReplaceArg(
  kbnServerArgs,
  'xpack.security.authc.http.schemes',
  JSON.stringify(['apikey', 'basic'])
);

export const noAuthProvidersConfig: ScoutServerConfig = {
  ...defaultConfig,
  // With no SAML provider, the SAML login that pre-creates the Security indexes cannot work.
  skipSecurityIndexPreCreation: true,
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: kbnServerArgs,
  },
};
