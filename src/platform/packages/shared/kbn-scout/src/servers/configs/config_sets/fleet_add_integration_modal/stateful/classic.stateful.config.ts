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
 * Config set for the Scout suite of Fleet's Add integration modal. It is the default config plus
 * the modal's feature flag and a test-only host plugin that renders the modal, so any suite under
 * a `test/scout_fleet_add_integration_modal` directory can use it.
 *
 *   node scripts/scout.js start-server --arch stateful --domain classic --serverConfigSet fleet_add_integration_modal
 */
export const servers: ScoutServerConfig = {
  ...defaultConfig,
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: [
      ...defaultConfig.kbnTestServer.serverArgs,
      '--feature_flags.overrides.fleet.enablePortableAddIntegrations=true',
      // A plugin can only be loaded at boot, so its suites are local-only: Cloud attaches to a
      // running deployment.
      `--plugin-path=${resolve(
        REPO_ROOT,
        'x-pack/platform/test_plugins/fleet_add_integration_modal_host'
      )}`,
    ],
  },
};
