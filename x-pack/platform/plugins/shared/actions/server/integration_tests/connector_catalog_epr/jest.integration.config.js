/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const { dirname } = require('path');
const { pathToFileURL } = require('url');

module.exports = {
  preset: '@kbn/jest/jest_integration',
  rootDir: '../../../../../../../..',
  roots: [
    '<rootDir>/x-pack/platform/plugins/shared/actions/server/integration_tests/connector_catalog_epr',
  ],
  // Under jsdom, openpgp resolves its own location from document.baseURI (http://localhost/ by
  // default) and fails to load. Pointing the page at its folder lets the Node build load, and
  // keeps the jsdom environment, whose timers are torn down so the run exits (a Node environment
  // keeps Kibana's leftover timers alive, see elastic/kibana-operations#626).
  testEnvironmentOptions: {
    url: pathToFileURL(`${dirname(require.resolve('openpgp'))}/`).href,
  },
  // Jest runs these after the preset's setup files.
  setupFiles: [
    '<rootDir>/x-pack/platform/plugins/shared/actions/server/integration_tests/connector_catalog_epr/jest_setup.js',
  ],
};
