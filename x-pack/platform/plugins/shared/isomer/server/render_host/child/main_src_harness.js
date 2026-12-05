/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Starts the render process from source: a forked process doesn't inherit the host's transpiler. A built Kibana
// forks `main.js` instead.

// eslint-disable-next-line @kbn/imports/no_boundary_crossing
require('@kbn/setup-node-env');
// eslint-disable-next-line @kbn/imports/uniform_imports
require('./main.ts');
