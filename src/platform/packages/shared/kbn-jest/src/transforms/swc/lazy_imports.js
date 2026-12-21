/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Picks the imports the SWC transform defers with lazy requires. SWC's `module.lazy: true` never
// defers relative imports, so the transform passes the sources to defer as a list, file by file.

const { parseSync } = require('@swc/core');
const { getNodeRegisterParserConfig } = require('@kbn/swc-config/node_register');
const { assertLazyRequireMode } = require('../../lazy_require_mode');

// Test files, their `*.test.mock(s)` companions, `__mocks__` directories and test helper
// directories keep their imports eager: what a test file uses loads while Jest collects the tests,
// as it does without lazy requires, instead of inside the first test and its timeouts, and mock
// files that call jest.mock() register those mocks when they load. The modules beneath them load
// lazily. Third-party modules that Jest transforms only for their ESM syntax keep their own load
// order too: some, like monaco-editor, fill registries at load and fail when that order changes.
const EAGER_FILE =
  /\.test(\.mocks?)?\.(js|mjs|ts|tsx)$|[\\/](node_modules|test_utils|test_helpers|__jest__|__mocks__)[\\/]/;

// The Jest setup mocks moment-timezone so that loading it sets moment's default timezone. Modules
// that import it keep loading it with themselves, so the default changes when it did before.
const EAGER_IMPORTS = new Set(['moment-timezone']);

/**
 * Returns the lazy-require mode presets pass as the transformer option `lazyRequire`; without it
 * every import stays eager.
 */
function getLazyRequireOption(transformOptions) {
  const lazyRequire = transformOptions?.transformerConfig?.lazyRequire ?? 'off';
  assertLazyRequireMode(lazyRequire, 'The lazyRequire transformer option');
  return lazyRequire;
}

/**
 * Returns the import sources to defer in a file, for SWC's `module.lazy`, or `undefined` when the
 * file keeps every import eager. `packages` defers non-relative imports only; `all` defers relative
 * imports too.
 */
function getLazyImportSources(code, sourcePath, lazyRequire) {
  if (lazyRequire === 'off' || EAGER_FILE.test(sourcePath)) {
    return undefined;
  }

  const statements = parseSync(code, getNodeRegisterParserConfig(sourcePath)).body.filter(
    (statement) =>
      (statement.type === 'ImportDeclaration' || statement.type === 'ExportNamedDeclaration') &&
      statement.source &&
      !statement.typeOnly
  );
  // SWC 1.15 compiles a lazy `export * as ns from 'x'` to a getter that returns the lazy loader
  // function instead of the namespace, so those sources stay eager. So do sources the file also
  // imports for their side effects (`import 'x'`): SWC's list is per source, so listing one would
  // defer that import too.
  const eagerSources = new Set(
    statements
      .filter(
        ({ type, specifiers }) =>
          (type === 'ImportDeclaration' && specifiers.length === 0) ||
          specifiers.some((specifier) => specifier.type === 'ExportNamespaceSpecifier')
      )
      .map(({ source }) => source.value)
  );

  return statements
    .map(({ source }) => source.value)
    .filter(
      (source) =>
        (lazyRequire === 'all' || !source.startsWith('.')) &&
        !eagerSources.has(source) &&
        !EAGER_IMPORTS.has(source)
    );
}

module.exports = { getLazyRequireOption, getLazyImportSources };
