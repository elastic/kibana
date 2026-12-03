/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

module.exports = {
  preset: '@kbn/jest/jest_node',
  rootDir: '../../../../..',
  roots: ['<rootDir>/x-pack/platform/plugins/shared/isomer'],
  // Kibana's resolver ignores `exports`; `renderChart` needs `<Chart>` from the same Node build as `/headless`.
  moduleNameMapper: {
    '^@elastic/charts$': '<rootDir>/node_modules/@elastic/charts/dist/node/cjs/index.js',
  },
};
