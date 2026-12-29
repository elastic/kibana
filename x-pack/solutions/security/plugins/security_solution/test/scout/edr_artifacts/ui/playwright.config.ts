/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPlaywrightConfig } from '@kbn/scout-security';

/**
 * Sequential: the specs here reach a real empty artifact list, which no other
 * worker may write to while they run. The parallel config keeps every list
 * shared and never empties one.
 */
export default createPlaywrightConfig({
  testDir: './tests',
  workers: 1,
});
