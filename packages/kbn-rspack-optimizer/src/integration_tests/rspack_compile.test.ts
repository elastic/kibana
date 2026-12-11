/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'path';
import Fs from 'fs';
import { execFileSync } from 'child_process';
import { runInNewContext } from 'vm';

import { REPO_ROOT } from '@kbn/repo-info';

import {
  createSingleCompileConfig,
  type SingleCompileConfigOptions,
} from '../config/create_single_compile_config';
import { COMPILE_RESULT_FILENAME, type CompileWorkerResult } from './compile_worker';

/**
 * Real compilations run in a forked plain-Node worker process. Under Jest,
 * the natively-loaded (pure ESM) @rspack/core lives in a different vm realm
 * than the test file, so Rspack's `instanceof RegExp` config normalization
 * fails on the Jest-realm RegExp conditions in our module rules and silently
 * miscompiles (see compile_worker.ts). Keeping the compile in a plain Node
 * process preserves production-realistic module semantics.
 */
const COMPILE_WORKER_PATH = Path.resolve(__dirname, 'compile_worker.ts');

function compileInWorker(options: {
  pluginDir: string;
  pluginId: string;
  outputDir: string;
  dist: boolean;
  dllManifestPath: string;
}): CompileWorkerResult {
  try {
    execFileSync(
      process.execPath,
      [
        '-r',
        '@kbn/swc-register/install',
        COMPILE_WORKER_PATH,
        JSON.stringify({ repoRoot: REPO_ROOT, ...options }),
      ],
      { encoding: 'utf-8', timeout: 110_000, maxBuffer: 32 * 1024 * 1024 }
    );
  } catch (e) {
    // The worker exits non-zero only on unexpected harness failures. If it
    // still wrote the result file, prefer it — it carries the real error.
    if (!Fs.existsSync(Path.join(options.outputDir, COMPILE_RESULT_FILENAME))) {
      throw e;
    }
  }

  const resultPath = Path.join(options.outputDir, COMPILE_RESULT_FILENAME);
  return JSON.parse(Fs.readFileSync(resultPath, 'utf-8'));
}

/**
 * Create a minimal fixture plugin inside a temporary directory.
 * The plugin has a `kibana.jsonc` manifest and a `public/index.ts` entry.
 */
function createFixturePlugin(tmpDir: string): { pluginDir: string; pluginId: string } {
  const pluginId = 'testFixturePlugin';
  const pluginDir = Path.join(tmpDir, 'test_fixture_plugin');

  Fs.mkdirSync(Path.join(pluginDir, 'public'), { recursive: true });

  Fs.writeFileSync(
    Path.join(pluginDir, 'kibana.jsonc'),
    JSON.stringify({
      type: 'plugin',
      id: '@kbn/test-fixture-plugin',
      owner: { name: 'test', githubTeam: 'test' },
      plugin: {
        id: pluginId,
        browser: true,
      },
    })
  );

  Fs.writeFileSync(
    Path.join(pluginDir, 'public', 'index.ts'),
    [
      `export const plugin = () => ({ setup: () => {}, start: () => {} });`,
      `export const MY_CONSTANT = 42;`,
      `export const SomeComponent = () => 'hello';`,
    ].join('\n') + '\n'
  );

  return { pluginDir, pluginId };
}

function createEmotionFixturePlugin(tmpDir: string): { pluginDir: string; pluginId: string } {
  const pluginId = 'emotionFixturePlugin';
  const pluginDir = Path.join(tmpDir, 'emotion_fixture_plugin');

  Fs.mkdirSync(Path.join(pluginDir, 'public'), { recursive: true });

  Fs.writeFileSync(
    Path.join(pluginDir, 'kibana.jsonc'),
    JSON.stringify({
      type: 'plugin',
      id: '@kbn/emotion-fixture-plugin',
      owner: { name: 'test', githubTeam: 'test' },
      plugin: {
        id: pluginId,
        browser: true,
      },
    })
  );

  Fs.writeFileSync(
    Path.join(pluginDir, 'public', 'index.ts'),
    [
      `import styled from '@emotion/styled';`,
      ``,
      'const Parent = styled.div`color: red;`;',
      'export const Child = styled.div`${Parent}:hover & { color: blue; }`;',
      `export const plugin = () => ({ setup: () => {}, start: () => {} });`,
    ].join('\n') + '\n'
  );

  return { pluginDir, pluginId };
}

