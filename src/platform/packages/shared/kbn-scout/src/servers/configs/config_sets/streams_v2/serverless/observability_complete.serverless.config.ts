/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { join } from 'path';
import { servers as defaultConfig } from '../../default/serverless/observability_complete.serverless.config';
import type { ScoutServerConfig } from '../../../../../types';

/**
 * A fake credential encryption key, in the layout of the project-controller secret. It is committed
 * on purpose: the folder and the key text say it is a mock, and it protects nothing. Kibana fixes
 * the file names, which is why the folder sits under `assets`, where the file casing check skips. The
 * target id comes from `xpack.cloud.serverless.project_id`, which the serverless base config sets.
 */
const MOCK_ENCRYPTION_KEY_DIR = join(__dirname, 'assets', 'mock_encryption_key');

/**
 * Streams V2 (the unit canvas) registers its saved object types and the `streamsV2`
 * Kibana feature at boot, so `xpack.streams.canvas.enabled` cannot be toggled at runtime.
 *
 * The distributor URL points at a replay mock that the tests start on this port. Without it,
 * saving a unit answers 503, because nothing is there to validate and publish the unit.
 *
 * The encryption key path lets Kibana seal the credentials of a unit, so a recorded unit that
 * references credentials can be stored.
 *
 * The API specs of the streams plugin and the UI specs of streams_app share this set. The
 * `--no-optimizer` flag makes Kibana serve pre-built bundles instead of building them.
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
      `--xpack.streams.encryptionKey.path=${MOCK_ENCRYPTION_KEY_DIR}`,
    ],
  },
};
