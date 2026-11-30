/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Rstest benchmark: Jest's module registry semantics for mocks, as a patch of Rstest's mock runtime
// (@rstest/core 0.12.6 `dist/mockRuntimeCode.js`, emitted into the runtime chunk: rstest-runtime.js
// for node configs, rstest-runtime.mjs for jsdom ones). The fix belongs upstream
// (https://github.com/web-infra-dev/rstest/issues/2201); until then the emitted runtime is rewritten,
// and a runtime that misses an anchor fails the build, so an Rstest upgrade fails loudly.
// BENCH_NO_JEST_LIKE_MOCKS=1 turns it off.
import type { RsbuildPlugin, Rspack } from '@rsbuild/core';

const NAME = 'bench:jest-like-mocks';
const RUNTIME_ANCHOR = 'const evaluateOriginalModule = (id)=>{';
const PATCHED_MARKER = '/* bench:jest-like-mocks */';
// Automocks swap this binding for an empty cache, so it must be a reassignable `var`.
const MODULE_CACHE_DECLARATION = 'var __webpack_module_cache__ = {};';

interface Rewrite {
  from: string;
  to: string;
}

const REWRITES: readonly Rewrite[] = [
  {
    // Jest keeps an original module (requireActual, importActual, `{ spy: true }`) in its own
    // registry, so modules first loaded while it evaluates import the mock. Rstest evaluated it into
    // `__webpack_module_cache__[id]`, binding them to the original for good. Run the original factory
    // into a module object of its own; a requireActual of it while it evaluates gets the partial
    // exports, like Jest.
    //
    // Automocks (`{ mock: true }`) follow jest-runtime's _generateMock: the original is evaluated
    // once per id against an empty module cache and requireActual state, where the id itself is an
    // empty placeholder (a cycle back to it gets an empty mock), then the real ones are put back.
    // Only its exports survive, as the template the mock is generated from. In the shared cache,
    // modules importing the automocked id bound to the original, and import cycles re-entered
    // half-evaluated modules. Without the per-id template cache, nested automocks re-evaluate
    // without bound (out of memory); without the placeholder, the cycle back reads TDZ getters.
    //
    // `partialExports` serves requireActual of a module still evaluating, where Jest's partial
    // CommonJS exports read undefined. Rspack's export getters throw instead: a TDZ ReferenceError for
    // a local binding, a TypeError for a re-export whose import isn't assigned yet.
    from: `const evaluateOriginalModule = (id)=>{
    if (hasOwn(__webpack_require__.rstest_original_modules, id)) return __webpack_require__.rstest_original_modules[id];
    if (hasOwn(__webpack_require__.rstest_original_module_values, id)) return __webpack_require__.rstest_original_module_values[id];
    const factory = __webpack_require__.rstest_original_module_factories[id];
    if (!factory) return;
    const mockedFactory = __webpack_modules__[id];
    const mockedCacheEntry = __webpack_module_cache__[id];
    delete __webpack_module_cache__[id];
    __webpack_modules__[id] = factory;
    try {
        const originalModule = __webpack_require__(id);
        __webpack_require__.rstest_original_module_values[id] = originalModule;
        return originalModule;
    } finally{
        __webpack_modules__[id] = mockedFactory;
        delete __webpack_module_cache__[id];
        if (mockedCacheEntry) __webpack_module_cache__[id] = mockedCacheEntry;
    }
};
`,
    to: `${PATCHED_MARKER}
let actualsInProgress = {};
let factoryDepth = 0;
let isolatingModules = false;
const automockTemplates = {};
__webpack_require__.rstest_isolate_modules = (callback)=>{
    if (isolatingModules) throw new Error('isolateModules cannot be nested');
    const moduleCache = __webpack_module_cache__;
    const originalModules = __webpack_require__.rstest_original_modules;
    const originalValues = __webpack_require__.rstest_original_module_values;
    const inProgress = actualsInProgress;
    __webpack_module_cache__ = Object.fromEntries(Object.keys(__webpack_require__.rstest_original_module_factories)
        .filter((id)=>hasOwn(moduleCache, id) && __webpack_modules__[id] !== __webpack_require__.rstest_original_module_factories[id])
        .map((id)=>[id, moduleCache[id]]));
    __webpack_require__.rstest_original_modules = {};
    __webpack_require__.rstest_original_module_values = {};
    actualsInProgress = {};
    isolatingModules = true;
    try {
        callback();
    } finally{
        __webpack_module_cache__ = moduleCache;
        __webpack_require__.rstest_original_modules = originalModules;
        __webpack_require__.rstest_original_module_values = originalValues;
        actualsInProgress = inProgress;
        isolatingModules = false;
    }
    return globalThis.RSTEST_API?.rstest;
};
const evaluateOriginalModule = (id)=>{
    if (hasOwn(__webpack_require__.rstest_original_modules, id)) return __webpack_require__.rstest_original_modules[id];
    if (hasOwn(__webpack_require__.rstest_original_module_values, id)) return __webpack_require__.rstest_original_module_values[id];
    if (hasOwn(actualsInProgress, id)) return actualsInProgress[id].exports;
    const factory = __webpack_require__.rstest_original_module_factories[id];
    if (!factory) return;
    const inProgress = actualsInProgress;
    const module = inProgress[id] = {
        id,
        loaded: false,
        exports: {}
    };
    try {
        factory.call(module.exports, module, module.exports, __webpack_require__);
    } finally{
        delete inProgress[id];
    }
    module.loaded = true;
    return __webpack_require__.rstest_original_module_values[id] = module.exports;
};
const evaluateOriginalModuleIsolated = (id)=>{
    if (hasOwn(__webpack_require__.rstest_original_modules, id)) return __webpack_require__.rstest_original_modules[id];
    if (hasOwn(__webpack_require__.rstest_original_module_values, id)) return __webpack_require__.rstest_original_module_values[id];
    if (hasOwn(automockTemplates, id)) return automockTemplates[id];
    const factory = __webpack_require__.rstest_original_module_factories[id];
    if (!factory) return;
    const placeholder = {};
    __webpack_require__.r(placeholder);
    automockTemplates[id] = placeholder;
    const module = {
        id,
        loaded: false,
        exports: {}
    };
    const moduleCache = __webpack_module_cache__;
    const originalValues = __webpack_require__.rstest_original_module_values;
    const inProgress = actualsInProgress;
    __webpack_module_cache__ = {
        [id]: {
            exports: placeholder
        }
    };
    __webpack_require__.rstest_original_module_values = {};
    actualsInProgress = {
        [id]: module
    };
    try {
        factory.call(module.exports, module, module.exports, __webpack_require__);
    } catch (error) {
        delete automockTemplates[id];
        throw error;
    } finally{
        __webpack_module_cache__ = moduleCache;
        __webpack_require__.rstest_original_module_values = originalValues;
        actualsInProgress = inProgress;
    }
    module.loaded = true;
    return automockTemplates[id] = module.exports;
};
const partialExports = (exports)=>null === exports || 'object' != typeof exports || isPromise(exports) ? exports : new Proxy(exports, {
        get (target, key) {
            try {
                return Reflect.get(target, key);
            } catch  {
                return;
            }
        }
    });
`,
  },
  {
    // A factory may return a primitive (`jest.mock('icon.svg', () => 'icon.svg')`); Jest makes it
    // the module, i.e. the default import. Rstest ran `'default' in <primitive>`, a TypeError.
    from: `const defineExportsWithCjsInterop = (moduleObj, __webpack_exports__)=>{
    __webpack_require__.r(__webpack_exports__);
`,
    to: `const defineExportsWithCjsInterop = (moduleObj, __webpack_exports__)=>{
    __webpack_require__.r(__webpack_exports__);
    if (null === moduleObj || 'object' != typeof moduleObj && 'function' != typeof moduleObj) {
        __webpack_require__.d(__webpack_exports__, {
            default: ()=>moduleObj
        });
        return;
    }
`,
  },
  {
    // Inside a re-entered factory (see below) the module whose evaluation re-entered it is still
    // evaluating, so requireActual hands out the TDZ-safe view there, and for any original still
    // evaluating.
    from: `    return actualModule;
};
__webpack_require__.rstest_import_actual = `,
    to: `    return factoryDepth > 1 || hasOwn(actualsInProgress, id) ? partialExports(actualModule) : actualModule;
};
__webpack_require__.rstest_import_actual = `,
  },
  {
    from: `                    originalModule = evaluateOriginalModule(id);
`,
    to: `                    originalModule = isMock ? evaluateOriginalModuleIsolated(id) : evaluateOriginalModule(id);
`,
  },
  {
    // Jest stores a factory's result only once the factory returns, so a require of the same id
    // while it runs (typically from a module its requireActual loads) runs the factory again. Rstest
    // returned the cached, still empty exports.
    from: `                const res = modFactory();
`,
    to: `                const cacheEntry = __webpack_module_cache__[id];
                delete __webpack_module_cache__[id];
                let res;
                factoryDepth++;
                try {
                    res = modFactory();
                } finally{
                    factoryDepth--;
                    if (cacheEntry) __webpack_module_cache__[id] = cacheEntry;
                }
`,
  },
];

