/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPlaywrightConfig } from '@kbn/scout';

// The specs change state that the whole Kibana server shares (the `test_endpoints` app mode, the
// attempt counter of the never-login IdP, users and role mappings), so they run one at a time.
export default createPlaywrightConfig({
  testDir: './tests',
});
