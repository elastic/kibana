/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutServerConfig } from '../../../../../types';
import { servers as engineServers } from '../../nightshift_detection/serverless/observability_complete.serverless.config';

// The detection engine set with Discovery turned off, the setting a deployment hands its spaces to
// the engine with. The key is read once at startup, so no runtime override can stand in for it.
// Temporary: it goes away with the legacy Significant Events cleanup.
export const servers: ScoutServerConfig = {
  ...engineServers,
  kbnTestServer: {
    ...engineServers.kbnTestServer,
    serverArgs: [
      ...engineServers.kbnTestServer.serverArgs,
      '--xpack.significantEvents.discovery.enabled=false',
    ],
  },
};
