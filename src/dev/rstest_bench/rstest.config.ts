/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Rstest benchmark: runs one Jest config's test files under Rstest, set with BENCH_CONFIG=<name> from
// configs.txt. run_config.sh writes Jest's view of the config into target/rstest_bench/jest_meta:
// <name>.config.json is Jest's `--showConfig`, <run>.files.txt its `--listTests` for the run
// (BENCH_RUN: the config name, plus `.<i>of<n>` for a shard).
// Kibana's Rspack loaders are TypeScript; register the same require hook the optimizer runs with.
import '@kbn/setup-node-env';
import Fs from 'fs';
import { isBuiltin } from 'module';
import Path from 'path';
import { rspack, type RsbuildPlugin, type Rspack } from '@rsbuild/core';
import { defineConfig, type RstestConfig } from '@rstest/core';
import { toRstestConfig } from '@rstest/adapter-rspack';
import { REPO_ROOT } from '@kbn/repo-info';
import { getSharedModuleRules, getSharedResolveConfig } from '@kbn/rspack-optimizer';
// Jest-like module registry semantics for mocks (isolated automocks/requireActual, factory re-entry).
import { jestLikeMocks } from './jest_like_mocks';

const NAME = process.env.BENCH_CONFIG;
if (!NAME) throw new Error('Set BENCH_CONFIG to a name from configs.txt');
const RUN = process.env.BENCH_RUN ?? NAME;
// Rstest's worker pool. Its default, `forks`, starts a process per test file; `vmForks` reuses
// workers and gives each file a fresh VM context, as Jest does.
const POOL_TYPES = ['forks', 'threads', 'vmForks', 'vmThreads'] as const;
const POOL = process.env.BENCH_POOL as (typeof POOL_TYPES)[number] | undefined;
if (POOL && !POOL_TYPES.includes(POOL)) {
  throw new Error(`BENCH_POOL must be one of ${POOL_TYPES.join(', ')}`);
}
// Generated inputs and outputs: Jest metadata, the emotion plugin build, snapshots, bundles.
const WORK_DIR = Path.join(REPO_ROOT, 'target/rstest_bench');
const META_DIR = Path.join(WORK_DIR, 'jest_meta');
const { configs, globalConfig } = JSON.parse(
  Fs.readFileSync(Path.join(META_DIR, `${NAME}.config.json`), 'utf8')
);
const jest = configs[0];
const files: string[] = Fs.readFileSync(Path.join(META_DIR, `${RUN}.files.txt`), 'utf8')
  .split('\n')
  .filter(Boolean);
const isJsdom = String(jest.testEnvironment).includes('jsdom');

// Common ancestor of the test files, as the project root.
const root = files.reduce((dir, file) => {
  while (!file.startsWith(dir + Path.sep)) dir = Path.dirname(dir);
  return dir;
}, Path.dirname(files[0]));

const KBN_JEST = Path.join(REPO_ROOT, 'src/platform/packages/shared/kbn-jest/src');
const MOCKS = Path.join(KBN_JEST, 'mocks');

// Setup chain: our Jest-compat shims, then the config's own setupFiles + setupFilesAfterEnv as Jest
// runs them, minus the code-generation guard (allow-lists Jest internals by stack trace) and the
// moment-timezone mock (its factory returns the moment function, which Rstest treats as a module
// namespace; setup_pre.ts sets the same default timezone on the real module instead).
const setupFiles = [
  Path.join(__dirname, 'setup_pre.ts'),
  ...[...jest.setupFiles, ...jest.setupFilesAfterEnv].filter(
    (file: string) =>
      !file.endsWith('disallow_code_generation.js') && !file.endsWith('mocks.moment_timezone.js')
  ),
  ...(isJsdom ? [Path.join(__dirname, 'setup_post.js')] : []),
];

