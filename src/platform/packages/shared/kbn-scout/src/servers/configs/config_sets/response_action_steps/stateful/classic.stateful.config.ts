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
 * Boots Kibana with the response action workflow steps registered. The Security Solution flag is read once at
 * plugin setup (`xpack.securitySolution.enableExperimental`), so it cannot be toggled at runtime with
 * `apiServices.core.settings()`.
 *
 *   node scripts/scout start-server --arch stateful --domain classic --serverConfigSet response_action_steps
 */
export const servers: ScoutServerConfig = {
  ...defaultConfig,
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: [
      ...defaultConfig.kbnTestServer.serverArgs,
      `--xpack.securitySolution.enableExperimental=${JSON.stringify(['responseActionsWorkflowStepsEnabled'])}`,
    ],
  },
};
