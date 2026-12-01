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
//   by mock factories) are wrapped in `rs.hoisted(() => (...))`, which Rstest hoists with its mocks;
// - `jest.mock` calls that aren't top-level statements become `jest.doMock`: Jest's transform leaves them
//   in place (they only affect later requires), Rstest would hoist them to the top of the file.
const {
  prepareSource,
  visitAst,
  getJestMockCalls,
  getBindingIdentifiers,
  getDeclarationIdentifiers,
} = require('@kbn/jest/src/transforms/swc');

const compatibilityNames = (parsed) => {
  const canonical = new Set(['rs', 'rstest', '__webpack_require__', '__webpack_module__']);
  const trusted = new Set();
  const mockApis = new Set();
  const bindings = new Set();
  const key = (identifier) => `${identifier.ctxt}:${identifier.value}`;
  for (const statement of parsed.ast.body) {
    if (
      statement.type !== 'ImportDeclaration' ||
      statement.typeOnly ||
      !['@rstest/core', '@jest/globals'].includes(statement.source.value)
    )
      continue;
    for (const specifier of statement.specifiers) {
      if (specifier.type !== 'ImportSpecifier' || specifier.isTypeOnly) continue;
      const imported = specifier.imported?.value ?? specifier.local.value;
      if (
        (statement.source.value === '@rstest/core' && ['rs', 'rstest'].includes(imported)) ||
        (statement.source.value === '@jest/globals' && imported === 'jest')
      ) {
        mockApis.add(key(specifier.local));
        if (specifier.local.value === imported) trusted.add(key(specifier.local));
      }
    }
  }
  const record = (identifier) => {
    if (!identifier) return;
    if (
      canonical.has(identifier.value) &&
      !parsed.isUnboundIdentifier(identifier, identifier.value) &&
      !trusted.has(key(identifier))
    ) {
      bindings.add(identifier.value);
    }
  };
  visitAst(parsed.ast, (node) => {
    if (node.declare || (node.type === 'FunctionDeclaration' && !node.body)) return false;
    getDeclarationIdentifiers(node).forEach(record);
    if (node.type === 'ImportDeclaration' && !node.typeOnly) {
      node.specifiers
        .filter((specifier) => !specifier.isTypeOnly)
        .forEach((specifier) => record(specifier.local));
    }
    if ((node.type === 'FunctionExpression' || node.type === 'ClassExpression') && node.identifier)
      record(node.identifier);
    if (node.type === 'TsImportEqualsDeclaration' && !node.isTypeOnly) record(node.id);
    let params = [];
    if (
      [
        'FunctionDeclaration',
        'FunctionExpression',
        'ArrowFunctionExpression',
        'MethodProperty',
        'Constructor',
      ].includes(node.type)
    )
      params = node.params ?? [];
    else if (node.type === 'ClassMethod' || node.type === 'PrivateMethod')
      params = node.function.params;
    else if (node.type === 'SetterProperty') params = [node.param];
    else if (node.type === 'CatchClause' && node.param) params = [node.param];
    for (const parameter of params)
      getBindingIdentifiers(parameter.pat ?? parameter.param ?? parameter).forEach(record);
  });
  return {
    isMockApi(identifier) {
      return (
        identifier.type === 'Identifier' &&
        (['jest', 'rs', 'rstest'].some((name) => parsed.isUnboundIdentifier(identifier, name)) ||
          mockApis.has(key(identifier)))
      );
    },
    api() {
      const name = ['rstest', 'rs'].find((candidate) => !bindings.has(candidate));
      if (!name)
        throw new Error('Rstest compatibility requires an unshadowed rs or rstest API binding');
      return name;
    },
    compilerRequire() {
      if (bindings.has('__webpack_require__'))
        throw new Error('Rstest compatibility cannot use a locally bound __webpack_require__');
      return '__webpack_require__';
    },
    compilerModule() {
      if (bindings.has('__webpack_module__'))
        throw new Error('Rstest compatibility cannot use a locally bound __webpack_module__');
      return '__webpack_module__';
    },
  };
};

const rewriteRstestMocks = (parsed, source, hoistedModuleNames, names) => {
  if (!/\bjest\s*\.\s*mock\s*\(/.test(parsed.text)) return;
  // Wrap the top-level consts the transform would hoist with the mocks.
  for (const statement of parsed.ast.body) {
    const declaration = statement.type === 'ExportDeclaration' ? statement.declaration : statement;
    if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const') continue;
    for (const declarator of declaration.declarations) {
      if (declarator.id.type !== 'Identifier' || !declarator.init) continue;
      if (!hoistedModuleNames.has(declarator.id.value)) continue;
      source.prependLeft(parsed.start(declarator.init), `${names.api()}.hoisted(() => (`);
      source.appendRight(parsed.end(declarator.init), '))');
    }
  }

  // `jest.mock` outside top-level statements becomes `jest.doMock`.
  const topLevelCalls = new Set();
  for (const statement of parsed.ast.body) {
    if (statement.type !== 'ExpressionStatement') continue;
    for (const call of getJestMockCalls(statement.expression, (identifier) =>
      parsed.isUnboundIdentifier(identifier, 'jest')
    )) {
      topLevelCalls.add(call);
    }
  }
  visitAst(parsed.ast, (node) => {
    if (
      node.type === 'CallExpression' &&
      node.callee.type === 'MemberExpression' &&
      parsed.isUnboundIdentifier(node.callee.object, 'jest') &&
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
};

module.exports = function kbnJestRewrites(sourceText, sourcePath, onParsedSource) {
  const prepared = prepareSource(sourceText, sourcePath, {
    sourceMaps: false,
    checkDefaultExport: false,
    globalJestOnly: true,
    forceParse:
      /\b(?:jest|rs|rstest|module)\s*(?:\.|\[)|\brequire\b|\bimport\s*(?:\(|\/[/*])/.test(
        sourceText
      ) ||
      sourceText.includes('@rstest/core') ||
      sourceText.includes('@jest/globals'),
    onParsedSource(parsed, source, hoistedModuleNames) {
      const names = compatibilityNames(parsed);
      rewriteRstestMocks(parsed, source, hoistedModuleNames, names);
      return onParsedSource?.(parsed, source, names);
    },
  });
  return prepared.then ? prepared.then(({ code }) => code) : prepared.code;
};
