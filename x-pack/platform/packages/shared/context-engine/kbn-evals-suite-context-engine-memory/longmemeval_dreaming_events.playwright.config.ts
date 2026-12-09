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
 * Spike: one LongMemEval-S history saved as session events and dreamed with a real model, to check
 * that `occurred_at` reaches the model. It uses one AI index, so one worker, one repetition and no retries.
 */
const baseConfig = createPlaywrightEvalsConfig({
  testDir: Path.resolve(__dirname, './evals_dreaming_events'),
  repetitions: 1,
  timeout: 60 * 60_000,
  workers: 1,
});

export default defineConfig({
  ...baseConfig,
  retries: 0,
});