/**
 * Fixture whose browser code imports an in-repo plugin and which also ships a
 * `common` target declared via `extraPublicDirs`. `requiredPlugins` controls
 * whether the cross-plugin import is declared in the manifest.
 */
function createDependentFixturePlugin(
  tmpDir: string,
  { requiredPlugins }: { requiredPlugins: string[] }
): { pluginDir: string; pluginId: string } {
  const pluginId = 'dependentFixturePlugin';
  const pluginDir = Path.join(tmpDir, 'dependent_fixture_plugin');

  Fs.mkdirSync(Path.join(pluginDir, 'public'), { recursive: true });
  Fs.mkdirSync(Path.join(pluginDir, 'common'), { recursive: true });

  Fs.writeFileSync(
    Path.join(pluginDir, 'kibana.jsonc'),
    JSON.stringify({
      type: 'plugin',
      id: '@kbn/dependent-fixture-plugin',
      owner: { name: 'test', githubTeam: 'test' },
      plugin: {
        id: pluginId,
        browser: true,
        requiredPlugins,
        extraPublicDirs: ['common'],
      },
    })
  );

  Fs.writeFileSync(Path.join(pluginDir, 'common', 'index.ts'), `export const SHARED = 'shared';\n`);

  Fs.writeFileSync(
    Path.join(pluginDir, 'public', 'index.ts'),
    [
      `import { NavigationPublicPlugin } from '@kbn/navigation-plugin/public';`,
      `export const plugin = () => ({ setup: () => NavigationPublicPlugin, start: () => {} });`,
    ].join('\n') + '\n'
  );

  return { pluginDir, pluginId };
}

/**
 * Fixture whose entry loads a module only through a dynamic `import()` that
 * sits behind a `process.env.NODE_ENV !== 'production'` guard. The guarded
 * module carries a unique marker so the test can tell whether it survived
 * into the emitted assets.
 */
const DEV_ONLY_MARKER = 'KBN_DEV_ONLY_FIXTURE_MARKER_7f3a9c';

function createDevOnlyImportFixturePlugin(tmpDir: string): { pluginDir: string; pluginId: string } {
  const pluginId = 'devOnlyImportFixturePlugin';
  const pluginDir = Path.join(tmpDir, 'dev_only_import_fixture_plugin');

  Fs.mkdirSync(Path.join(pluginDir, 'public'), { recursive: true });

  Fs.writeFileSync(
    Path.join(pluginDir, 'kibana.jsonc'),
    JSON.stringify({
      type: 'plugin',
      id: '@kbn/dev-only-import-fixture-plugin',
      owner: { name: 'test', githubTeam: 'test' },
      plugin: {
        id: pluginId,
        browser: true,
      },
    })
  );

  Fs.writeFileSync(
    Path.join(pluginDir, 'public', 'dev_only.ts'),
    [
      `export function register() {`,
      `  (globalThis as any).__devOnlyFixture = '${DEV_ONLY_MARKER}';`,
      `}`,
    ].join('\n') + '\n'
  );

  Fs.writeFileSync(
    Path.join(pluginDir, 'public', 'index.ts'),
    [
      `if (process.env.NODE_ENV !== 'production') {`,
      `  import('./dev_only').then((m) => m.register());`,
      `}`,
      `export const plugin = () => ({ setup: () => {}, start: () => {} });`,
    ].join('\n') + '\n'
  );

  return { pluginDir, pluginId };
}

