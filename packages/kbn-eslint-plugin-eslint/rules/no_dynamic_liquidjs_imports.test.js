/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const { RuleTester } = require('eslint');
const rule = require('../oxlint_plugin').rules.no_dynamic_liquidjs_imports;

const ERROR = { message: /Load liquidjs through @kbn\/liquid-engine/u };

const tsRuleTester = new RuleTester({
  parser: require.resolve('@typescript-eslint/parser'),
  parserOptions: {
    sourceType: 'module',
    ecmaVersion: 2020,
  },
});

tsRuleTester.run('@kbn/eslint/no_dynamic_liquidjs_imports', rule, {
  valid: [
    // static imports are checked by security_imports_restriction
    { code: "import { Liquid } from 'liquidjs';" },
    { code: "const { createSafeLiquidEngine } = await import('@kbn/liquid-engine');" },
    { code: "const engine = require('@kbn/liquid-engine');" },
    { code: "const other = require('liquidjs-extra');" },
    { code: "import type liquid = require('liquidjs');" },
    { code: "type Engine = import('liquidjs').Liquid;" },
    { code: "jest.mock('liquidjs');" },
    { code: "vi.mock('liquidjs');" },
    { code: 'const source = getSource();\nawait import(source);' },
  ],
  invalid: [
    { code: "const { Liquid } = await import('liquidjs');", errors: [ERROR] },
    { code: "await import('liquidjs/dist/liquid.browser.mjs');", errors: [ERROR] },
    { code: "const { Liquid } = require('liquidjs');", errors: [ERROR] },
    { code: "require('liquidjs/dist/liquid.browser.umd.js');", errors: [ERROR] },
    { code: "jest.requireActual('liquidjs');", errors: [ERROR] },
    { code: "await vi.importActual('liquidjs');", errors: [ERROR] },
    { code: "await vi.importMock('liquidjs');", errors: [ERROR] },
    { code: "import liquid = require('liquidjs');", errors: [ERROR] },
    {
      code: "import { Tag } from '@kbn/liquid-engine';\nconst [{ Liquid }] = await Promise.all([import('liquidjs')]);",
      errors: [{ ...ERROR, line: 2 }],
    },
  ],
});

const jsRuleTester = new RuleTester({
  parser: require.resolve('@babel/eslint-parser'),
  parserOptions: {
    sourceType: 'module',
    ecmaVersion: 2020,
    requireConfigFile: false,
  },
});

jsRuleTester.run('@kbn/eslint/no_dynamic_liquidjs_imports (JavaScript)', rule, {
  valid: [{ code: "const engine = require('@kbn/liquid-engine');" }],
  invalid: [
    { code: "const { Liquid } = require('liquidjs');", errors: [ERROR] },
    { code: "import('liquidjs');", errors: [ERROR] },
  ],
});
