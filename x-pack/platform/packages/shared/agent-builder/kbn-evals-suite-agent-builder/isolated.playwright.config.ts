/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import Path from 'path';
import { createPlaywrightEvalsConfig } from '@kbn/evals';

// Specs that assert on Kibana-wide state (e.g. the whole installed rule set), so they must
// not share a Kibana with other specs' fixtures. One worker, own CI job (`agent-builder-isolated`).
export default createPlaywrightEvalsConfig({
  testDir: Path.resolve(__dirname, './evals/isolated'),
  repetitions: 1,
  timeout: 60 * 60_000,
  workers: 1,
});
