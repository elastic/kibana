/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// @kbn/jest's APM agent mock with the real package's CommonJS shape (`module.exports = agent`), so
// default imports of a mocked `elastic-apm-node` go through interop.
module.exports =
  require('../../platform/packages/shared/kbn-jest/src/mocks/apm_agent_mock.ts').default;
