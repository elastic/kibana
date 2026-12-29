/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutServerConfig } from '../../../../../types';
import { servers as defaultConfig } from '../../default/stateful/classic.stateful.config';
import { serviceAccountsServerArgs } from '../../service_accounts/shared';

/**
 * Stateful only, for the stale binding cleanup spec. A zero grace period lets a cleanup run remove
 * a binding as soon as it exists, so the spec does not wait out the default day. Specs in the
 * `service_accounts` set leave bindings stale on purpose, and a run at startup would remove them,
 * so they cannot share a server with this setting. The day-long interval means that after its
 * first run at startup, the task only runs when the spec asks.
 */
export const servers: ScoutServerConfig = {
  ...defaultConfig,
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: [
      ...defaultConfig.kbnTestServer.serverArgs,
      ...serviceAccountsServerArgs,
      '--xpack.security.serviceAccounts.bindingCleanup.gracePeriod=0s',
      '--xpack.security.serviceAccounts.bindingCleanup.interval=24h',
    ],
  },
};
