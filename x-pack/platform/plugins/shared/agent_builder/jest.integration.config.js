/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

module.exports = {
  // A Kibana root leaves handles open after its shutdown, which keeps Jest from exiting.
  forceExit: true,
  preset: '@kbn/jest/jest_integration_node',
  rootDir: '../../../../..',
  roots: ['<rootDir>/x-pack/platform/plugins/shared/agent_builder'],
};
