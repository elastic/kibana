/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

module.exports = {
  bail: true,
  forceExit: true,
  preset: '@kbn/jest/jest_integration_node',
  rootDir: '../../../../..',
  roots: ['<rootDir>/x-pack/platform/plugins/shared/encrypted_saved_objects'],
  testMatch: ['/**/integration_tests/**/*.test.{js,mjs,ts,tsx}'],
  // The OLS tests run in their own config.
  testPathIgnorePatterns: ['/node_modules/', '/integration_tests/ols/'],
};
