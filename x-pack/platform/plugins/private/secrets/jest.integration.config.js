/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

module.exports = {
  // The tests boot a Kibana root, and Task Manager leaves timers running after the root shuts down.
  // In the node environment nothing clears them, so without this Jest never exits and the CI job
  // runs into its time limit.
  forceExit: true,
  preset: '@kbn/jest/jest_integration_node',
  rootDir: '../../../../..',
  roots: ['<rootDir>/x-pack/platform/plugins/private/secrets'],
};
