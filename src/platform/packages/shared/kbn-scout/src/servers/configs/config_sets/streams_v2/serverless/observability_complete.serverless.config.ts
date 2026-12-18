/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { servers as defaultConfig } from '../../default/serverless/observability_complete.serverless.config';
import type { ScoutServerConfig } from '../../../../../types';

/**
 * Streams V2 (the unit canvas) registers its saved object types and the `streamsV2`
 * Kibana feature at boot, so `xpack.streams.canvas.enabled` cannot be toggled at runtime.
 *
 * The distributor URL points at a replay mock that the tests start on this port. Without it,
 * saving a unit answers 503, because nothing is there to validate and publish the unit.
 *
 * Only API specs use this set, so Kibana skips the UI optimizer. A UI spec needs its own set.
 */
export const servers: ScoutServerConfig = {
  ...defaultConfig,
  kbnTestServer: {
    ...defaultConfig.kbnTestServer,
    sourceArgs: [...defaultConfig.kbnTestServer.sourceArgs, '--no-optimizer'],
    serverArgs: [
      ...defaultConfig.kbnTestServer.serverArgs,
      '--xpack.streams.canvas.enabled=true',
      '--xpack.streams.distributor.url=http://localhost:9100',
    ],
  },
};
