/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { join } from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
import { createServerlessFeatureFlagTestConfig } from '../../default_configs/feature_flag.serverless.config.base';

// The mock distributor of the test listens on this port. See the streams fixtures README.
const DISTRIBUTOR_MOCK_URL = 'http://localhost:9100';

// A fake encryption key that the Scout config set of Streams also uses. It protects nothing.
const MOCK_ENCRYPTION_KEY_DIR = join(
  REPO_ROOT,
  'src/platform/packages/shared/kbn-scout/src/servers/configs/config_sets/streams_v2/serverless/assets/mock_encryption_key'
);

export default createServerlessFeatureFlagTestConfig({
  serverlessProject: 'oblt',
  testFiles: [require.resolve('./oblt.streams_unit.index.ts')],
  kbnServerArgs: [
    '--xpack.streams.canvas.enabled=true',
    `--xpack.streams.distributor.url=${DISTRIBUTOR_MOCK_URL}`,
    `--xpack.streams.encryptionKey.path=${MOCK_ENCRYPTION_KEY_DIR}`,
  ],
  junit: {
    reportName: 'Serverless Observability - Streams unit API Integration Tests',
  },
});
