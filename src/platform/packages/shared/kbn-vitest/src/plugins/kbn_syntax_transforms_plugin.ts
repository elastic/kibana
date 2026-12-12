/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'node:path';

import MagicString from 'magic-string';
import { parseSync } from 'oxc-parser';
import { transformSync as swcTransformSync } from '@swc/core';
import type { Plugin } from 'vite';

import { splitQuery } from './kbn_resolver_plugin';

const TRANSFORMABLE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.js', '.mjs']);
const LAZY_OBJECT_MODULE = '@kbn/lazy-object';

const HAS_LAZY_OBJECT_CALL = /\blazyObject\s*\(/;
const HAS_ENUM_DECL = /\benum\s+[A-Za-z_$]/;
const HAS_DECORATOR_SYNTAX = /(?:^|[\s(;,])@[A-Za-z_$][\w$.]*/m;

interface AstNode {
  type: string;
  start?: number;
  end?: number;
  [key: string]: unknown;
}

const isAstNode = (value: unknown): value is AstNode =>
  typeof value === 'object' && value !== null && typeof (value as AstNode).type === 'string';

const visitAst = (node: unknown, visitor: (current: AstNode) => void): void => {
  if (!isAstNode(node)) {
    return;
  }

  visitor(node);

  for (const [key, value] of Object.entries(node)) {
    if (key === 'start' || key === 'end' || key === 'type') {
      continue;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        if (isAstNode(item)) {
          visitAst(item, visitor);
        }
      }
    } else if (isAstNode(value)) {
      visitAst(value, visitor);
    }
  }
};

const unwrapExpression = (node: unknown): AstNode | undefined => {
  let current = isAstNode(node) ? node : undefined;

  while (current) {
    if (
      current.type === 'ParenthesizedExpression' ||
      current.type === 'TSAsExpression' ||
      current.type === 'TSSatisfiesExpression' ||
      current.type === 'TSNonNullExpression' ||
      current.type === 'TSTypeAssertion' ||
      current.type === 'TSInstantiationExpression'
    ) {
      current = isAstNode(current.expression) ? current.expression : undefined;
      continue;
    }
    return current;
  }

  return undefined;
};

const getPropertyKeyName = (keyNode: unknown, computed: boolean): string | undefined => {
  if (!isAstNode(keyNode)) {
    return undefined;
  }

  if (!computed && keyNode.type === 'Identifier' && typeof keyNode.name === 'string') {
    return keyNode.name;
  }

  if (
    keyNode.type === 'Literal' &&
    (typeof keyNode.value === 'string' || typeof keyNode.value === 'number')
  ) {
    return String(keyNode.value);
  }

  return undefined;
};

/**
 * Inlines TypeScript `enum` members initialized from local `const` string/number/template/object
 * constants into plain string literals so Vite/esbuild compiles them identically to SWC/tsc.
 */
export const inlineComputedEnumValues = (program: AstNode, source: MagicString): boolean => {
  const constantBindings = new Map<string, AstNode>();

  visitAst(program, (node) => {
    if (node.type !== 'VariableDeclaration' || node.kind !== 'const') {
      return;
    }

    const declarations = node.declarations as AstNode[] | undefined;
    if (!Array.isArray(declarations)) {
      return;
    }

    for (const declaration of declarations) {
      const id = declaration.id;
      const init = declaration.init;
      if (
        isAstNode(id) &&
        id.type === 'Identifier' &&
        typeof id.name === 'string' &&
        isAstNode(init)
      ) {
        if (!constantBindings.has(id.name)) {
          constantBindings.set(id.name, init);
        }
      }
    }
  });

  const resolveConstant = (
    expression: unknown,
    seen: Set<string> = new Set()
  ): string | number | Map<string, unknown> | undefined => {
    const unwrapped = unwrapExpression(expression);
    if (!unwrapped) {
      return undefined;
    }

    if (
      unwrapped.type === 'Literal' &&
      (typeof unwrapped.value === 'string' || typeof unwrapped.value === 'number')
    ) {
      return unwrapped.value;
    }

    if (unwrapped.type === 'TemplateLiteral') {
      const quasis = unwrapped.quasis as Array<{ value?: { cooked?: string; raw?: string } }>;
      const expressions = unwrapped.expressions as unknown[];
      if (!Array.isArray(quasis) || !Array.isArray(expressions)) {
        return undefined;
      }

      let value = quasis[0]?.value?.cooked ?? quasis[0]?.value?.raw ?? '';
      for (let index = 0; index < expressions.length; index += 1) {
        const resolved = resolveConstant(expressions[index], seen);
        if (typeof resolved !== 'string' && typeof resolved !== 'number') {
          return undefined;
        }
        value += String(resolved);
        value += quasis[index + 1]?.value?.cooked ?? quasis[index + 1]?.value?.raw ?? '';
      }
      return value;
    }

    if (unwrapped.type === 'Identifier' && typeof unwrapped.name === 'string') {
      if (seen.has(unwrapped.name)) {
        return undefined;
      }
      const binding = constantBindings.get(unwrapped.name);
      if (!binding) {
        return undefined;
      }
      const nextSeen = new Set(seen);
      nextSeen.add(unwrapped.name);
      return resolveConstant(binding, nextSeen);
    }

    if (unwrapped.type === 'ObjectExpression') {
      const properties = unwrapped.properties as AstNode[] | undefined;
      if (!Array.isArray(properties)) {
        return undefined;
      }

      const objectMap = new Map<string, unknown>();
      for (const property of properties) {
        if (property.type !== 'Property' || property.kind !== 'init') {
          return undefined;
        }
        const propName = getPropertyKeyName(property.key, Boolean(property.computed));
        if (propName === undefined) {
          return undefined;
        }
        objectMap.set(propName, resolveConstant(property.value, seen));
      }
      return objectMap;
    }

    if (unwrapped.type === 'MemberExpression') {
      const target = resolveConstant(unwrapped.object, seen);
      const propName = getPropertyKeyName(unwrapped.property, Boolean(unwrapped.computed));
      if (target instanceof Map && propName !== undefined) {
        const value = target.get(propName);
        if (typeof value === 'string' || typeof value === 'number' || value instanceof Map) {
          return value;
        }
      }
      return undefined;
    }

    return undefined;
  };

  let modified = false;

  visitAst(program, (node) => {
    if (node.type !== 'TSEnumDeclaration') {
      return;
    }

    const body = node.body as AstNode | undefined;
    const members = (body?.members ?? node.members) as AstNode[] | undefined;
    if (!Array.isArray(members)) {
      return;
    }

    for (const member of members) {
      const initializer = member.initializer;
      const unwrapped = unwrapExpression(initializer);
      if (
        !isAstNode(initializer) ||
        typeof initializer.start !== 'number' ||
        typeof initializer.end !== 'number' ||
        (unwrapped?.type !== 'Identifier' &&
          unwrapped?.type !== 'MemberExpression' &&
          unwrapped?.type !== 'TemplateLiteral')
      ) {
        continue;
      }

      const resolved = resolveConstant(initializer);
      if (typeof resolved === 'string') {
        source.overwrite(initializer.start, initializer.end, JSON.stringify(resolved));
        modified = true;
      }
    }
  });

  return modified;
};

/**
 * Expands `@kbn/lazy-object`'s `lazyObject({...})` macro into `createLazyObjectFromAnnotations`
 * and `annotateLazy(() => (...))`, matching Kibana's Babel and SWC macro transforms.
 */
export const rewriteLazyObjects = (program: AstNode, source: MagicString): boolean => {
  const body = program.body as AstNode[] | undefined;
  if (!Array.isArray(body)) {
    return false;
  }

  const lazyObjectImports = body.filter(
    (stmt) =>
      stmt.type === 'ImportDeclaration' &&
      isAstNode(stmt.source) &&
      stmt.source.value === LAZY_OBJECT_MODULE
  );

  if (lazyObjectImports.length === 0) {
    return false;
  }

  const importedNames = new Set<string>();
  let lazyObjectLocalName: string | undefined;
  let targetImportDecl: AstNode | undefined;

  for (const importDecl of lazyObjectImports) {
    const specifiers = importDecl.specifiers as AstNode[] | undefined;
    if (!Array.isArray(specifiers)) {
      continue;
    }
    for (const specifier of specifiers) {
      if (specifier.type !== 'ImportSpecifier') {
        continue;
      }
      const imported = specifier.imported as AstNode | undefined;
      const local = specifier.local as AstNode | undefined;
      const importedName =
        typeof imported?.name === 'string'
          ? imported.name
          : typeof local?.name === 'string'
            ? local.name
            : undefined;
      if (importedName) {
        importedNames.add(importedName);
        if (importedName === 'lazyObject' && typeof local?.name === 'string') {
          lazyObjectLocalName = local.name;
          targetImportDecl = importDecl;
        }
      }
    }
  }

  if (!lazyObjectLocalName || !targetImportDecl) {
    return false;
  }

  let rewritten = false;

  visitAst(program, (node) => {
    if (node.type !== 'CallExpression') {
      return;
    }

    const callee = node.callee;
    const args = node.arguments as AstNode[] | undefined;
    if (
      !isAstNode(callee) ||
      callee.type !== 'Identifier' ||
      callee.name !== lazyObjectLocalName ||
      typeof callee.start !== 'number' ||
      typeof callee.end !== 'number' ||
      !Array.isArray(args) ||
      args.length !== 1 ||
      args[0]?.type !== 'ObjectExpression'
    ) {
      return;
    }

    const properties = args[0].properties as AstNode[] | undefined;
    if (!Array.isArray(properties)) {
      return;
    }

    rewritten = true;
    source.overwrite(callee.start, callee.end, 'createLazyObjectFromAnnotations');

    for (const property of properties) {
      if (property.type !== 'Property' || property.kind !== 'init' || property.method) {
        continue;
      }

      const key = property.key;
      const value = property.value;
      if (
        !isAstNode(key) ||
        !isAstNode(value) ||
        typeof value.start !== 'number' ||
        typeof value.end !== 'number'
      ) {
        continue;
      }

      if (property.shorthand && key.type === 'Identifier' && typeof key.name === 'string') {
        if (typeof property.end === 'number') {
          source.appendLeft(property.end, `: annotateLazy(() => (${key.name}))`);
        }
      } else if (
        !property.computed &&
        (key.type === 'Identifier' || (key.type === 'Literal' && typeof key.value === 'string'))
      ) {
        source.prependLeft(value.start, 'annotateLazy(() => (');
        source.appendRight(value.end, '))');
      }
    }
  });

  if (!rewritten) {
    return false;
  }

  const specifiers = targetImportDecl.specifiers as AstNode[] | undefined;
  const lastSpecifier = specifiers?.[specifiers.length - 1];
  const missingHelpers = ['createLazyObjectFromAnnotations', 'annotateLazy'].filter(
    (name) => !importedNames.has(name)
  );

  if (missingHelpers.length > 0 && lastSpecifier && typeof lastSpecifier.end === 'number') {
    source.appendLeft(lastSpecifier.end, `, ${missingHelpers.join(', ')}`);
  }

  return true;
};

const hasDecoratorNode = (program: AstNode): boolean => {
  let found = false;
  visitAst(program, (node) => {
    if (found) {
      return;
    }
    if (node.type === 'Decorator') {
      found = true;
    }
  });
  return found;
};

/**
 * Pure transformation helper exposed for unit testing and `kbnSyntaxTransformsPlugin`.
 */
export const transformKbnSyntax = (
  code: string,
  filePath: string
): { code: string; map: string | null } | null => {
  const needsLazyObject = HAS_LAZY_OBJECT_CALL.test(code) && code.includes(LAZY_OBJECT_MODULE);
  const needsEnum = HAS_ENUM_DECL.test(code);
  const maybeHasDecorators = HAS_DECORATOR_SYNTAX.test(code);

  if (!needsLazyObject && !needsEnum && !maybeHasDecorators) {
    return null;
  }

  const parsed = parseSync(filePath, code, { sourceType: 'module' });
  if (parsed.errors.length > 0) {
    return null;
  }

  const program = parsed.program as unknown as AstNode;
  const magic = new MagicString(code);
  let rewritten = false;

  if (needsEnum && inlineComputedEnumValues(program, magic)) {
    rewritten = true;
  }

  if (needsLazyObject && rewriteLazyObjects(program, magic)) {
    rewritten = true;
  }

  const usesDecorators = maybeHasDecorators && hasDecoratorNode(program);

  if (!rewritten && !usesDecorators) {
    return null;
  }

  if (usesDecorators) {
    const ext = Path.extname(filePath).toLowerCase();
    const isTs = ext === '.ts' || ext === '.tsx' || ext === '.mts';
    const currentCode = rewritten ? magic.toString() : code;
    const swcResult = swcTransformSync(currentCode, {
      filename: filePath,
      sourceMaps: true,
      swcrc: false,
      configFile: false,
      module: { type: 'es6' },
      jsc: {
        target: 'es2022',
        parser: isTs
          ? { syntax: 'typescript', tsx: ext === '.tsx', decorators: true }
          : { syntax: 'ecmascript', jsx: true, decorators: true },
        transform: {
          legacyDecorator: true,
          decoratorMetadata: true,
        },
      },
    });

    return {
      code: swcResult.code,
      map: swcResult.map ?? null,
    };
  }

  return {
    code: magic.toString(),
    map: magic.generateMap({ hires: true, source: filePath, includeContent: true }).toString(),
  };
};

/**
 * Vite plugin applying Kibana-specific syntax transforms before Vite's built-in TS transform:
 * `@kbn/lazy-object` macro expansion, `inlineComputedEnumValues`, and selective legacy
 * `decoratorMetadata` compilation via `@swc/core` only on files that actually contain decorators.
 */
export const kbnSyntaxTransformsPlugin = (): Plugin => ({
  name: 'kbn:syntax-transforms',
  enforce: 'pre',

  transform(code, id) {
    if (id.startsWith('\0') || id.includes('/node_modules/') || id.includes('\\node_modules\\')) {
      return null;
    }

    const [cleanId] = splitQuery(id);
    const ext = Path.extname(cleanId).toLowerCase();
    if (!TRANSFORMABLE_EXTENSIONS.has(ext)) {
      return null;
    }

    const result = transformKbnSyntax(code, cleanId);
    if (!result) {
      return null;
    }

    return {
      code: result.code,
      map: result.map ? JSON.parse(result.map) : null,
    };
  },
});