describe('rspack compile integration', () => {
  let suiteTmpDir: string;
  let dllManifestPath: string;

  beforeAll(() => {
    const tmpRoot = Path.join(REPO_ROOT, 'target', 'kbn-rspack-integration');
    Fs.mkdirSync(tmpRoot, { recursive: true });
    suiteTmpDir = Fs.mkdtempSync(Path.join(tmpRoot, 'suite-'));
    dllManifestPath = Path.join(suiteTmpDir, 'test-dll-manifest.json');
    Fs.writeFileSync(
      dllManifestPath,
      JSON.stringify({ name: '__kbnSharedDeps_npm__', content: {} })
    );
  });

  afterAll(() => {
    Fs.rmSync(suiteTmpDir, { recursive: true, force: true });
  });

  describe('createSingleCompileConfig', () => {
    it('produces a valid rspack config with entry, output, plugins, and module rules', async () => {
      const options: SingleCompileConfigOptions = {
        repoRoot: REPO_ROOT,
        dist: false,
        watch: false,
        cache: false,
        examples: false,
        testPlugins: false,
        dllManifestPath,
      };

      const { config, bundleCount } = await createSingleCompileConfig(options);

      expect(bundleCount).toBeGreaterThan(1);
      expect(config.name).toBe('kibana');
      expect(config.mode).toBe('development');
      expect(config.entry).toBeDefined();
      expect((config.entry as Record<string, unknown>).kibana).toBeDefined();

      expect(config.output).toBeDefined();
      expect(config.output!.path).toContain('target/public/bundles');
      expect(config.output!.filename).toBe('[name].bundle.js');

      expect(config.module).toBeDefined();
      expect(config.module!.rules).toBeDefined();
      expect(Array.isArray(config.module!.rules)).toBe(true);
      expect(config.module!.rules!.length).toBeGreaterThan(0);

      expect(config.plugins).toBeDefined();
      expect(Array.isArray(config.plugins)).toBe(true);
      expect(config.plugins!.length).toBeGreaterThan(0);

      expect(config.resolve).toBeDefined();
      expect(config.resolve!.fallback).toBeDefined();

      expect(config.optimization).toBeDefined();
      expect(config.optimization!.splitChunks).toBeDefined();
    });

    it('sets production mode and minimizer when dist is true', async () => {
      const { config } = await createSingleCompileConfig({
        repoRoot: REPO_ROOT,
        dist: true,
        watch: false,
        cache: false,
        examples: false,
        testPlugins: false,
        dllManifestPath,
      });

      expect(config.mode).toBe('production');
      expect(config.devtool).toBe(false);
      expect(config.optimization!.minimize).toBe(true);
      expect(config.optimization!.minimizer).toBeDefined();
      expect(config.optimization!.minimizer!.length).toBeGreaterThan(0);
    });
  });

  describe('createExternalPluginConfig + compile', () => {
    let tmpDir: string;

    beforeEach(() => {
      tmpDir = Fs.mkdtempSync(Path.join(suiteTmpDir, 'test-'));
    });

    afterEach(() => {
      Fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('compiles a minimal fixture plugin and emits output bundle', () => {
      const { pluginDir, pluginId } = createFixturePlugin(tmpDir);
      const outputDir = Path.join(tmpDir, 'output');

      const result = compileInWorker({
        pluginDir,
        pluginId,
        outputDir,
        dist: false,
        dllManifestPath,
      });

      expect(result.errors).toEqual([]);
      expect(result.success).toBe(true);

      const outputFiles = Fs.readdirSync(outputDir).filter(
        (f) => !f.startsWith('.') && f.endsWith('.js')
      );
      expect(outputFiles.length).toBeGreaterThanOrEqual(1);

      const mainBundle = outputFiles.find((f) => f.includes(pluginId));
      expect(mainBundle).toBeDefined();

      const bundleContent = Fs.readFileSync(Path.join(outputDir, mainBundle!), 'utf-8');
      expect(bundleContent.length).toBeGreaterThan(0);

      // Verify plugin exports are preserved (regression guard for export preservation).
      // All named exports must survive bundling because external plugins consume them
      // at runtime via __kbnBundles__.get().
      expect(bundleContent).toContain('__kbnBundles__');
      expect(bundleContent).toContain(`plugin/${pluginId}`);
      expect(bundleContent).toMatch(/plugin/);
      expect(bundleContent).toMatch(/MY_CONSTANT/);
      expect(bundleContent).toMatch(/SomeComponent/);
    }, 120_000);

    it('emits the RTL plugin as a module that MapLibre can load under Kibana CSP', () => {
      const { pluginDir, pluginId } = createFixturePlugin(tmpDir);
      const outputDir = Path.join(tmpDir, 'output');

      Fs.writeFileSync(
        Path.join(pluginDir, 'public', 'index.ts'),
        [
          "import rtlPluginUrl from '@mapbox/mapbox-gl-rtl-text/mapbox-gl-rtl-text.min.js?asUrl';",
          'export const plugin = () => ({ setup: () => {}, start: () => {} });',
          'export { rtlPluginUrl };',
        ].join('\n')
      );

      const result = compileInWorker({
        pluginDir,
        pluginId,
        outputDir,
        dist: false,
        dllManifestPath,
      });

      expect(result.errors).toEqual([]);
      expect(result.success).toBe(true);

      const assetDir = Path.join(outputDir, 'maplibre-gl');
      const rtlAssets = Fs.readdirSync(assetDir).filter((name) =>
        /^mapbox-gl-rtl-text\.min\.[a-f0-9]+\.mjs$/.test(name)
      );
      expect(rtlAssets).toHaveLength(1);
      expect(Fs.readFileSync(Path.join(assetDir, rtlAssets[0]))).toEqual(
        Fs.readFileSync(require.resolve('@mapbox/mapbox-gl-rtl-text/mapbox-gl-rtl-text.min.js'))
      );
      expect(Fs.readFileSync(Path.join(outputDir, pluginId + '.plugin.js'), 'utf-8')).toContain(
        rtlAssets[0]
      );
    }, 120_000);

    it.each([
      { dist: false, mode: 'development' },
      { dist: true, mode: 'production' },
    ])(
      'preserves raw CSS imports as source text in $mode mode',
      ({ dist }) => {
        const { pluginDir, pluginId } = createFixturePlugin(tmpDir);
        const outputDir = Path.join(tmpDir, 'output');
        const css = '.animation-probe { animation-duration: 0s !important; }\n';

        Fs.writeFileSync(Path.join(pluginDir, 'public', 'styles.css'), css);
        Fs.writeFileSync(
          Path.join(pluginDir, 'public', 'index.ts'),
          "export { default as rawCss } from './styles.css?raw';\n"
        );

        const result = compileInWorker({ pluginDir, pluginId, outputDir, dist, dllManifestPath });
        expect(result.errors).toEqual([]);
        expect(result.success).toBe(true);

        let rawCss: string | undefined;
        const bundle = Fs.readFileSync(Path.join(outputDir, `${pluginId}.plugin.js`), 'utf-8');
        // a minimal bundle registry lets us read the plugin's exports without starting kibana
        runInNewContext(
          bundle,
          {
            __kbnBundles__: {
              define: (id: string, getExports: () => { rawCss: string }) => {
                if (id === `plugin/${pluginId}/public`) {
                  rawCss = getExports().rawCss;
                }
              },
            },
          },
          { timeout: 1_000 }
        );

        // catch the regression where ?raw returns javascript for injecting styles instead of css
        expect(rawCss).toBe(css);
      },
      120_000
    );

    it('fails when browser code imports a plugin not declared in the manifest', () => {
      const { pluginDir, pluginId } = createDependentFixturePlugin(tmpDir, {
        requiredPlugins: [],
      });
      const outputDir = Path.join(tmpDir, 'output-undeclared');

      const result = compileInWorker({
        pluginDir,
        pluginId,
        outputDir,
        dist: false,
        dllManifestPath,
      });

      expect(result.success).toBe(false);
      expect(result.errors.join('\n')).toContain(
        'import [@kbn/navigation-plugin/public] references a public export of the [navigation] bundle, ' +
          'but that bundle is not in the "requiredPlugins" or "requiredBundles" list in the plugin manifest'
      );
    }, 120_000);

    it('externalizes a declared cross-plugin import and registers extraPublicDirs targets', () => {
      const { pluginDir, pluginId } = createDependentFixturePlugin(tmpDir, {
        requiredPlugins: ['navigation'],
      });
      const outputDir = Path.join(tmpDir, 'output-declared');

      const result = compileInWorker({
        pluginDir,
        pluginId,
        outputDir,
        dist: false,
        dllManifestPath,
      });

      expect(result.errors).toEqual([]);
      expect(result.success).toBe(true);

      const bundleContent = Fs.readFileSync(Path.join(outputDir, `${pluginId}.plugin.js`), 'utf-8');
      expect(bundleContent).toContain(`__kbnBundles__.get('plugin/navigation/public')`);
      expect(bundleContent).toContain(`plugin/${pluginId}/public`);
      expect(bundleContent).toContain(`plugin/${pluginId}/common`);
    }, 120_000);

    it.each([
      { dist: false, mode: 'development' },
      { dist: true, mode: 'production' },
    ])(
      'compiles Emotion component selectors with injected targets in $mode mode',
      ({ dist }) => {
        const { pluginDir, pluginId } = createEmotionFixturePlugin(tmpDir);
        const outputDir = Path.join(tmpDir, dist ? 'output-emotion-dist' : 'output-emotion-dev');

        const result = compileInWorker({
          pluginDir,
          pluginId,
          outputDir,
          dist,
          dllManifestPath,
        });

        if (!result.success) {
          throw new Error(JSON.stringify(result.errors, null, 2));
        }

        const mainBundle = Fs.readdirSync(outputDir).find(
          (f) => f.includes(pluginId) && f.endsWith('.js')
        );
        expect(mainBundle).toBeDefined();

        const bundleContent = Fs.readFileSync(Path.join(outputDir, mainBundle!), 'utf-8');
        const emotionTargets = bundleContent.match(/target:\s*"e[a-z0-9]+"/g) ?? [];
        expect(emotionTargets).toHaveLength(2);
        if (dist) {
          expect(bundleContent).not.toContain('const Parent');
        }
      },
      120_000
    );

    it('compiles a fixture plugin in production mode with minification', () => {
      const { pluginDir, pluginId } = createFixturePlugin(tmpDir);
      const outputDir = Path.join(tmpDir, 'output-dist');

      const result = compileInWorker({
        pluginDir,
        pluginId,
        outputDir,
        dist: true,
        dllManifestPath,
      });

      expect(result.errors).toEqual([]);
      expect(result.success).toBe(true);

      const mainBundle = Fs.readdirSync(outputDir).find(
        (f) => f.includes(pluginId) && f.endsWith('.js')
      );
      expect(mainBundle).toBeDefined();

      const devResult = compileInWorker({
        pluginDir,
        pluginId,
        outputDir: Path.join(tmpDir, 'output-dev'),
        dist: false,
        dllManifestPath,
      });
      expect(devResult.errors).toEqual([]);
      expect(devResult.success).toBe(true);

      // Verify export names survive minification -- they appear as string keys
      // in Rspack's __webpack_exports__ define call (e.g. b.d(D, { MY_CONSTANT: ... }))
      const distContent = Fs.readFileSync(Path.join(outputDir, mainBundle!), 'utf-8');
      expect(distContent).toContain('__kbnBundles__');
      expect(distContent).toMatch(/plugin/);
      expect(distContent).toMatch(/MY_CONSTANT/);
      expect(distContent).toMatch(/SomeComponent/);

      const distSize = Fs.statSync(Path.join(outputDir, mainBundle!)).size;
      const devBundle = Fs.readdirSync(Path.join(tmpDir, 'output-dev')).find(
        (f) => f.includes(pluginId) && f.endsWith('.js')
      );
      expect(devBundle).toBeDefined();
      const devSize = Fs.statSync(Path.join(tmpDir, 'output-dev', devBundle!)).size;

      expect(distSize).toBeLessThan(devSize);
    }, 120_000);
    it('strips a NODE_ENV-guarded dynamic import and its chunk from dist builds only', () => {
      const { pluginDir, pluginId } = createDevOnlyImportFixturePlugin(tmpDir);
      const listJs = (dir: string) =>
        Fs.readdirSync(dir).filter((f) => !f.startsWith('.') && f.endsWith('.js'));
      const readAll = (dir: string) =>
        listJs(dir).map((f) => Fs.readFileSync(Path.join(dir, f), 'utf-8'));

      const devOutputDir = Path.join(tmpDir, 'output-dev-only-dev');
      const devResult = compileInWorker({
        pluginDir,
        pluginId,
        outputDir: devOutputDir,
        dist: false,
        dllManifestPath,
      });
      expect(devResult.errors).toEqual([]);
      expect(devResult.success).toBe(true);

      // Development keeps the guarded module reachable: it is emitted as its
      // own async chunk next to the plugin bundle and the marker is present.
      const devFiles = listJs(devOutputDir);
      expect(devFiles).toContain(`${pluginId}.plugin.js`);
      expect(devFiles.length).toBeGreaterThanOrEqual(2);
      expect(readAll(devOutputDir).join('\n')).toContain(DEV_ONLY_MARKER);
      expect(
        Fs.readFileSync(Path.join(devOutputDir, `${pluginId}.plugin.js`), 'utf-8')
      ).not.toContain(DEV_ONLY_MARKER);

      const distOutputDir = Path.join(tmpDir, 'output-dev-only-dist');
      const distResult = compileInWorker({
        pluginDir,
        pluginId,
        outputDir: distOutputDir,
        dist: true,
        dllManifestPath,
      });
      expect(distResult.errors).toEqual([]);
      expect(distResult.success).toBe(true);

      // Production (`process.env.NODE_ENV === 'production'` via DefinePlugin)
      // drops the guarded `import()` from the module graph: no second chunk is
      // emitted and the marker is absent from every emitted asset.
      expect(listJs(distOutputDir)).toEqual([`${pluginId}.plugin.js`]);
      for (const content of readAll(distOutputDir)) {
        expect(content).not.toContain(DEV_ONLY_MARKER);
      }
    }, 240_000);
  });
});