// @kbn/jest's resolver and the config's moduleNameMapper, applied to requests before resolution.
const STATIC_FILE_EXT = new Set(
  'jpg|jpeg|png|gif|eot|otf|webp|svg|ttf|woff|woff2|mp4|webm|wav|mp3|m4a|aac|oga'
    .split('|')
    .map((ext) => `.${ext}`)
);
const mappers: Array<[RegExp, string]> = Object.entries(
  Object.fromEntries(jest.moduleNameMapper as Array<[string, string]>)
).map(([pattern, target]) => [new RegExp(pattern), target]);
// Jest applies `<root>/__mocks__/<package>` to that package automatically (no `jest.mock` call);
// Rstest has no such feature. Collect the ones that name a real package.
const rootMocks = new Map<string, string>();
for (const jestRoot of jest.roots as string[]) {
  const mocksDir = Path.join(jestRoot, '__mocks__');
  if (!Fs.existsSync(mocksDir)) continue;
  const entries = Fs.readdirSync(mocksDir).flatMap((entry) =>
    entry.startsWith('@') && Fs.statSync(Path.join(mocksDir, entry)).isDirectory()
      ? Fs.readdirSync(Path.join(mocksDir, entry)).map((sub) => `${entry}/${sub}`)
      : [entry]
  );
  for (const entry of entries) {
    const name = entry.replace(/\.[cm]?[jt]sx?$/, '');
    if (Fs.existsSync(Path.join(REPO_ROOT, 'node_modules', name))) {
      rootMocks.set(name, Path.join(mocksDir, entry));
    }
  }
}

const likeJestResolver = new rspack.NormalModuleReplacementPlugin(/.*/, (resource) => {
  const request = resource.request;
  if (!request || request.includes('!')) return;
  for (const [pattern, target] of mappers) {
    if (pattern.test(request)) {
      resource.request = request.replace(pattern, target);
      return;
    }
  }
  // A root mock, except from within the mock itself, so its `requireActual` gets the real package.
  const rootMock = rootMocks.get(request);
  if (rootMock && !String(resource.contextInfo?.issuer ?? '').startsWith(rootMock)) {
    resource.request = rootMock;
    return;
  }
  if (request.endsWith('?asUrl')) {
    resource.request = Path.join(MOCKS, 'file_mock.js');
    return;
  }
  const bare = request.replace(/\?raw$/, '');
  const ext = Path.extname(bare);
  if (!ext) return;
  if ((ext === '.css' || ext === '.scss') && Path.basename(bare, ext).endsWith('.module')) {
    resource.request = Path.join(MOCKS, 'css_module_mock.js');
  } else if (ext === '.css' || ext === '.less' || ext === '.scss') {
    resource.request = Path.join(MOCKS, 'style_mock.js');
  } else if (STATIC_FILE_EXT.has(ext)) {
    resource.request = Path.join(MOCKS, 'file_mock.js');
  }
});

// Mocks every environment needs.
const nodeAliases = {
  'elastic-apm-node$': Path.join(__dirname, 'apm_agent_mock.cjs'),
  'jest-mock$': Path.join(__dirname, 'jest_mock_shim.cjs'),
  sinon$: Path.join(__dirname, 'sinon_shim.cjs'),
};
// jsdom bundles packages, so also force the entry points @kbn/jest's resolver forces (those installed).
const resolverAliases = {
  ...Object.fromEntries(
    Object.entries({
      axios$: 'axios/dist/node/axios.cjs',
      zod$: 'zod/v4/index.cjs',
      'zod/v4$': 'zod/v4/index.cjs',
      'monaco-editor$': 'monaco-editor/esm/vs/editor/editor.api.js',
      '@launchdarkly/js-sdk-common$': '@launchdarkly/js-sdk-common/dist/cjs/index.cjs',
      'ts-api-utils$': 'ts-api-utils/lib/index.cjs',
      'just-bash$': 'just-bash/dist/bundle/index.cjs',
      'unicorn-magic/node$': 'unicorn-magic/node.js',
      '@harperfast/extended-iterable$': '@harperfast/extended-iterable/dist/index.cjs',
    })
      .map(([key, file]) => [key, Path.join(REPO_ROOT, 'node_modules', file)])
      .filter(([, file]) => Fs.existsSync(file))
  ),
  ...nodeAliases,
};

const kibanaRules = [
  // Peggy grammars, `?raw`, text/YAML assets. Rstest already runs swc, so drop Kibana's swc rules.
  ...getSharedModuleRules(REPO_ROOT, false).filter(
    (rule) => !JSON.stringify(rule).includes('swc-loader')
  ),
  {
    test: /\.[cm]?[jt]sx?$/,
    exclude: /node_modules/,
    enforce: 'pre' as const,
    loader: Path.join(__dirname, 'compat_loader.js'),
    // Packages with a root `__mocks__` entry: Jest uses that mock for a factory-less `jest.mock(pkg)`.
    options: {
      rootMocks: [...rootMocks.keys()],
      automockPackages: !process.env.BENCH_NO_PKG_AUTOMOCK,
    },
  },
];

