/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createRequire } from 'node:module';

interface CompatibilityLoaderContext {
  resourcePath: string;
  context: string;
  getOptions: () => { automockPackages: boolean };
  getResolve: () => (context: string, request: string) => Promise<string>;
  addBuildDependency: (path: string) => void;
  addDependency: (path: string) => void;
  addContextDependency: (path: string) => void;
  addMissingDependency: (path: string) => void;
  async: () => (error: Error | null, output?: string) => void;
}

const loadRuntime = createRequire(__filename);
const loader: (this: CompatibilityLoaderContext, source: string) => void = loadRuntime(
  '@kbn/dev/rstest_bench/compat_loader'
);

const rewrite = (source: string): Promise<string> =>
  new Promise((resolve, reject) => {
    loader.call(
      {
        resourcePath: '/repo/example.ts',
        context: '/repo',
        getOptions: () => ({ automockPackages: false }),
        getResolve: () => async () => '/missing/module.js',
        addBuildDependency: () => {},
        addDependency: () => {},
        addContextDependency: () => {},
        addMissingDependency: () => {},
        async: () => (error: Error | null, output?: string) => {
          if (error) reject(error);
          else if (output === undefined) reject(new Error('Missing transformed source'));
          else resolve(output);
        },
      },
      source
    );
  });

const mockModuleRegistration = `\nif (__webpack_require__.rstest_register_setup_id && __webpack_module__.id != null) {\n  __webpack_require__.rstest_register_setup_id(__webpack_module__.id);\n}\n`;

