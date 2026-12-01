/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Rstest benchmark: `jest-mock` backed by Rstest's mock API (CommonJS, no `@rstest/core` import, so it
// stays synchronous). apm's Storybook preview sets `window.jest = require('jest-mock')`; bundled code
// (e.g. jest-canvas-mock) then reads that global `jest`, which under Jest is injected per module instead.
const api = () => globalThis.rs;
module.exports = {
  fn: (...args) => api().fn(...args),
  spyOn: (...args) => api().spyOn(...args),
  mocked: (value) => value,
  isMockFunction: (value) => api().isMockFunction(value),
  clearAllMocks: () => api().clearAllMocks(),
  resetAllMocks: () => api().resetAllMocks(),
  restoreAllMocks: () => api().restoreAllMocks(),
};
