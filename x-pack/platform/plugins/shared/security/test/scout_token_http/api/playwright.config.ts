/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPlaywrightConfig } from '@kbn/scout';

// These specs change cluster-wide state: they delete token documents, and they count entries in the
// shared audit log. They run one at a time, apart from the parallel specs.
export default createPlaywrightConfig({
  testDir: './tests',
});
