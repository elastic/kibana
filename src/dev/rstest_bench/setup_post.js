/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Rstest benchmark (jsdom only): runs after @kbn/jest's setup files.
import { rs } from '@rstest/core';

// In Rstest's jsdom environment `window` isn't `globalThis`, so polyfills.jsdom.js (written to the
// global) miss code that reads `window.*`. A file may also switch to `@jest-environment node`.
if (typeof window !== 'undefined') {
  for (const key of [
    'matchMedia',
    'ResizeObserver',
    'IntersectionObserver',
    'Worker',
    'scrollTo',
  ]) {
    if (globalThis[key] !== undefined && window[key] === undefined) {
      window[key] = globalThis[key];
    }
  }
  // Config setup files may replace the global `jest` (apm's Storybook preview sets it to `jest-mock`);
  // under Jest, module code gets `jest` injected instead, so restore it for bundled code here.
  window.jest = rs;
}
globalThis.jest = rs;
