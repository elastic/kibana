/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPlaywrightEvalsConfig } from '@kbn/evals';

// A config of its own, so the Hunt Watch Worker suite and its weekly CI step do not run the match
// validation eval. Each case already runs several times inside one task.
export default createPlaywrightEvalsConfig({
  testDir: `${__dirname}/evals`,
  repetitions: 1,
  workers: 1,
  timeout: 60 * 60_000,
});
