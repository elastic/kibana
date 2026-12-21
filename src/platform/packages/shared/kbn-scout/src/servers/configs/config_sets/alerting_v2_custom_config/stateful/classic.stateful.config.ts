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

/**
 * Escape-hatch config set for alerting_v2 Scout suites that need server-start args
 * the default config cannot provide (every other suite runs on the default config).
 * Each namespace under `test/scout_alerting_v2_custom_config` shares this server:
 *   - `engine` — `alert_actions_cleanup.spec.ts`
 *
 * The EBT telemetry suites only need the `analytics_ftr_helpers` plugin, so they run on the
 * shared `ebt_helpers` set (`test/scout_ebt_helpers`).
 *
 *   node scripts/scout.js start-server --arch stateful --domain classic --serverConfigSet alerting_v2_custom_config
 */

// The `.alert-actions` cleanup task is only scheduled when this is set at startup; it
// cannot be toggled at runtime.
const DISPATCHER_CLEANUP_ENABLED =
  '--xpack.alerting_v2.retention.alertActions.dispatcher.enabled=true';

export const servers: ScoutServerConfig = {
  ...defaultConfig,
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: [...defaultConfig.kbnTestServer.serverArgs, DISPATCHER_CLEANUP_ENABLED],
  },
};
