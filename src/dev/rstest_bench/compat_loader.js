/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Rstest benchmark: syntax-aware Jest compatibility before Rstest's native SWC transform.
const Fs = require('fs');
const Path = require('path');
const kbnJestRewrites = require('./kbn_jest_rewrites');
const { visitAst, getStringLiteralValue } = require('@kbn/jest/src/transforms/swc');
const REWRITE_DEPENDENCIES = [
  require.resolve('./kbn_jest_rewrites'),
  require.resolve('@kbn/jest/src/transforms/swc'),
];
const MOCK_INDEX = ['index.ts', 'index.tsx', 'index.js'];
const REQUEST_APIS = new Set([
  'mock',
  'doMock',
  'unmock',
  'doUnmock',
  'dontMock',
  'requireActual',
  'requireMock',
]);
const MOCK_CREATORS = new Set([
  'fn',
  'spyOn',
  'replaceProperty',
  'mockObject',
  'createMockFromModule',
  'genMockFromModule',
]);
const interopDefault = '((m) => (m && m.__esModule ? m.default : m))';

const memberName = (member) => {
  if (member.property.type === 'Identifier') return member.property.value;
  if (member.property.type === 'Computed' && member.property.expression.type === 'StringLiteral') {
    return member.property.expression.value;
  }
};

const rewriteMemberName = (parsed, source, member, name) => {
  const property =
    member.property.type === 'Computed' ? member.property.expression : member.property;
  source.overwrite(
    parsed.start(property),
    parsed.end(property),
    property.type === 'Identifier' ? name : JSON.stringify(name)
  );
};

const rewriteMixedModuleImports = (parsed, source) => {
  if (parsed.ast.body.some((statement) => statement.type.startsWith('Export'))) return;
  let commonJs = false;
  visitAst(parsed.ast, (node) => {
    if (
      node.type === 'AssignmentExpression' &&
      node.left.type === 'MemberExpression' &&
      parsed.isUnboundIdentifier(node.left.object, 'module') &&
      memberName(node.left) === 'exports'
    )
      commonJs = true;
  });
  if (!commonJs) return;
  for (const declaration of parsed.ast.body) {
    if (declaration.type !== 'ImportDeclaration') continue;
    const request = parsed.slice(declaration.source);
    const start = parsed.start(declaration);
    let trivia = parsed.slice(declaration);
    visitAst(declaration, (node) => {
      if (node.type !== 'StringLiteral') return;
      const from = parsed.start(node) - start;
      const to = parsed.end(node) - start;
      trivia = `${trivia.slice(0, from)}${' '.repeat(to - from)}${trivia.slice(to)}`;
    });
    const comments = trivia.match(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g) ?? [];
    const bindings = declaration.specifiers.filter((specifier) => !specifier.isTypeOnly);
    let replacement = '';
    if (!declaration.typeOnly) {
      const named = bindings.filter((specifier) => specifier.type === 'ImportSpecifier');
      const declarations = bindings.flatMap((specifier) => {
        if (specifier.type === 'ImportNamespaceSpecifier')
          return [`const ${specifier.local.value} = require(${request});`];
        if (specifier.type === 'ImportDefaultSpecifier')
          return [`const ${specifier.local.value} = ${interopDefault}(require(${request}));`];
        return [];
      });
      if (named.length)
        declarations.push(
          `const { ${named
            .map((specifier) => {
              const imported = specifier.imported?.value ?? specifier.local.value;
              return imported === specifier.local.value
                ? imported
                : `${JSON.stringify(imported)}: ${specifier.local.value}`;
            })
            .join(', ')} } = require(${request});`
        );
      if (!declaration.specifiers.length) declarations.push(`require(${request});`);
      replacement = declarations.join(' ');
    }
    source.overwrite(
      start,
      parsed.end(declaration),
      comments.length ? `${comments.join('\n')}\n${replacement}` : replacement
    );
  }
};

