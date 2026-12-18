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

// Settings from the default set that a released 8.19 Kibana does not know and refuses to start with.
const SETTINGS_NOT_ON_8_19 = [
  'xpack.fleet.productVersionsApiTimeoutMs',
  'xpack.spaces.initialSolutionSetup.',
  'xpack.synthetics.service.',
];

const isAcceptedBy819 = (arg: string): boolean =>
  // Test plugins are not part of a release build.
  !arg.startsWith('--plugin-path=') &&
  !SETTINGS_NOT_ON_8_19.some((setting) => arg.startsWith(`--${setting}`));

/**
 * Boots a released 8.19 stack as the start version of an upgrade test.
 */
export const servers: ScoutServerConfig = {
  ...defaultConfig,
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    serverArgs: defaultConfig.kbnTestServer.serverArgs.filter(isAcceptedBy819),
  },
};
