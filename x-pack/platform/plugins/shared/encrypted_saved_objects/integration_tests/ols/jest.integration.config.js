/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Runs apart from the plugin's other integration tests: those start every plugin, whose
// background retries can fail a later test file in the same process.
module.exports = {
  bail: true,
  forceExit: true,
  preset: '@kbn/jest/jest_integration_node',
  rootDir: '../../../../../../..',
  roots: ['<rootDir>/x-pack/platform/plugins/shared/encrypted_saved_objects/integration_tests/ols'],
  testMatch: ['/**/integration_tests/ols/*.test.{js,mjs,ts,tsx}'],
};
