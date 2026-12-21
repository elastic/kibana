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
import { addOrReplaceArg, preCreateSamlProvider } from '../../session_management/shared';

const kbnServerArgs = [...defaultConfig.kbnTestServer.serverArgs];

// A short idle timeout lets the UI spec wait out a session within seconds.
addOrReplaceArg(kbnServerArgs, 'xpack.security.session.idleTimeout', '10s');
// The spec logs in through the Login Selector, so it must be shown. The anonymous provider is
// kept from the FTR setup: an expired session must still go to the Login Selector with the
// expiration reason, not to an anonymous session.
addOrReplaceArg(kbnServerArgs, 'xpack.security.authc.selector.enabled', 'true');
addOrReplaceArg(
  kbnServerArgs,
  'xpack.security.authc.providers',
  JSON.stringify({
    basic: { basic1: { order: 0 } },
    anonymous: {
      anonymous1: {
        order: 1,
        credentials: { username: 'anonymous_user', password: 'changeme' },
      },
    },
    saml: preCreateSamlProvider(2),
  })
);

/**
 * Scout server config for the expired session UI specs, on local stateful classic.
 *
 * Usage:
 *   node scripts/scout.js start-server --arch stateful --domain classic --serverConfigSet expired_session
 */
export const servers: ScoutServerConfig = {
  ...defaultConfig,
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: kbnServerArgs,
  },
};
