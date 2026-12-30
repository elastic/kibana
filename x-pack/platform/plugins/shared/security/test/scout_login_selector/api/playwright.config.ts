/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPlaywrightConfig } from '@kbn/scout';

// Every spec signs in through the same providers on one server. The multi-tab spec counts the session
// documents, and the mock OpenID Connect provider keeps one nonce for the whole server, so they run one
// at a time on a single worker. `workers: 1` is set here on purpose, so a change to the default cannot
// run them in parallel.
export default createPlaywrightConfig({
  testDir: './tests',
  workers: 1,
});
