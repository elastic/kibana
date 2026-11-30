/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Rstest benchmark: compat loader that runs before swc, the mechanical part of a jest -> rs codemod.
const Fs = require('fs');
const Path = require('path');
// Source rewrites Kibana's Jest transform applies (const hoisting for mock factories, nested mocks, ...).
const kbnJestRewrites = require('./kbn_jest_rewrites');

const MOCK_INDEX = ['index.ts', 'index.tsx', 'index.js'];

// Jest finds `dir/__mocks__/index.ts` for `jest.mock('dir')`; Rstest auto-mocks instead, so point at `dir/index`.
const pointDirectoryMocksAtIndex = (source, resourcePath) =>
  source.replace(
    /\bjest\.(mock|requireMock|requireActual|unmock|doMock|dontMock)\((['"])(\.[^'"]+)\2/g,
    (call, api, quote, request) => {
      const target = Path.resolve(Path.dirname(resourcePath), request);
      const isDir = Fs.existsSync(target) && Fs.statSync(target).isDirectory();
      const hasIndexMock =
        isDir && MOCK_INDEX.some((file) => Fs.existsSync(Path.join(target, '__mocks__', file)));
      return hasIndexMock ? `jest.${api}(${quote}${request}/index${quote}` : call;
    }
  );

// Jest tolerates a file that uses `import` and assigns `module.exports`; a bundler rejects it (e.g.
// security_solution's server/__mocks__/*.mock.ts, stack_connectors' __mocks__/@kbn/code-editor).
// Make such files CommonJS by turning their imports into requires: a small source edit per file.
const interopDefault = '((m) => (m && m.__esModule ? m.default : m))';
const importsToRequires = (source) => {
  if (!/^module\.exports\s*=/m.test(source) || /^export\s/m.test(source)) return source;
  return source
    .replace(/^import\s+type\s[\s\S]*?from\s*['"][^'"]+['"];?/gm, '')
    .replace(/^import\s+\*\s+as\s+(\w+)\s+from\s*(['"][^'"]+['"]);?/gm, 'const $1 = require($2);')
    .replace(/^import\s+\{([\s\S]*?)\}\s*from\s*(['"][^'"]+['"]);?/gm, (_, names, from) => {
      const bindings = names
        .split(',')
        .map((name) => name.trim().replace(/^type\s+/, ''))
        .filter(Boolean)
        .map((name) => name.replace(/\s+as\s+/, ': '));
      return `const { ${bindings.join(', ')} } = require(${from});`;
    })
    .replace(
      /^import\s+(\w+)\s+from\s*(['"][^'"]+['"]);?/gm,
      `const $1 = ${interopDefault}(require($2));`
    )
    .replace(/^import\s*(['"][^'"]+['"]);?/gm, 'require($1);');
};

// Jest's manual mock for a module is `__mocks__/<same file name, same extension>` next to the resolved
// file; Rstest also takes one with another extension (e.g. `__mocks__/index.tsx` for `index.ts`, as in
// @kbn/expandable-flyout). For a factory-less mock of such a module, force Jest's automock instead.
const needsJestAutomock = (resolvedPath) => {
  const mocksDir = Path.join(Path.dirname(resolvedPath), '__mocks__');
  if (!Fs.existsSync(mocksDir)) return false;
  const base = Path.basename(resolvedPath);
  if (Fs.existsSync(Path.join(mocksDir, base))) return false;
  const stem = base.replace(/\.[^.]+$/, '');
  return Fs.readdirSync(mocksDir).some((entry) => entry.replace(/\.[^.]+$/, '') === stem);
};

async function transform(loader, rawSource) {
  const { rootMocks = [], automockPackages = true } = loader.getOptions();
  const source = importsToRequires(kbnJestRewrites(rawSource, loader.resourcePath));
  if (!/\bjest\s*\./.test(source)) return source;
  let result = pointDirectoryMocksAtIndex(source, loader.resourcePath)
    // Calls with any arguments and references (`adjustTimeout: jest.setTimeout`) alike.
    .replace(/\bjest\.setTimeout\b/g, '((timeout) => rs.setConfig({ testTimeout: timeout }))')
    .replace(/\bjest\.dontMock\(/g, 'rs.doUnmock(')
    // Also `jest\n  .requireActual(...)` chains split across lines.
    .replace(/\bjest(\s*)\.(?=\s*[a-zA-Z])/g, 'rs$1.')
    .replace(/\brs(\s*)\.\s*isolateModules\b/g, '__webpack_require__.rstest_isolate_modules')
    // Rstest only transforms mock calls with a string literal path, not a template literal.
    .replace(
      /\brs\.(mock|doMock|unmock|requireActual|requireMock)\(`([^`$]*)`/g,
      (_, api, path) => `rs.${api}('${path}'`
    )
    // No `createMockFromModule` in Rstest; same result. (Type arguments may contain `import('x')`.)
    .replace(
      /\brs\.(?:createMockFromModule|genMockFromModule)(<[^>]*>)?\((['"][^'"]+['"])\)/g,
      'rs.mockObject(rs.requireActual$1($2))'
    );

  if (automockPackages) {
    const resolve = loader.getResolve();
    const requests = new Set(
      [...result.matchAll(/\brs\.mock\((['"])([^'"]+)\1\s*\)/g)].map((match) => match[2])
    );
    const forced = new Set();
    for (const request of requests) {
      if (rootMocks.includes(request)) continue;
      try {
        if (needsJestAutomock(await resolve(loader.context, request))) forced.add(request);
      } catch {
        // Unresolvable here; leave it to Rstest.
      }
    }
    result = result.replace(/\brs\.mock\((['"])([^'"]+)\1\s*\)/g, (call, quote, request) =>
      forced.has(request)
        ? `rs.mock(${quote}${request}${quote}, () => rs.mockObject(rs.requireActual(${quote}${request}${quote})))`
        : call
    );
  }

  // Kibana's `*.test.mocks.ts` files call `doMock` and are imported first, so Jest's require-time
  // `doMock` applies to every later import; Rstest's `rs.mock` (hoisted) is the equivalent.
  if (/\.test\.mocks\.[jt]sx?$/.test(loader.resourcePath)) {
    result = result.replace(/\brs(\s*)\.doMock\(/g, 'rs$1.mock(');
  }
  return result;
}

module.exports = function rstestJestCompatLoader(rawSource) {
  const callback = this.async();
  transform(this, rawSource).then((result) => callback(null, result), callback);
};
