/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Server tests run in Node, like Fleet's: openpgp, used to check the connector catalog
// signature, fails to load under jsdom.
module.exports = {
  preset: '@kbn/jest/jest_node',
  rootDir: '../../../../../..',
  roots: ['<rootDir>/x-pack/platform/plugins/shared/actions/server'],
  coverageDirectory:
    '<rootDir>/target/kibana-coverage/jest/x-pack/platform/plugins/shared/actions/server',
  coverageReporters: ['text', 'html'],
  collectCoverageFrom: ['<rootDir>/x-pack/platform/plugins/shared/actions/server/**/*.{js,ts,tsx}'],
};