describe('Rstest Jest compatibility source', () => {
  it('preserves fixture strings, template text, comments and regular expressions', async () => {
    const source = [
      '// jest.mock("comment"); module.exports = true;',
      '/* jest.setTimeout(10); import value from "comment"; */',
      'const text = "jest.mock(\'fixture\'); jest.isolateModules(() => {});";',
      'const template = `import value from "fixture";\nmodule.exports = jest.createMockFromModule("fixture");`;',
      'const pattern = /jest\\.mock\\(/;',
    ].join('\n');
    expect(await rewrite(source)).toBe(source);
    expect(await rewrite('jest /* keep jest.setTimeout(10) */ .fn();')).toBe(
      mockModuleRegistration + 'rstest /* keep jest.setTimeout(10) */ .fn();'
    );
  });

  it('rewrites executable template expressions without changing template text', async () => {
    const source = 'const text = `jest.mock("fixture") ${jest.requireActual("live")}`;';
    expect(await rewrite(source)).toBe(
      'const text = `jest.mock("fixture") ${rstest.requireActual("live")}`;'
    );
  });

  it('preserves shadowed parameters, local declarations and imported Jest names', async () => {
    const scoped = [
      'jest.mock("global");',
      'function scoped(jest) { const value = 1; jest.mock("local", () => value); jest.setTimeout(10); }',
    ].join('\n');
    expect(await rewrite(scoped)).toBe(
      scoped.replace('jest.mock("global")', 'rstest.mock("global")')
    );
    for (const source of [
      'function binding(require) { const jest = require("local"); jest.mock("local"); }',
      'import jest from "local"; jest.mock("local");',
      'import { value } from "local"; function assign(module) { module.exports = value; }',
    ])
      expect(await rewrite(source)).toBe(source);
  });

  it('preserves Unicode positions and rewrites static template requests safely', async () => {
    const source = 'const label = "𝌆漢字"; jest.mock(`module\'s-name`);';
    expect(await rewrite(source)).toBe('const label = "𝌆漢字"; rstest.mock("module\'s-name");');
  });

  it('uses native virtual factories without changing fixture options or shadowed mocks', async () => {
    const source = [
      'jest.mock("missing", () => ({ value: true }), { virtual: true });',
      'function setup(request) { jest.doMock(request, () => ({}), { virtual: true }); }',
      'const fixture = `jest.mock("fixture", () => ({}), { virtual: true });`;',
      'function local(jest) { jest.mock("local", () => ({}), { virtual: true }); }',
    ].join('\n');
    expect(await rewrite(source)).toBe(
      source
        .replace(
          'jest.mock("missing", () => ({ value: true }), { virtual: true })',
          'rstest.mock("missing", () => ({ value: true }))'
        )
        .replace(
          'jest.doMock(request, () => ({}), { virtual: true })',
          'rstest.doMock(request, () => ({}))'
        )
    );
    await expect(rewrite('jest.mock("unsupported", () => ({}), { other: true });')).rejects.toThrow(
      'only { virtual: true } mock options'
    );
  });

  it('routes sync and async isolation through the existing compiler runtime', async () => {
    const source = [
      'jest.isolateModules(() => {});',
      'await jest.isolateModulesAsync(async () => {});',
      'const isolate = jest.isolateModulesAsync;',
      'function local(jest) { return jest.isolateModulesAsync(async () => {}); }',
    ].join('\n');
    expect(await rewrite(source)).toBe(
      source
        .replace('jest.isolateModules(', '__webpack_require__.rstest_isolate_modules(')
        .replaceAll('jest.isolateModulesAsync', '__webpack_require__.rstest_isolate_modules_async')
        .replace(
          'return __webpack_require__.rstest_isolate_modules_async',
          'return jest.isolateModulesAsync'
        )
    );
  });

  it('routes variable imports through native mock lookup without duplicating expressions', async () => {
    const source = [
      'const fixture = "import(request)";',
      'const imported = import /* keep import(request) */ (getRequest());',
      'const staticImport = import("actual");',
      'const templateImport = import(`actual`);',
      'const attributes = import(request, { with: { type: "json" } });',
    ].join('\n');
    const output = await rewrite(source);
    expect(output).toContain('const fixture = "import(request)";');
    expect(output).toContain('const staticImport = import("actual");');
    expect(output).toContain('const templateImport = import(`actual`);');
    expect(output).toContain('const attributes = import(request, { with: { type: "json" } });');
    expect(output).toContain(
      '((request) => __webpack_require__.rstest_import_mock(() => import(request), request, "/repo/example.ts")) /* keep import(request) */ (getRequest())'
    );
    expect(output.match(/getRequest\(\)/g)).toHaveLength(1);
    await expect(rewrite('const __webpack_require__ = {}; import(request);')).rejects.toThrow(
      'locally bound __webpack_require__'
    );
  });

  it('converts actual mixed-module imports while preserving source-code fixtures', async () => {
    const source = [
      'import type { Value } from "types";',
      'import /* keep jest.mock("comment") */ { value as renamed } from "actual";',
      'const fixture = `import x from "fixture";\nmodule.exports = jest.mock("fixture");`;',
      'module.exports = renamed;',
    ].join('\n');
    const result = await rewrite(source);
    expect(result).toContain('const { "value": renamed } = require("actual");');
    expect(result).toContain('/* keep jest.mock("comment") */');
    expect(result).toContain('`import x from "fixture";\nmodule.exports = jest.mock("fixture");`');
    expect(result).not.toContain('import type');
  });

  it('routes only unshadowed literal CommonJS requires through the native mock registry', async () => {
    const source = [
      'const fixture = "require(\\"fixture\\")";',
      'const actual = require /* keep require("comment") */ ("actual");',
      'const dynamic = require(request);',
      'function scoped(require) { return require("local"); }',
    ].join('\n');
    const output = await rewrite(source);
    expect(output).toContain('const dynamic = require(request);');
    expect(output).toContain('function scoped(require) { return require("local"); }');
    expect(output).toContain(
      'rstest_dynamic_require(() => require /* keep require("comment") */ ("actual")'
    );
    expect(output).toContain(', "actual", "/repo/example.ts")');
  });

  it('registers potential mock state through the native cache owner once per module', async () => {
    for (const source of [
      'export const create = () => jest.fn();',
      'import { rs as mocks } from "@rstest/core"; mocks.fn();',
      'import { jest as mocks } from "@jest/globals"; mocks.fn();',
      'const callback = (() => jest.fn())();',
      'class Helpers { static callback = jest.fn(); }',
    ]) {
      const output = await rewrite(source);
      expect(output.startsWith(mockModuleRegistration)).toBe(true);
      expect(output.split(mockModuleRegistration)).toHaveLength(2);
    }
  });

  it('preserves directives and leaves unrelated bindings and read-only APIs cached', async () => {
    const directive = '"use strict";';
    expect(await rewrite(directive + '\nconst create = () => jest.fn();')).toBe(
      directive + mockModuleRegistration + '\nconst create = () => rstest.fn();'
    );
    for (const source of [
      'function factory(jest) { return jest.fn(); }',
      'import { rs as mocks } from "local"; mocks.fn();',
      'import { rs as mocks } from "@rstest/core"; function local(mocks) { return mocks.fn(); }',
      'holder.jest.fn();',
      'rs.mocked(value); rs.isMockFunction(value);',
      'const token = {}; export const read = () => token;',
    ]) {
      expect(await rewrite(source)).toBe(source);
    }
    await expect(rewrite('const __webpack_module__ = {}; jest.fn();')).rejects.toThrow(
      'locally bound __webpack_module__'
    );
  });

  it('chooses an available native API name without capturing lexical or type-only names', async () => {
    expect(await rewrite('const rstest = {}; jest.fn();')).toBe(
      mockModuleRegistration + 'const rstest = {}; rs.fn();'
    );
    expect(await rewrite('const rs = {}; jest.fn();')).toBe(
      mockModuleRegistration + 'const rs = {}; rstest.fn();'
    );
    expect(await rewrite('type rstest = string; jest.fn();')).toBe(
      mockModuleRegistration + 'type rstest = string; rstest.fn();'
    );
    expect(await rewrite('const object = { rstest: true }; jest.fn();')).toBe(
      mockModuleRegistration + 'const object = { rstest: true }; rstest.fn();'
    );
    expect(await rewrite('import { rstest } from "@rstest/core"; jest.fn();')).toBe(
      mockModuleRegistration + 'import { rstest } from "@rstest/core"; rstest.fn();'
    );
    await expect(rewrite('const rs = {}, rstest = {}; jest.fn();')).rejects.toThrow(
      'unshadowed rs or rstest'
    );
    await expect(rewrite('const __webpack_require__ = {}; require("actual");')).rejects.toThrow(
      'locally bound __webpack_require__'
    );
  });
});
