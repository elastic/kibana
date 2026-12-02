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
import { servers as defaultConfig } from '../../default/stateful/classic.stateful.config';

/**
 * Config set for the Entity Store Scout suite that asserts on the telemetry the status report
 * task sends (`x-pack/platform/plugins/shared/entity_store/test/scout_entity_store_telemetry`).
 *
 *   node scripts/scout.js start-server --arch stateful --domain classic --serverConfigSet entity_store_telemetry
 */
export const servers: ScoutServerConfig = {
  ...defaultConfig,
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: [
      ...defaultConfig.kbnTestServer.serverArgs,
      // Buffers server EBT events behind `/internal/analytics_ftr_helpers/events`. A plugin can
      // only be loaded at boot, so the suite is local-only: Cloud attaches to a running deployment.
      `--plugin-path=${resolve(
        REPO_ROOT,
        'src/platform/test_plugins/analytics/analytics_ftr_helpers'
      )}`,
    ],
  },
};
