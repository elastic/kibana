/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'node:fs';
import Path from 'node:path';

import MagicString from 'magic-string';
import { parseSync } from 'oxc-parser';
import type { Plugin, ViteDevServer } from 'vite';

import {
  getKbnPackageMap,
  resolveEuiTestEnvImport,
  resolveFilesystemTarget,
  resolveKbnPackageImport,
  splitQuery,
} from './kbn_resolver_plugin';

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.js', '.mjs']);
const MAX_BARREL_DEPTH = 8;

const KBN_SUB_BARREL_ENTRIES = new Set(['public', 'server', 'common']);

/** Global setup mocks that must never be bypassed by barrel flattening. */
export const GLOBAL_MOCKED_BARREL_TARGETS: readonly string[] = [
  'moment-timezone',
  'elastic-apm-node',
  '@elastic/eui/es/services/react',
  '@elastic/eui/test-env/services/react',
];

const MOCK_CALL_RE =
  /\b(?:vi\.(?:mock|doMock|unmock|doUnmock|importActual|importMock)|jest\.(?:mock|doMock|unmock|dontMock|setMock|requireActual|requireMock))\s*\(/;

const MOCK_MODULE_METHODS = new Set([
  'vi.mock',
  'vi.doMock',
  'vi.unmock',
  'vi.doUnmock',
  'vi.importActual',
  'vi.importMock',
  'jest.mock',
  'jest.doMock',
  'jest.unmock',
  'jest.dontMock',
  'jest.setMock',
  'jest.requireActual',
  'jest.requireMock',
]);

interface AstNode {
  type: string;
  start?: number;
  end?: number;
  [key: string]: unknown;
}

export interface BarrelExportTarget {
  targetPath: string;
  exportName: string;
  kind: 'named' | 'default' | 'namespace';
}

export interface BarrelAnalysis {
  isPureBarrel: boolean;
  mtimeMs: number;
  /** `null` marks an ambiguous export name (e.g. colliding `export *`) that must not be flattened. */
  exports: Map<string, BarrelExportTarget | null>;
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

const isPureBarrelStatement = (stmt: AstNode): boolean => {
  switch (stmt.type) {
    case 'ExportNamedDeclaration':
      if (stmt.exportKind === 'type') {
        return true;
      }
      return stmt.declaration === null && isAstNode(stmt.source);
    case 'ExportAllDeclaration':
      return isAstNode(stmt.source);
    case 'ImportDeclaration':
      return stmt.importKind === 'type';
    case 'TSInterfaceDeclaration':
    case 'TSTypeAliasDeclaration':
    case 'TSDeclareFunction':
      return true;
    case 'TSModuleDeclaration':
      return Boolean(stmt.declare);
    default:
      return false;
  }
};

const resolveRelativeOrKbn = (
  specifier: string,
  fromFile: string,
  pkgMap: Map<string, string>
): string | undefined => {
  if (specifier.startsWith('@kbn/')) {
    try {
      return resolveKbnPackageImport(specifier, pkgMap);
    } catch {
      return undefined;
    }
  }

  if (specifier === '@elastic/eui' || specifier.startsWith('@elastic/eui/es/')) {
    return resolveEuiTestEnvImport(specifier);
  }

  if (specifier.startsWith('.')) {
    return resolveFilesystemTarget(Path.resolve(Path.dirname(fromFile), specifier));
  }

  return undefined;
};

/**
 * Returns the canonical barrel key for a flattenable `@kbn/*` entry barrel
 * (`@kbn/<pkg>` or `@kbn/<pkg>/{public,server,common}`) or `@elastic/eui` root barrel.
 */
export const getFlattenableBarrelKey = (specifier: string): string | undefined => {
  if (
    specifier === '@elastic/eui' ||
    specifier === '@elastic/eui/test-env' ||
    specifier === '@elastic/eui/es'
  ) {
    return '@elastic/eui';
  }

  if (!specifier.startsWith('@kbn/')) {
    return undefined;
  }

  const parts = specifier.split('/');
  if (parts.length === 2 && parts[1]) {
    return specifier;
  }
  if (parts.length === 3 && parts[1] && KBN_SUB_BARREL_ENTRIES.has(parts[2])) {
    return specifier;
  }
  return undefined;
};

const normalizeMockTarget = (request: string): string => {
  if (request.startsWith('@kbn/')) {
    const parts = request.split('/');
    if (parts.length >= 3 && KBN_SUB_BARREL_ENTRIES.has(parts[2])) {
      return `@kbn/${parts[1]}/${parts[2]}`;
    }
    if (parts[1]) {
      return `@kbn/${parts[1]}`;
    }
  }
  return request;
};

const getStringArg = (arg: unknown): string | undefined => {
  if (!isAstNode(arg)) {
    return undefined;
  }
  if (arg.type === 'Literal' && typeof arg.value === 'string') {
    return arg.value;
  }
  if (
    arg.type === 'TemplateLiteral' &&
    Array.isArray(arg.expressions) &&
    arg.expressions.length === 0 &&
    Array.isArray(arg.quasis) &&
    arg.quasis.length === 1
  ) {
    const quasi = arg.quasis[0] as { value?: { cooked?: string; raw?: string } };
    return quasi.value?.cooked ?? quasi.value?.raw;
  }
  if (arg.type === 'ImportExpression') {
    return getStringArg(arg.source);
  }
  return undefined;
};

/**
 * Extracts all mocked module specifiers from `vi.*` / `jest.*` mock calls in a file.
 */
export const extractMockedKbnPackages = (program: AstNode): Set<string> => {
  const mocked = new Set<string>();

  visitAst(program, (node) => {
    if (node.type !== 'CallExpression') {
      return;
    }

    const callee = node.callee;
    if (
      !isAstNode(callee) ||
      callee.type !== 'MemberExpression' ||
      callee.computed ||
      !isAstNode(callee.object) ||
      callee.object.type !== 'Identifier' ||
      !isAstNode(callee.property) ||
      callee.property.type !== 'Identifier'
    ) {
      return;
    }

    const methodName = `${String(callee.object.name)}.${String(callee.property.name)}`;
    if (!MOCK_MODULE_METHODS.has(methodName)) {
      return;
    }

    const args = node.arguments as unknown[] | undefined;
    const request = getStringArg(args?.[0]);
    if (!request) {
      return;
    }

    const normalized = normalizeMockTarget(request);
    mocked.add(normalized);
    if (request.startsWith('@kbn/')) {
      const [, id] = request.split('/');
      if (id) {
        mocked.add(`@kbn/${id}`);
      }
    }
    if (request.startsWith('@elastic/eui')) {
      mocked.add('@elastic/eui');
    }
  });

  return mocked;
};

/**
 * Stateful barrel analyzer and import flattener powered by `oxc-parser` (`@oxc-parser/binding`).
 */
export class KbnBarrelFlattener {
  private readonly barrelCache = new Map<string, BarrelAnalysis>();
  private readonly leafExportCache = new Map<string, { mtimeMs: number; names: Set<string> }>();
  private readonly mockedPackages = new Set<string>(GLOBAL_MOCKED_BARREL_TARGETS);
  private readonly mockedTargetSubstrings = new Set<string>([
    '/services/react',
    '\\services\\react',
  ]);
  private readonly flattenedDependents = new Map<string, Set<string>>();

  constructor(private readonly pkgMap: Map<string, string> = getKbnPackageMap()) {}

  public markPackageMocked(pkgId: string): string[] {
    if (this.mockedPackages.has(pkgId)) {
      return [];
    }
    this.mockedPackages.add(pkgId);
    const affected: string[] = [];

    for (const [depKey, files] of this.flattenedDependents.entries()) {
      if (depKey === pkgId || depKey.startsWith(`${pkgId}/`)) {
        affected.push(...files);
        this.flattenedDependents.delete(depKey);
      }
    }

    return affected;
  }

  public isPackageMocked(pkgId: string): boolean {
    if (this.mockedPackages.has(pkgId)) {
      return true;
    }
    if (pkgId.startsWith('@kbn/')) {
      const [, id] = pkgId.split('/');
      if (id && this.mockedPackages.has(`@kbn/${id}`)) {
        return true;
      }
    }
    return false;
  }

  private isTargetPathMocked(targetPath: string): boolean {
    for (const sub of this.mockedTargetSubstrings) {
      if (targetPath.includes(sub)) {
        return true;
      }
    }
    return false;
  }

  private getMtime(filePath: string): number | undefined {
    try {
      return Fs.statSync(filePath).mtimeMs;
    } catch {
      return undefined;
    }
  }

  private getExportedRuntimeNames(
    filePath: string,
    depth: number,
    visiting: Set<string>
  ): Map<string, BarrelExportTarget | null> {
    const analysis = this.analyzeBarrel(filePath, depth, visiting);
    if (analysis.isPureBarrel) {
      return analysis.exports;
    }

    const mtimeMs = this.getMtime(filePath);
    if (mtimeMs === undefined) {
      return new Map();
    }

    const cached = this.leafExportCache.get(filePath);
    let names: Set<string>;
    if (cached && cached.mtimeMs === mtimeMs) {
      names = cached.names;
    } else {
      names = new Set<string>();
      try {
        const content = Fs.readFileSync(filePath, 'utf8');
        const parsed = parseSync(filePath, content, { sourceType: 'module' });
        if (parsed.errors.length === 0) {
          for (const exp of parsed.module.staticExports) {
            for (const entry of exp.entries) {
              if (entry.isType) {
                continue;
              }
              if (entry.exportName.kind === 'Name' && entry.exportName.name) {
                names.add(entry.exportName.name);
              }
            }
          }
        }
      } catch {
        // Unreadable leaf module; leave empty so caller does not flatten through it.
      }
      this.leafExportCache.set(filePath, { mtimeMs, names });
    }

    const result = new Map<string, BarrelExportTarget | null>();
    for (const name of names) {
      result.set(name, { targetPath: filePath, exportName: name, kind: 'named' });
    }
    return result;
  }

  public analyzeBarrel(
    barrelPath: string,
    depth = 0,
    visiting: Set<string> = new Set()
  ): BarrelAnalysis {
    const mtimeMs = this.getMtime(barrelPath) ?? -1;
    const cached = this.barrelCache.get(barrelPath);
    if (cached && cached.mtimeMs === mtimeMs) {
      return cached;
    }

    if (depth > MAX_BARREL_DEPTH || visiting.has(barrelPath) || mtimeMs === -1) {
      return { isPureBarrel: false, mtimeMs, exports: new Map() };
    }

    const ext = Path.extname(barrelPath).toLowerCase();
    if (!SOURCE_EXTENSIONS.has(ext)) {
      const nonPure: BarrelAnalysis = { isPureBarrel: false, mtimeMs, exports: new Map() };
      this.barrelCache.set(barrelPath, nonPure);
      return nonPure;
    }

    let content: string;
    try {
      content = Fs.readFileSync(barrelPath, 'utf8');
    } catch {
      const nonPure: BarrelAnalysis = { isPureBarrel: false, mtimeMs, exports: new Map() };
      this.barrelCache.set(barrelPath, nonPure);
      return nonPure;
    }

    const parsed = parseSync(barrelPath, content, { sourceType: 'module' });
    if (parsed.errors.length > 0) {
      const nonPure: BarrelAnalysis = { isPureBarrel: false, mtimeMs, exports: new Map() };
      this.barrelCache.set(barrelPath, nonPure);
      return nonPure;
    }

    const body = (parsed.program as unknown as AstNode).body as AstNode[] | undefined;
    if (!Array.isArray(body) || body.length === 0 || !body.every(isPureBarrelStatement)) {
      const nonPure: BarrelAnalysis = { isPureBarrel: false, mtimeMs, exports: new Map() };
      this.barrelCache.set(barrelPath, nonPure);
      return nonPure;
    }

    const nextVisiting = new Set(visiting);
    nextVisiting.add(barrelPath);

    const exportsMap = new Map<string, BarrelExportTarget | null>();

    const recordExport = (name: string, target: BarrelExportTarget | null) => {
      if (!exportsMap.has(name)) {
        exportsMap.set(name, target);
        return;
      }
      const existing = exportsMap.get(name);
      if (
        existing &&
        target &&
        existing.targetPath === target.targetPath &&
        existing.exportName === target.exportName &&
        existing.kind === target.kind
      ) {
        return;
      }
      exportsMap.set(name, null);
    };

    for (const exp of parsed.module.staticExports) {
      for (const entry of exp.entries) {
        if (entry.isType || !entry.moduleRequest) {
          continue;
        }

        const resolvedTarget = resolveRelativeOrKbn(
          entry.moduleRequest.value,
          barrelPath,
          this.pkgMap
        );
        if (!resolvedTarget) {
          continue;
        }

        if (entry.importName.kind === 'AllButDefault' && entry.exportName.kind === 'None') {
          const starExports = this.getExportedRuntimeNames(resolvedTarget, depth + 1, nextVisiting);
          for (const [starName, starTarget] of starExports.entries()) {
            recordExport(starName, starTarget);
          }
          continue;
        }

        if (
          entry.importName.kind === 'All' &&
          entry.exportName.kind === 'Name' &&
          entry.exportName.name
        ) {
          recordExport(entry.exportName.name, {
            targetPath: resolvedTarget,
            exportName: '*',
            kind: 'namespace',
          });
          continue;
        }

        if (entry.exportName.kind === 'Name' && entry.exportName.name) {
          const importedName = entry.importName.kind === 'Name' ? entry.importName.name : null;
          if (!importedName) {
            continue;
          }

          const nested = this.analyzeBarrel(resolvedTarget, depth + 1, nextVisiting);
          if (nested.isPureBarrel && nested.exports.has(importedName)) {
            recordExport(entry.exportName.name, nested.exports.get(importedName) ?? null);
          } else {
            recordExport(entry.exportName.name, {
              targetPath: resolvedTarget,
              exportName: importedName,
              kind: importedName === 'default' ? 'default' : 'named',
            });
          }
        }
      }
    }

    const result: BarrelAnalysis = { isPureBarrel: true, mtimeMs, exports: exportsMap };
    this.barrelCache.set(barrelPath, result);
    return result;
  }

  public transformFile(
    code: string,
    filePath: string
  ): {
    code: string;
    map: string;
    newlyInvalidatedModules: string[];
  } | null {
    const hasFlattenableImport = code.includes('@kbn/') || code.includes('@elastic/eui');
    const hasMockCall = MOCK_CALL_RE.test(code);
    if (!hasFlattenableImport && !hasMockCall) {
      return null;
    }

    const parsed = parseSync(filePath, code, { sourceType: 'module' });
    if (parsed.errors.length > 0) {
      return null;
    }

    const program = parsed.program as unknown as AstNode;
    const newlyInvalidatedModules: string[] = [];

    if (hasMockCall) {
      for (const mockedPkg of extractMockedKbnPackages(program)) {
        newlyInvalidatedModules.push(...this.markPackageMocked(mockedPkg));
      }
    }

    if (!hasFlattenableImport) {
      return newlyInvalidatedModules.length > 0 ? { code, map: '', newlyInvalidatedModules } : null;
    }

    const body = program.body as AstNode[] | undefined;
    if (!Array.isArray(body)) {
      return null;
    }

    const magic = new MagicString(code);
    let rewritten = false;

    for (const stmt of body) {
      if (stmt.type !== 'ImportDeclaration' || stmt.importKind === 'type') {
        continue;
      }

      if (
        !isAstNode(stmt.source) ||
        typeof stmt.source.value !== 'string' ||
        typeof stmt.start !== 'number' ||
        typeof stmt.end !== 'number'
      ) {
        continue;
      }

      const barrelKey = getFlattenableBarrelKey(stmt.source.value);
      if (!barrelKey || this.isPackageMocked(barrelKey)) {
        continue;
      }

      const specifiers = stmt.specifiers as AstNode[] | undefined;
      if (!Array.isArray(specifiers) || specifiers.length === 0) {
        continue;
      }

      if (!specifiers.every((spec) => spec.type === 'ImportSpecifier')) {
        continue;
      }

      const valueSpecifiers = specifiers.filter((spec) => spec.importKind !== 'type');
      if (valueSpecifiers.length === 0) {
        continue;
      }

      let barrelPath: string | undefined;
      try {
        barrelPath =
          barrelKey === '@elastic/eui'
            ? resolveEuiTestEnvImport('@elastic/eui')
            : resolveKbnPackageImport(barrelKey, this.pkgMap);
      } catch {
        continue;
      }
      if (!barrelPath) {
        continue;
      }

      const analysis = this.analyzeBarrel(barrelPath);
      if (!analysis.isPureBarrel) {
        continue;
      }

      const groupedNamed = new Map<string, Array<{ imported: string; local: string }>>();
      const directStatements: string[] = [];
      let canFlattenAll = true;

      for (const spec of valueSpecifiers) {
        const importedNode = spec.imported as AstNode | undefined;
        const localNode = spec.local as AstNode | undefined;
        const importedName =
          typeof importedNode?.name === 'string'
            ? importedNode.name
            : typeof localNode?.name === 'string'
              ? localNode.name
              : undefined;
        const localName = typeof localNode?.name === 'string' ? localNode.name : undefined;

        if (!importedName || !localName) {
          canFlattenAll = false;
          break;
        }

        const target = analysis.exports.get(importedName);
        if (!target || this.isTargetPathMocked(target.targetPath)) {
          canFlattenAll = false;
          break;
        }

        if (target.kind === 'namespace') {
          directStatements.push(
            `import * as ${localName} from ${JSON.stringify(target.targetPath)};`
          );
        } else if (target.kind === 'default') {
          directStatements.push(`import ${localName} from ${JSON.stringify(target.targetPath)};`);
        } else {
          const list = groupedNamed.get(target.targetPath) ?? [];
          list.push({ imported: target.exportName, local: localName });
          groupedNamed.set(target.targetPath, list);
        }
      }

      if (!canFlattenAll) {
        continue;
      }

      for (const [targetPath, items] of groupedNamed.entries()) {
        const clause = items
          .map(({ imported, local }) => (imported === local ? local : `${imported} as ${local}`))
          .join(', ');
        directStatements.push(`import { ${clause} } from ${JSON.stringify(targetPath)};`);
      }

      magic.overwrite(stmt.start, stmt.end, directStatements.join('\n'));
      rewritten = true;

      const dependents = this.flattenedDependents.get(barrelKey) ?? new Set<string>();
      dependents.add(filePath);
      this.flattenedDependents.set(barrelKey, dependents);
    }

    if (!rewritten) {
      return newlyInvalidatedModules.length > 0 ? { code, map: '', newlyInvalidatedModules } : null;
    }

    return {
      code: magic.toString(),
      map: magic.generateMap({ hires: true, source: filePath, includeContent: true }).toString(),
      newlyInvalidatedModules,
    };
  }
}

/**
 * Vite plugin performing mock-aware Oxc barrel flattening over Kibana's `@kbn/*` entry barrels
 * (including `{public,server,common}` sub-entries) and `@elastic/eui/test-env`.
 */
export const kbnBarrelFlattenPlugin = (): Plugin => {
  const flattener = new KbnBarrelFlattener();
  let viteServer: ViteDevServer | undefined;

  return {
    name: 'kbn:barrel-flatten',
    enforce: 'pre',

    configureServer(server) {
      viteServer = server;
    },

    transform(code, id) {
      if (process.env.KBN_VITEST_BARREL_FLATTEN === 'false') {
        return null;
      }

      if (id.startsWith('\0') || id.includes('/node_modules/') || id.includes('\\node_modules\\')) {
        return null;
      }

      const [cleanId] = splitQuery(id);
      const ext = Path.extname(cleanId).toLowerCase();
      if (!SOURCE_EXTENSIONS.has(ext)) {
        return null;
      }

      const result = flattener.transformFile(code, cleanId);
      if (!result) {
        return null;
      }

      if (viteServer && result.newlyInvalidatedModules.length > 0) {
        for (const depId of result.newlyInvalidatedModules) {
          const mod = viteServer.moduleGraph.getModuleById(depId);
          if (mod) {
            viteServer.moduleGraph.invalidateModule(mod);
          }
        }
      }

      if (!result.map) {
        return null;
      }

      return {
        code: result.code,
        map: JSON.parse(result.map),
      };
    },
  };
};
