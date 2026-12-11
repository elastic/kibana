/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

module.exports = {
  preset: '@kbn/jest/jest_node',
  rootDir: '../../../../..',
  roots: ['<rootDir>/x-pack/solutions/security/packages/kbn-evals-suite-attack-discovery-worker'],
  // src/config_load_path.test.ts reads Jest's module registry as a stand-in for what the Playwright
  // loader pulls in at config time. Lazy requires load an import only when its binding is first
  // used, so a `.yaml` the config reaches would never enter the registry; keep imports eager.
  transform: {
    '^.+\\.(js|mjs|tsx?)$': [
      '<rootDir>/src/platform/packages/shared/kbn-jest/src/transforms/swc/index.js',
      { lazyRequire: 'off' },
    ],
  },
};
