/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

module.exports = {
  preset: '@kbn/jest',
  rootDir: '../../../../..',
  // Server tests have their own config in server/jest.config.js.
  roots: [
    '<rootDir>/x-pack/platform/plugins/shared/actions/common',
    '<rootDir>/x-pack/platform/plugins/shared/actions/public',
  ],
  coverageDirectory: '<rootDir>/target/kibana-coverage/jest/x-pack/platform/plugins/shared/actions',
  coverageReporters: ['text', 'html'],
  collectCoverageFrom: [
    '<rootDir>/x-pack/platform/plugins/shared/actions/{common,public}/**/*.{js,ts,tsx}',
  ],
};
