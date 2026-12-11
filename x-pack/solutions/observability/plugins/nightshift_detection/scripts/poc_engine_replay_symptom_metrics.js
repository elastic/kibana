/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * POC: time-pinned engine replay of the symptom_metrics prototype. Calls the real
 * EngineRunner.run({ now }) once per simulated minute, with in-memory state and signal stores, and
 * serves the compiled rules' rows from history. Usage: node .../scripts/poc_engine_replay_symptom_metrics.js --help
 */

require('@kbn/setup-node-env');
require('./poc_engine_replay_symptom_metrics_cli');
