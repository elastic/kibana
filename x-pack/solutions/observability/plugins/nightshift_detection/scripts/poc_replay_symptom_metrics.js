/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * POC: generator-level replay of the symptom_metrics prototype over a past range. Runs each compiled
 * rule query on history in chunks, turns the rows into one rule run per minute and calls the real
 * generator window by window. Not the engine driver: planWindows and wrapReading are not exercised.
 * Usage: node .../scripts/poc_replay_symptom_metrics.js --help
 */

require('@kbn/setup-node-env');
require('./poc_replay_symptom_metrics_cli');
