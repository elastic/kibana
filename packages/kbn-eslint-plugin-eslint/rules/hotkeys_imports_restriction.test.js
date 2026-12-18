/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const { RuleTester } = require('eslint');
const rule = require('../oxlint_plugin').rules.hotkeys_imports_restriction;

const OPTIONS = [
  { name: '@tanstack/hotkeys', message: 'Use core.hotkeys.' },
  { name: '@tanstack/hotkeys/adapter', message: 'Use core.hotkeys.' },
];

const ruleTester = new RuleTester({
  parser: require.resolve('@typescript-eslint/parser'),
  parserOptions: {
    sourceType: 'module',
    ecmaVersion: 2020,
  },
});

// The rule is typescript-eslint's `no-restricted-imports`, under a name of its own so that no
// override of `no-restricted-imports` replaces it. These cases prove it behaves the same through
// Oxlint's ESLint-compatible API.
ruleTester.run('@kbn/eslint/hotkeys_imports_restriction', rule, {
  valid: [
    { code: "import { useDebounce } from 'react-use';", options: OPTIONS },
    { code: "import { HotkeyManager } from '@kbn/core-hotkeys-browser';", options: OPTIONS },
    {
      // a subpath is its own module, and has to be listed
      code: "import x from '@tanstack/hotkeys/other';",
      options: OPTIONS,
    },
    {
      // without options nothing is restricted
      code: "import { HotkeyManager } from '@tanstack/hotkeys';",
    },
    {
      // only static imports and re-exports are checked
      code: "const hotkeys = require('@tanstack/hotkeys');\nimport('@tanstack/hotkeys');",
      options: OPTIONS,
    },
  ],
  invalid: [
    {
      code: "import { HotkeyManager } from '@tanstack/hotkeys';",
      options: OPTIONS,
      errors: [{ message: /'@tanstack\/hotkeys' import is restricted.*Use core\.hotkeys\./u }],
    },
    {
      code: "import type { Hotkey } from '@tanstack/hotkeys';",
      options: OPTIONS,
      errors: [{ message: /'@tanstack\/hotkeys' import is restricted/u }],
    },
    {
      code: "import * as hotkeys from '@tanstack/hotkeys';",
      options: OPTIONS,
      errors: [{ message: /'@tanstack\/hotkeys' import is restricted/u }],
    },
    {
      code: "import '@tanstack/hotkeys';",
      options: OPTIONS,
      errors: [{ message: /'@tanstack\/hotkeys' import is restricted/u }],
    },
    {
      code: "import { createAdapter } from '@tanstack/hotkeys/adapter';",
      options: OPTIONS,
      errors: [{ message: /'@tanstack\/hotkeys\/adapter' import is restricted/u }],
    },
    {
      code: "export { HotkeyManager } from '@tanstack/hotkeys';",
      options: OPTIONS,
      errors: [{ message: /'@tanstack\/hotkeys' import is restricted/u }],
    },
    {
      code: "export * from '@tanstack/hotkeys';",
      options: OPTIONS,
      errors: [{ message: /'@tanstack\/hotkeys' import is restricted/u }],
    },
  ],
});
