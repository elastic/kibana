/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPlaywrightConfig } from '@kbn/scout';

// Every spec here signs in with its own session and unique SAML session index, so spec files can
// run in parallel workers. The long waits for a 15 s access token to expire then overlap.
export default createPlaywrightConfig({
  testDir: './parallel_tests',
  workers: 3,
});
