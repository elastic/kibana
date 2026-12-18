/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Path from 'path';
import { createPlaywrightEvalsConfig } from '@kbn/evals';
import { defineConfig } from '@playwright/test';

/**
 * 100 LongMemEval-S histories, each saved as session events, dreamed with a real model and
 * asked its question. The questions run at once inside one test, so one worker, one repetition and no retries.
 */
const baseConfig = createPlaywrightEvalsConfig({
  testDir: Path.resolve(__dirname, './evals_dreaming_events_100'),
  repetitions: 1,
  timeout: 280 * 60_000,
  workers: 1,
});

export default defineConfig({
  ...baseConfig,
  retries: 0,
});
