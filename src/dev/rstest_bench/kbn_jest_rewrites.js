/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Rstest benchmark: the source rewrites Kibana's Jest transform (kbn-jest/src/transforms/swc) applies
// before compiling, reused as-is, plus the two adjustments Rstest needs on top:
// - top-level consts that Jest's transform hoists along with `jest.mock` (side-effect-free values used
//   by mock factories) are wrapped in `jest.hoisted(() => (...))`, which Rstest hoists with its mocks;
// - `jest.mock` calls that aren't top-level statements become `jest.doMock`: Jest's transform leaves them
//   in place (they only affect later requires), Rstest would hoist them to the top of the file.
const Fs = require('fs');
const Module = require('module');
const Path = require('path');
const MagicString = require('magic-string');

const TRANSFORM = Path.resolve(
  __dirname,
  '../../platform/packages/shared/kbn-jest/src/transforms/swc/index.js'
);

// The transform keeps these helpers private; load its source with an extra export line.
const internals = (() => {
  const mod = new Module(TRANSFORM, module);
  mod.filename = TRANSFORM;
  mod.paths = Module._nodeModulePaths(Path.dirname(TRANSFORM));
  mod._compile(
    `${Fs.readFileSync(
      TRANSFORM,
      'utf8'
    )}\nmodule.exports = { prepareSource, ParsedSource, visitAst, getJestMockCalls };`,
    TRANSFORM
  );
  return mod.exports;
})();

// Same triggers as the transform's prepareSource, minus its default-export check (a flag we don't use).
const NEEDS_REWRITE =
  /=\s*(?:"[^"]*\r?\n|'[^']*\r?\n)|\benum\b|\bjest\s*\.\s*mock\s*\(|\blazyObject\s*\(/;

module.exports = function kbnJestRewrites(sourceText, sourcePath) {
  if (!NEEDS_REWRITE.test(sourceText)) return sourceText;
  const prepared = internals.prepareSource(sourceText, sourcePath);
  const code = prepared.code;
  if (!/\bjest\s*\.\s*mock\s*\(/.test(code)) return code;

  const parsed = new internals.ParsedSource(code, sourcePath);
  const source = new MagicString(code);

  // Wrap the top-level consts the transform would hoist with the mocks.
  for (const statement of parsed.ast.body) {
    const declaration = statement.type === 'ExportDeclaration' ? statement.declaration : statement;
    if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') continue;
    for (const declarator of declaration.declarations) {
      if (declarator.id.type !== 'Identifier' || !declarator.init) continue;
      if (!prepared.hoistedModuleNames.has(declarator.id.value)) continue;
      source.prependLeft(parsed.start(declarator.init), 'jest.hoisted(() => (');
      source.appendRight(parsed.end(declarator.init), '))');
    }
  }

  // `jest.mock` outside top-level statements becomes `jest.doMock`.
  const topLevelCalls = new Set();
  for (const statement of parsed.ast.body) {
    if (statement.type !== 'ExpressionStatement') continue;
    for (const call of internals.getJestMockCalls(statement.expression)) {
      topLevelCalls.add(call);
    }
  }
  internals.visitAst(parsed.ast, (node) => {
    if (
      node.type === 'CallExpression' &&
      node.callee.type === 'MemberExpression' &&
      node.callee.object.type === 'Identifier' &&
      node.callee.object.value === 'jest' &&
      node.callee.property.type === 'Identifier' &&
      node.callee.property.value === 'mock' &&
      !topLevelCalls.has(node)
    ) {
      source.overwrite(
        parsed.start(node.callee.property),
        parsed.end(node.callee.property),
        'doMock'
      );
    }
  });

  return source.toString();
};
