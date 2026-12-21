/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPlaywrightConfig } from '@kbn/scout';

// The specs share one global native user, `anonymous_user`, so they run one at a time on a single worker.
// `workers: 1` is set here on purpose, so a change to the default cannot run them in parallel.
export default createPlaywrightConfig({
  testDir: './tests',
  workers: 1,
});