const emotionPlugin: [string, Record<string, unknown>] = [
  Path.join(WORK_DIR, 'deps/node_modules/@swc/plugin-emotion/swc_plugin_emotion.wasm'),
  { autoLabel: 'dev-only', labelFormat: '[filename]--[local]', sourceMap: true },
];

// Node configs: CommonJS output and synchronous `require` externals, as for the integration tests.
// Rstest emits externals reached by `import` as async dynamic imports otherwise, which makes a
// `require()` of an importing module return a Promise.
const syncBuiltins: RsbuildPlugin = {
  name: 'bench:sync-node-builtins',
  setup(api) {
    api.onBeforeCreateCompiler(({ bundlerConfigs }) => {
      for (const config of bundlerConfigs) {
        config.externals = [
          ({ request }: { request?: string }, callback: (err?: Error, result?: string) => void) =>
            request && isBuiltin(request) ? callback(undefined, `commonjs ${request}`) : callback(),
          ...[config.externals ?? []].flat(),
        ];
      }
    });
  },
};

// Export reads in an import cycle that hasn't finished evaluating: Kibana's Jest transform makes them
// `undefined` (makeExportsReplaceable); Rspack's export getters throw a TDZ ReferenceError. Patch the
// emitted getter helper (`__webpack_require__.d`) to return `undefined` on a ReferenceError.
const GETTER_ANCHOR = 'descriptor[kind] = defs[key];';
const cycleSafeExports: RsbuildPlugin = {
  name: 'bench:cycle-safe-exports',
  setup(api) {
    api.modifyRspackConfig((config) => {
      config.plugins.push({
        apply(compiler: Rspack.Compiler) {
          const { Compilation, sources } = compiler.webpack;
          compiler.hooks.thisCompilation.tap('bench:cycle-safe-exports', (compilation) => {
            compilation.hooks.processAssets.tap(
              {
                name: 'bench:cycle-safe-exports',
                stage: Compilation.PROCESS_ASSETS_STAGE_ADDITIONS,
              },
              (assets) => {
                for (const name of Object.keys(assets)) {
                  if (!/\.m?js$/.test(name)) continue;
                  const text = assets[name].source().toString();
                  if (!text.includes(GETTER_ANCHOR)) continue;
                  compilation.updateAsset(
                    name,
                    new sources.RawSource(
                      text.replace(
                        GETTER_ANCHOR,
                        'descriptor[kind] = kind === "get" ? ((get) => function () { try { return get(); } catch (error) { if (error instanceof ReferenceError) return undefined; throw error; } })(defs[key]) : defs[key];'
                      )
                    )
                  );
                }
              }
            );
          });
        },
      });
    });
  },
};
// Aliased packages (mocks) must be bundled, or the alias never applies.
const packageExternals = (
  { request }: { request?: string },
  callback: (err?: Error, result?: string) => void
) =>
  request !== undefined &&
  /^[@a-z]/i.test(request) &&
  !request.includes('!') &&
  !request.startsWith('@kbn/') &&
  !request.startsWith('@rstest/') &&
  !(`${request}$` in nodeAliases) &&
  !rootMocks.has(request)
    ? callback(undefined, `commonjs ${request}`)
    : callback();

const benchmarkReporters: RstestConfig['reporters'] = process.env.BENCH_JSON_REPORT
  ? ['default', ['json', { outputPath: process.env.BENCH_JSON_REPORT }]]
  : undefined;

