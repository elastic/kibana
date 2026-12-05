/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OxlintOverride } from 'oxlint';

// Keyboard shortcuts go through `core.hotkeys` (`@kbn/core-hotkeys-browser`). What enforces that:
//
// - `@kbn/eslint/hotkeys_imports_restriction`, configured below. It is `no-restricted-imports`
//   under a name of its own: each override of that rule replaces the options of the earlier ones,
//   so the shared list in `restricted_imports.mts` could not hold these without being clobbered by,
//   or clobbering, its other overrides. To retire a library that shortcuts used to be built with,
//   such as `react-shortcuts`, add it to the list below.
// - `@kbn/eslint/prefer_core_hotkeys`, which reports key listeners on the page, such as
//   `window.addEventListener('keydown', ...)`, because an import restriction cannot see calls. It
//   is not switched on yet. To switch it on, enable it for `**/*.{js,mjs,ts,tsx}` in an override,
//   and turn it off for the core hotkeys packages.

const TANSTACK_HOTKEYS_MESSAGE =
  'Do not import @tanstack/hotkeys directly. Register shortcuts through core.hotkeys ' +
  '(@kbn/core-hotkeys-browser) so that they are scoped and discoverable in one place. Only the ' +
  '@kbn/core-hotkeys-browser* packages may import it.';

/**
 * The hotkeys library is an implementation detail of the core hotkeys service. Both entry points
 * are listed because the package exports `./adapter` next to its main one.
 */
const RESTRICTED_IMPORTS = [
  { name: '@tanstack/hotkeys', message: TANSTACK_HOTKEYS_MESSAGE },
  { name: '@tanstack/hotkeys/adapter', message: TANSTACK_HOTKEYS_MESSAGE },
];

export const hotkeysOverrides: OxlintOverride[] = [
  {
    files: ['**/*.{js,mjs,ts,tsx}'],
    rules: {
      '@kbn/eslint/hotkeys_imports_restriction': ['error', ...RESTRICTED_IMPORTS],
    },
  },
  {
    // The core hotkeys packages wrap the library, so they are the ones that import it.
    files: ['src/core/packages/hotkeys/browser*/**/*.{js,mjs,ts,tsx}'],
    rules: {
      '@kbn/eslint/hotkeys_imports_restriction': 'off',
    },
  },
];
