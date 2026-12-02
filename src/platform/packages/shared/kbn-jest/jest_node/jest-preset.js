/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const { createJestPreset } = require('../src/create_jest_preset');
const { getLazyRequireMode } = require('../src/lazy_require_mode');

const lazyRequire = getLazyRequireMode();
const preset = createJestPreset({ lazyRequire });

const presetClone = { ...preset };

delete presetClone.testEnvironment; // simply redefining as `testEnvironment: 'node'` has some weird side-effects (https://github.com/elastic/kibana/pull/138877#issuecomment-1222366247)

/** @type {import("@jest/types").Config.InitialOptions} */
module.exports = {
  ...presetClone,
  snapshotSerializers: [],
  setupFiles: [],
  // The jsdom preset's setup files mock and polyfill browser and React modules. Node test files
  // get the Node-relevant ones only, so they don't load jest-dom, React Testing Library and the
  // web streams polyfill (Node's own web streams are used instead).
  setupFilesAfterEnv: [
    '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/disallow_code_generation.js',
    '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/stack_trace_limit.js',
    '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/mocks.moment_timezone.js',
    lazyRequire !== 'off'
      ? '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/lazy_require.js'
      : [],
    process.env.CI
      ? '<rootDir>/src/platform/packages/shared/kbn-jest/src/setup/disable_console_logs.js'
      : [],
  ].flat(),
  haste: {
    ...preset.haste,
    throwOnModuleCollision: true,
  },
};