const shared = {
  root,
  include: files.map((file) => Path.relative(root, file)),
  globals: true,
  ...(benchmarkReporters ? { reporters: benchmarkReporters } : {}),
  setupFiles,
  testTimeout: globalConfig.testTimeout ?? 5000,
  // Kibana's Jest runner passes --passWithNoTests (a describe without tests isn't an error there).
  passWithNoTests: true,
  pool: { type: POOL, maxWorkers: Number(process.env.BENCH_WORKERS ?? globalConfig.maxWorkers) },
  // BENCH_ISOLATE=false lets the test files a worker runs share its module cache, so each module
  // loads once per worker instead of once per file. Jest always isolates files.
  isolate: process.env.BENCH_ISOLATE !== 'false',
  // Rstest rewrites Jest's .snap headers and keys differently; keep its snapshots out of the repo.
  resolveSnapshotPath: (testPath: string, ext: string) =>
    Path.join(WORK_DIR, 'snaps', NAME, Path.relative(REPO_ROOT, testPath) + ext),
  snapshotFormat: { escapeString: true, printBasicPrototype: true },
  output: { distPath: { root: Path.join(WORK_DIR, 'dist', RUN) } },
  source: { decorators: { version: 'legacy' as const } },
};
// Jest's swc config targets es2022, so class fields are defined even when uninitialised; Rsbuild's
// legacy decorators default to `useDefineForClassFields: false`.
const swcClassFields = { useDefineForClassFields: true };
// BENCH_NO_CYCLE_SAFE turns the export-getter patch off (for bisecting).
const benchPlugins = [
  syncBuiltins,
  ...(process.env.BENCH_NO_CYCLE_SAFE ? [] : [cycleSafeExports]),
  jestLikeMocks,
];

export default isJsdom
  ? defineConfig({
      ...shared,
      testEnvironment: { name: 'jsdom', options: { url: 'http://localhost/' } },
      // Our own conditions stop Rstest adding `browser`, which picked browser builds (e.g. @aws-sdk).
      resolve: { conditionNames: ['...'] },
      plugins: benchPlugins,
      extends: toRstestConfig({
        rspackConfig: {
          resolve: getSharedResolveConfig(REPO_ROOT),
          module: { rules: kibanaRules },
          plugins: [likeJestResolver],
        },
        modifyRspackConfig: (config) => {
          const alias = config.resolve?.alias as Record<string, unknown>;
          for (const key of Object.keys(alias)) {
            if (key.startsWith('@elastic/eui')) delete alias[key];
          }
          // EUI's test-env build, as @kbn/jest's resolver uses; it has no icon SVGs, so fall back to lib/.
          alias['@elastic/eui$'] = '@elastic/eui/test-env';
          alias['@elastic/eui/lib'] = [
            '@elastic/eui/test-env',
            Path.join(REPO_ROOT, 'node_modules/@elastic/eui/lib'),
          ];
          Object.assign(alias, resolverAliases, {
            // One copy each: CJS and ESM builds loaded side by side break context/style sheets.
            'react-router$': Path.join(REPO_ROOT, 'node_modules/react-router/esm/react-router.js'),
            'react-router-dom$': Path.join(
              REPO_ROOT,
              'node_modules/react-router-dom/esm/react-router-dom.js'
            ),
            'styled-components$': Path.join(
              REPO_ROOT,
              'node_modules/styled-components/dist/styled-components.cjs.js'
            ),
          });
          // Like Jest: `main` before `module`, so `import` and `require` of a package resolve to the
          // same build (two copies of react-redux / @testing-library/dom broke contexts and config).
          config.resolve = { ...config.resolve, mainFields: ['main', 'module'] };
          // Jest's `import()` is a synchronous require; a separate chunk per dynamic import made
          // `React.lazy` content arrive after tests asserted.
          config.module = {
            ...config.module,
            parser: {
              ...config.module?.parser,
              javascript: { ...config.module?.parser?.javascript, dynamicImportMode: 'eager' },
            },
          };
          return config;
        },
      }),
      output: {
        ...shared.output,
        // d3 v3 reads `this.document` in sloppy mode; i18n-iso-countries builds require paths at runtime.
        externals: { 'i18n-iso-countries': 'commonjs i18n-iso-countries', d3: 'commonjs d3' },
      },
      tools: {
        swc: {
          jsc: {
            transform: {
              react: { runtime: 'automatic', importSource: '@emotion/react' },
              ...swcClassFields,
            },
            experimental: { plugins: [emotionPlugin] },
          },
        },
      },
    })
  : defineConfig({
      ...shared,
      testEnvironment: 'node',
      plugins: benchPlugins,
      output: { ...shared.output, module: false, externals: [packageExternals] },
      tools: {
        swc: { jsc: { transform: swcClassFields } },
        rspack: {
          // Node's `require` already picks the CommonJS entry points @kbn/jest's resolver forces.
          resolve: { alias: nodeAliases },
          module: { rules: kibanaRules },
          plugins: [likeJestResolver],
        },
      },
    });
