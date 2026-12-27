/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPlaywrightEvalsConfig } from '@kbn/evals';
import {
  HUNT_WATCH_TIMEOUT_MS,
  NOT_SEEDED_RECALL_SPEC,
  pinSingleRepetition,
} from './src/seeded_recall/playwright_settings';

pinSingleRepetition(process.env);

export default createPlaywrightEvalsConfig({
  testDir: `${__dirname}/evals`,
  testIgnore: NOT_SEEDED_RECALL_SPEC,
  repetitions: 1,
  workers: 1,
  timeout: HUNT_WATCH_TIMEOUT_MS,
});