const occurrences = (text: string, part: string) => text.split(part).length - 1;

const patchMockRuntime = (assetName: string, text: string): string => {
  const fail = (reason: string) => {
    throw new Error(`[${NAME}] ${assetName}: ${reason}; was @rstest/core upgraded?`);
  };
  if (occurrences(text, MODULE_CACHE_DECLARATION) !== 1) fail(`no \`${MODULE_CACHE_DECLARATION}\``);
  return REWRITES.reduce((patched, { from, to }) => {
    const found = occurrences(patched, from);
    if (found !== 1) fail(`found ${found} times, not once: ${from.trim().split('\n')[0]}`);
    return patched.replace(from, () => to);
  }, text);
};

export const jestLikeMocks: RsbuildPlugin = {
  name: NAME,
  setup(api) {
    if (process.env.BENCH_NO_JEST_LIKE_MOCKS) return;
    api.modifyRspackConfig((config) => {
      (config.plugins ??= []).push({
        apply(compiler: Rspack.Compiler) {
          const { Compilation, sources } = compiler.webpack;
          compiler.hooks.thisCompilation.tap(NAME, (compilation) => {
            compilation.hooks.processAssets.tap(
              { name: NAME, stage: Compilation.PROCESS_ASSETS_STAGE_ADDITIONS },
              () => {
                // Runtime modules are emitted into runtime chunks only.
                for (const chunk of compilation.chunks) {
                  if (!chunk.hasRuntime()) continue;
                  for (const name of chunk.files) {
                    if (!/\.m?js$/.test(name)) continue;
                    const text = compilation.getAsset(name)?.source.source().toString() ?? '';
                    if (!text.includes(RUNTIME_ANCHOR) || text.includes(PATCHED_MARKER)) continue;
                    compilation.updateAsset(
                      name,
                      new sources.RawSource(patchMockRuntime(name, text))
                    );
                  }
                }
              }
            );
          });
        },
      });
    });
  },
};