const redirectDirectoryMock = (loader, request) => {
  if (!request.startsWith('.')) return request;
  const target = Path.resolve(Path.dirname(loader.resourcePath), request);
  if (!Fs.existsSync(target)) {
    loader.addMissingDependency(target);
    return request;
  }
  if (!Fs.statSync(target).isDirectory()) return request;
  const mocksDir = Path.join(target, '__mocks__');
  if (Fs.existsSync(mocksDir)) loader.addContextDependency(mocksDir);
  else loader.addMissingDependency(mocksDir);
  return MOCK_INDEX.some((file) => Fs.existsSync(Path.join(mocksDir, file)))
    ? `${request}/index`
    : request;
};

const needsJestAutomock = (loader, resolvedPath) => {
  const mocksDir = Path.join(Path.dirname(resolvedPath), '__mocks__');
  if (!Fs.existsSync(mocksDir)) {
    loader.addMissingDependency(mocksDir);
    return false;
  }
  loader.addContextDependency(mocksDir);
  const base = Path.basename(resolvedPath);
  if (Fs.existsSync(Path.join(mocksDir, base))) return false;
  const stem = base.replace(/\.[^.]+$/, '');
  return Fs.readdirSync(mocksDir).some((entry) => entry.replace(/\.[^.]+$/, '') === stem);
};

const staticRequest = (parsed, source, argument) => {
  const literal = getStringLiteralValue(argument);
  if (literal !== undefined) return literal;
  if (argument.type === 'Identifier') {
    const rewritten = source.slice(parsed.start(argument), parsed.end(argument));
    if (rewritten.startsWith('"')) return JSON.parse(rewritten);
  }
};

