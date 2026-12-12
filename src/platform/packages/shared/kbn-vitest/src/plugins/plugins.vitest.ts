/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'node:fs';
import Os from 'node:os';
import Path from 'node:path';

import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '@kbn/repo-info';

import { createVitestNodeConfig } from '../create_vitest_node_config';
import {
  getFlattenableBarrelKey,
  KbnBarrelFlattener,
  kbnAssetsPlugin,
  kbnResolverPlugin,
  resolveEuiTestEnvImport,
  resolveKbnPackageImport,
  transformKbnSyntax,
} from '.';

describe('@kbn/vitest core Vite plugins', () => {
  describe('createVitestNodeConfig', () => {
    it('supports top-level isolate shorthand and Node 24 externalized node_modules', () => {
      const config = createVitestNodeConfig(__dirname, { isolate: false });
      expect(config.test?.isolate).toBe(false);
      expect(config.test?.pool).toBe('forks');
      expect(config.test?.globals).toBe(false);
      expect(config.test?.environment).toBe('node');
      expect(config.test?.server?.deps?.external).toBeDefined();
    });
  });

  describe('kbnResolverPlugin', () => {
    it('resolves @kbn/* packages via package-map.json', () => {
      const resolved = resolveKbnPackageImport('@kbn/repo-info');
      expect(resolved).toBeDefined();
      expect(resolved?.startsWith(REPO_ROOT)).toBe(true);
      expect(Fs.existsSync(resolved!)).toBe(true);
    });

    it('remaps @elastic/eui to @elastic/eui/test-env and monaco-editor to editor.api.js', () => {
      const euiResolved = resolveEuiTestEnvImport('@elastic/eui');
      expect(euiResolved).toContain('@elastic/eui/test-env');

      const plugin = kbnResolverPlugin();
      const resolveId = plugin.resolveId as (source: string) => string | null;
      const monacoResolved = resolveId('monaco-editor');
      expect(monacoResolved).toMatch(/monaco-editor\/esm\/vs\/editor\/editor\.api\.js$/);
    });

    it('mocks elastic-apm-node with a Vitest mock agent', async () => {
      const plugin = kbnResolverPlugin();
      const resolveId = plugin.resolveId as (source: string) => string | null;
      const mockPath = resolveId('elastic-apm-node');
      expect(mockPath).toMatch(/apm_agent_mock\.ts$/);
      const { default: apm } = await import(mockPath!);
      expect(apm.isStarted()).toBe(false);
      expect(apm.getServiceName()).toBe('mock-service');
      expect(apm.start()).toBe(apm);
    });
  });

  describe('kbnAssetsPlugin', () => {
    it('returns virtual stubs for styles, css modules, media, ?asUrl, and editor workers', () => {
      const plugin = kbnAssetsPlugin();
      const resolveId = plugin.resolveId as (source: string) => string | null;
      const load = plugin.load as (id: string) => string | { code: string } | null;

      const cssModId = resolveId('./foo.module.scss');
      expect(cssModId).toContain('css-module:');
      expect(load(cssModId!)).toContain('new Proxy');

      const styleId = resolveId('./bar.css');
      expect(styleId).toContain('style:');
      expect(load(styleId!)).toContain('export default {}');

      const pngId = resolveId('./logo.png');
      expect(pngId).toContain('file:');
      expect(load(pngId!)).toContain('test-file-stub');

      const urlId = resolveId('./something.json?asUrl');
      expect(urlId).toContain('file:');

      const workerId = resolveId('./json.editor.worker');
      expect(workerId).toContain('worker:');
      expect(load(workerId!)).toContain('class WorkerMock');
    });

    it('loads .peggy, .text, and .yaml files as ES modules', () => {
      const tempDir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'kbn-vitest-assets-'));
      try {
        const plugin = kbnAssetsPlugin();
        const load = plugin.load as (id: string) => { code: string } | null;

        const textPath = Path.join(tempDir, 'sample.text');
        Fs.writeFileSync(textPath, 'hello dot-text\n', 'utf8');
        const textOut = load(textPath);
        expect(textOut?.code).toContain('export default "hello dot-text\\n"');

        const yamlPath = Path.join(tempDir, 'sample.yaml');
        Fs.writeFileSync(yamlPath, 'key: value\n', 'utf8');
        const yamlOut = load(yamlPath);
        expect(yamlOut?.code).toContain('export default "key: value\\n"');

        const peggyPath = Path.join(tempDir, 'sample.peggy');
        Fs.writeFileSync(peggyPath, 'start = "ok"\n', 'utf8');
        const peggyOut = load(peggyPath);
        expect(peggyOut?.code).toContain('export');
      } finally {
        Fs.rmSync(tempDir, { recursive: true, force: true });
      }
    });
  });

  describe('kbnSyntaxTransformsPlugin', () => {
    it('inlines computed TypeScript enum string values', () => {
      const input = `
const PREFIX = 'kbn';
const MAP = { key: 'value' };
export enum Sample {
  A = PREFIX,
  B = MAP.key,
  C = \`\${PREFIX}_suffix\`,
}
`;
      const result = transformKbnSyntax(input, '/tmp/sample.ts');
      expect(result).not.toBeNull();
      expect(result?.code).toContain('A = "kbn"');
      expect(result?.code).toContain('B = "value"');
      expect(result?.code).toContain('C = "kbn_suffix"');
    });

    it('expands @kbn/lazy-object macro calls', () => {
      const input = `
import { lazyObject } from '@kbn/lazy-object';
const alpha = 1;
export const bag = lazyObject({ alpha, beta: compute() });
`;
      const result = transformKbnSyntax(input, '/tmp/lazy.ts');
      expect(result).not.toBeNull();
      expect(result?.code).toContain('createLazyObjectFromAnnotations');
      expect(result?.code).toContain('annotateLazy(() => (alpha))');
      expect(result?.code).toContain('annotateLazy(() => (compute()))');
    });

    it('selectively compiles legacy decoratorMetadata only when decorators are present', () => {
      const plain = 'export const x = 42;\n';
      expect(transformKbnSyntax(plain, '/tmp/plain.ts')).toBeNull();

      const decorated = `
function dec(): ClassDecorator { return () => {}; }
@dec()
export class Service {
  constructor(public readonly name: string) {}
}
`;
      const result = transformKbnSyntax(decorated, '/tmp/decorated.ts');
      expect(result).not.toBeNull();
      expect(result?.code).toContain('design:paramtypes');
    });
  });

  describe('kbnBarrelFlattenPlugin', () => {
    it('recognizes root @kbn/*, sub-entry {public,server,common}, and @elastic/eui barrels', () => {
      expect(getFlattenableBarrelKey('@kbn/std')).toBe('@kbn/std');
      expect(getFlattenableBarrelKey('@kbn/core/server')).toBe('@kbn/core/server');
      expect(getFlattenableBarrelKey('@kbn/core/public')).toBe('@kbn/core/public');
      expect(getFlattenableBarrelKey('@kbn/core/common')).toBe('@kbn/core/common');
      expect(getFlattenableBarrelKey('@kbn/core/deep/path')).toBeUndefined();
      expect(getFlattenableBarrelKey('@elastic/eui')).toBe('@elastic/eui');
    });

    it('flattens pure @kbn/* barrels, excludes global mocks, and invalidates on vi.mock', () => {
      const tempRoot = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'kbn-vitest-barrel-'));
      try {
        const pkgDir = Path.join(tempRoot, 'pkg');
        Fs.mkdirSync(Path.join(pkgDir, 'server'), { recursive: true });
        const leafPath = Path.join(pkgDir, 'leaf.ts');
        const barrelPath = Path.join(pkgDir, 'index.ts');
        const serverLeaf = Path.join(pkgDir, 'server', 'svc.ts');
        const serverBarrel = Path.join(pkgDir, 'server', 'index.ts');
        Fs.writeFileSync(leafPath, 'export const helper = () => 1;\n', 'utf8');
        Fs.writeFileSync(barrelPath, "export { helper } from './leaf';\n", 'utf8');
        Fs.writeFileSync(serverLeaf, 'export const svc = () => 2;\n', 'utf8');
        Fs.writeFileSync(serverBarrel, "export { svc } from './svc';\n", 'utf8');

        const pkgMap = new Map<string, string>([
          ['@kbn/fake-pkg', Path.relative(REPO_ROOT, pkgDir)],
        ]);
        const flattener = new KbnBarrelFlattener(pkgMap);

        expect(flattener.isPackageMocked('moment-timezone')).toBe(true);
        expect(flattener.isPackageMocked('elastic-apm-node')).toBe(true);

        const consumerCode =
          "import { helper } from '@kbn/fake-pkg';\nimport { svc } from '@kbn/fake-pkg/server';\nexport const x = helper() + svc();\n";
        const transformed = flattener.transformFile(consumerCode, '/tmp/consumer.ts');
        expect(transformed).not.toBeNull();
        expect(transformed?.code).toContain(leafPath);
        expect(transformed?.code).toContain(serverLeaf);

        const testCode = `
import { vi } from 'vitest';
vi.mock('@kbn/fake-pkg', () => ({ helper: () => 2 }));
import { helper } from '@kbn/fake-pkg';
export const y = helper();
`;
        const mockedResult = flattener.transformFile(testCode, '/tmp/consumer.test.ts');
        expect(mockedResult?.newlyInvalidatedModules).toContain('/tmp/consumer.ts');
        expect(flattener.isPackageMocked('@kbn/fake-pkg')).toBe(true);
        expect(flattener.isPackageMocked('@kbn/fake-pkg/server')).toBe(true);
        expect(flattener.transformFile(consumerCode, '/tmp/consumer.ts')).toBeNull();
      } finally {
        Fs.rmSync(tempRoot, { recursive: true, force: true });
      }
    });
  });
});
