/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPlaywrightConfig } from '@kbn/scout-security';

/*
 * The `scout_ebt_helpers` directory name is load-bearing: Scout derives the server config set
 * from it, and `ebt_helpers` loads the test plugin these suites read telemetry events through.
 */
export default createPlaywrightConfig({
  testDir: './tests',
});