const transformSyntax = async (loader, parsed, source, names) => {
  const { rootMocks = [], automockPackages = true } = loader.getOptions();
  rewriteMixedModuleImports(parsed, source);
  const mockCalls = [];
  let createsMocks = false;
  visitAst(parsed.ast, (node) => {
    if (node.type !== 'MemberExpression') return;
    const isJest = parsed.isUnboundIdentifier(node.object, 'jest');
    const isRstest =
      parsed.isUnboundIdentifier(node.object, 'rs') ||
      parsed.isUnboundIdentifier(node.object, 'rstest');
    if (!isJest && !isRstest) return;
    const name = memberName(node);
    if (isJest && name === 'setTimeout') {
      source.overwrite(
        parsed.start(node.object),
        parsed.end(node.object),
        `({ setTimeout: (timeout) => ${names.api()}.setConfig({ testTimeout: timeout, hookTimeout: timeout }) })`
      );
    } else if (name === 'isolateModules' || name === 'isolateModulesAsync') {
      source.overwrite(parsed.start(node.object), parsed.end(node.object), names.compilerRequire());
      rewriteMemberName(
        parsed,
        source,
        node,
        name === 'isolateModules' ? 'rstest_isolate_modules' : 'rstest_isolate_modules_async'
      );
    } else {
      if (isJest) source.overwrite(parsed.start(node.object), parsed.end(node.object), names.api());
      if (name === 'dontMock') rewriteMemberName(parsed, source, node, 'doUnmock');
      if (name === 'doMock' && /\.test\.mocks\.[jt]sx?$/.test(loader.resourcePath)) {
        rewriteMemberName(parsed, source, node, 'mock');
      }
    }
  });
  visitAst(parsed.ast, (node) => {
    if (
      node.type === 'CallExpression' &&
      node.callee.type === 'Import' &&
      node.arguments.length === 1 &&
      staticRequest(parsed, source, node.arguments[0].expression) === undefined
    ) {
      source.overwrite(
        parsed.start(node.callee),
        parsed.end(node.callee),
        `((request) => ${names.compilerRequire()}.rstest_import_mock(() => import(request), request, ${JSON.stringify(loader.resourcePath)}))`
      );
      return;
    }
    if (
      node.type === 'CallExpression' &&
      parsed.isUnboundIdentifier(node.callee, 'require') &&
      node.arguments.length === 1 &&
      getStringLiteralValue(node.arguments[0].expression) !== undefined
    ) {
      source.prependLeft(
        parsed.start(node),
        `${names.compilerRequire()}.rstest_dynamic_require(() => `
      );
      source.appendRight(
        parsed.end(node),
        `, ${JSON.stringify(getStringLiteralValue(node.arguments[0].expression))}, ${JSON.stringify(loader.resourcePath)})`
      );
      return;
    }
    if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return;
    const member = node.callee;
    if (names.isMockApi(member.object) && MOCK_CREATORS.has(memberName(member)))
      createsMocks = true;
    if (
      !parsed.isUnboundIdentifier(member.object, 'jest') &&
      !parsed.isUnboundIdentifier(member.object, 'rs') &&
      !parsed.isUnboundIdentifier(member.object, 'rstest')
    )
      return;
    const originalName = memberName(member);
    if (originalName === undefined) return;
    const property =
      member.property.type === 'Computed' ? member.property.expression : member.property;
    const currentProperty = source.slice(parsed.start(property), parsed.end(property));
    let name = originalName;
    if (property.type === 'Identifier') name = currentProperty;
    else if (currentProperty.startsWith('"')) name = JSON.parse(currentProperty);
    const argument = node.arguments[0]?.expression;
    if (!argument) return;
    if ((originalName === 'mock' || originalName === 'doMock') && node.arguments.length === 3) {
      const options = node.arguments[2].expression;
      const option = options.type === 'ObjectExpression' ? options.properties[0] : undefined;
      if (
        options.type !== 'ObjectExpression' ||
        options.properties.length !== 1 ||
        option.type !== 'KeyValueProperty' ||
        option.key.value !== 'virtual' ||
        option.value.type !== 'BooleanLiteral' ||
        !option.value.value
      )
        throw new Error('Rstest compatibility supports only { virtual: true } mock options');
      source.remove(parsed.end(node.arguments[1].expression), parsed.end(options));
    }
    if (originalName === 'createMockFromModule' || originalName === 'genMockFromModule') {
      source.overwrite(parsed.start(member.object), parsed.end(member.object), names.api());
      rewriteMemberName(parsed, source, member, 'mockObject');
      source.prependLeft(parsed.start(argument), `${names.api()}.requireActual(`);
      source.appendRight(parsed.end(argument), ')');
      return;
    }
    if (!REQUEST_APIS.has(originalName)) return;
    const request = staticRequest(parsed, source, argument);
    if (request === undefined) return;
    const redirected = redirectDirectoryMock(loader, request);
    if (redirected !== request || argument.type === 'TemplateLiteral') {
      source.overwrite(parsed.start(argument), parsed.end(argument), JSON.stringify(redirected));
    }
    if (
      automockPackages &&
      originalName === 'mock' &&
      name === 'mock' &&
      node.arguments.length === 1 &&
      !rootMocks.includes(redirected)
    ) {
      mockCalls.push({ argument, request: redirected });
    }
  });
  const resolve = loader.getResolve();
  await Promise.all(
    mockCalls.map(async ({ argument, request }) => {
      let force;
      try {
        force = needsJestAutomock(loader, await resolve(loader.context, request));
      } catch {
        return;
      }
      if (force)
        source.appendRight(
          parsed.end(argument),
          `, () => ${names.api()}.mockObject(${names.api()}.requireActual(${JSON.stringify(request)}))`
        );
    })
  );
  if (createsMocks) {
    // Helpers can retain mock values created inside exported factories.
    let insertionPoint = parsed.start(parsed.ast.body[0]);
    for (const statement of parsed.ast.body) {
      if (statement.type !== 'ExpressionStatement' || statement.expression.type !== 'StringLiteral')
        break;
      insertionPoint = parsed.end(statement);
    }
    const runtime = names.compilerRequire();
    const compilerModule = names.compilerModule();
    source.appendLeft(
      insertionPoint,
      `\nif (${runtime}.rstest_register_setup_id && ${compilerModule}.id != null) {\n  ${runtime}.rstest_register_setup_id(${compilerModule}.id);\n}\n`
    );
  }
};

module.exports = function rstestJestCompatLoader(rawSource) {
  for (const dependency of REWRITE_DEPENDENCIES) {
    this.addBuildDependency(dependency);
    this.addDependency(dependency);
  }
  const callback = this.async();
  Promise.resolve(
    kbnJestRewrites(rawSource, this.resourcePath, (parsed, source, names) =>
      transformSyntax(this, parsed, source, names)
    )
  ).then((result) => callback(null, result), callback);
};
