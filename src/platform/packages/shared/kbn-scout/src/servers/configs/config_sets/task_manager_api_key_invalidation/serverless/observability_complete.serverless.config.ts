/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { servers as uiamConfig } from '../../uiam_local/serverless/observability_complete.serverless.config';
import type { ScoutServerConfig } from '../../../../../types';

// Task Manager invalidates the API keys of a removed task an hour later by default. Here it does so
// within seconds, so a test can follow a key from the removal to the invalidation.
export const servers: ScoutServerConfig = {
  ...uiamConfig,
  kbnTestServer: {
    ...uiamConfig.kbnTestServer,
    serverArgs: [
      ...uiamConfig.kbnTestServer.serverArgs,
      '--xpack.task_manager.invalidate_api_key_task.removalDelay=3s',
      '--xpack.task_manager.invalidate_api_key_task.interval=3s',
    ],
  },
};
