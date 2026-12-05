/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * POC: runs metrics onboarding parts B and C (field facts, catalog bindings, previews) against any
 * Elasticsearch endpoint, read only. Usage: node .../scripts/poc_metrics_onboarding.js --help
 */

require('@kbn/setup-node-env');
require('./poc_metrics_onboarding/cli');
