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
import { defaultConfig } from '../../default/stateful/base.config';

/**
 * Loads the test plugins the UI capabilities suites depend on: `foo_plugin` registers the `foo`
 * feature, and `features_provider` registers deprecated and replacement features so the suites run
 * with deprecated features present (see elastic/kibana#198656).
 */
export const servers: ScoutServerConfig = {
  ...defaultConfig,
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: [
      ...defaultConfig.kbnTestServer.serverArgs,
      `--plugin-path=${resolve(
        REPO_ROOT,
        'x-pack/platform/test_plugins/ui_capabilities/common/plugins/foo_plugin'
      )}`,
      `--plugin-path=${resolve(
        REPO_ROOT,
        'x-pack/platform/test_plugins/security_api_integration/plugins/features_provider'
      )}`,
    ],
  },
};
