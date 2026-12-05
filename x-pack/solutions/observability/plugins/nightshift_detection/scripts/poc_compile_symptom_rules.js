/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * POC: compiles symptom_metrics rules from a definitions JSON file and runs each rule query once
 * against Elasticsearch with a lookback filter, reporting characters, rows and time.
 * Usage: node .../scripts/poc_compile_symptom_rules.js <definitions.json> <source esql> <es url> <auth env> <iso end> [out]
 */

require('@kbn/setup-node-env');
require('./poc_compile_symptom_rules_cli');
