/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { createRequire } from 'module';
import numeral from '@elastic/numeral';
import path from 'path';
import { LRUCache } from 'lru-cache';
import type { Logger } from '@kbn/logging';

import { YaraMetaKeyOfInterest } from '@kbn/security-solution-endpoint-common';
import type {
  YaraCompiledRule,
  YaraCompiledRuleMeta,
  YaraDiagnostic,
  YaraValidateResult,
} from './types';
import { YaraEngineUnavailableError } from './errors';

let logger: Logger | undefined;

/**
 * Matches the packer's ES `max_result_window` ceiling (~10k items per type per OS).
 */
export const YARA_VALIDATE_RESULT_CACHE_MAX = 10_000;

/** Byte cap so worst-case compiled results cannot pin unbounded JS heap. */
const YARA_VALIDATE_RESULT_CACHE_MAX_SIZE_BYTES = 32 * 1024 * 1024;

/** The compile is synchronous: a validate slower than this blocks the event loop noticeably, so it is logged as a warning. */
const YARA_SLOW_VALIDATE_WARN_THRESHOLD_MS = 1_000;

const createYaraValidateResultCache = (max: number): LRUCache<string, YaraValidateResult> =>
  new LRUCache<string, YaraValidateResult>({
    max,
    maxSize: YARA_VALIDATE_RESULT_CACHE_MAX_SIZE_BYTES,
    sizeCalculation: (result) => Buffer.byteLength(JSON.stringify(result), 'utf8'),
  });

/**
 * Process-local LRU of compile results keyed by SHA-256 of the source string.
 * Compile errors are cached; WASM traps and internal errors are not.
 */
let validateResultCache = createYaraValidateResultCache(YARA_VALIDATE_RESULT_CACHE_MAX);

const hashYaraSource = (source: string): string =>
  createHash('sha256').update(source, 'utf8').digest('hex');

/** @internal Rebuilds the process-local validate cache. For tests. */
export const clearYaraValidateCache = (max: number = YARA_VALIDATE_RESULT_CACHE_MAX): void => {
  validateResultCache = createYaraValidateResultCache(max);
};

/**
 * Sets the process-wide logger used by the libyara WASM wrapper.
 * Call once at Endpoint service start. Pass `undefined` to clear.
 * Rule source text must never be logged.
 */
export const setYaraLogger = (nextLogger: Logger | undefined): void => {
  logger = nextLogger;
};

/**
 * Compile-check a YARA rule source string with classic libyara (WASM).
 * Lazy-inits the WASM module once per process; frees per-call allocations.
 * Reloads the module if a WASM trap leaves it unusable.
 * LRU-caches successful parses and compile errors by SHA-256 of the source
 * (up to 10,000 entries); WASM traps and internal errors are not cached.
 * Each call returns a deep copy so caller mutations do not change the cached result.
 * Engine failures throw `YaraEngineUnavailableError` (not cached).
 */
export const validateYaraRule = async (source: string): Promise<YaraValidateResult> => {
  const cacheKey = hashYaraSource(source);
  const cached = validateResultCache.get(cacheKey);
  if (cached !== undefined) {
    logger?.trace(
      () =>
        `YARA validate cache hit: sourceSha256=${cacheKey}, sourceByteLength=${Buffer.byteLength(
          source,
          'utf8'
        )}. [Cache: ${validateResultCache.size} entries, ${numeral(
          validateResultCache.calculatedSize
        ).format('0.[00] b')}]`
    );
    return cloneYaraValidateResult(cached);
  }

  try {
    const result = await compileYaraRule(source, cacheKey);
    validateResultCache.set(cacheKey, result);
    return cloneYaraValidateResult(result);
  } catch (error) {
    if (error instanceof YaraEngineUnavailableError) {
      throw error;
    }
    throw new YaraEngineUnavailableError(
      error instanceof Error ? error.message : 'libyara engine failed during validate',
      error
    );
  }
};

const cloneYaraValidateResult = (result: YaraValidateResult): YaraValidateResult =>
  structuredClone(result);

async function compileYaraRule(source: string, sourceSha256: string): Promise<YaraValidateResult> {
  const mod = await loadYaraValidateModule();
  const started = performance.now();

  /**
   * WASM heap address of the C string returned by `validate_yara`.
   *
   * In Emscripten this is not a JS object: `ptr` is an integer byte offset into
   * the module's linear memory (a large ArrayBuffer). C `malloc` returns such
   * an offset; `0` is C's NULL (allocation failed — nothing to free).
   * `UTF8ToString(ptr)` copies the bytes at that offset into a JS string;
   * `validate_yara_free` must then release the allocation.
   */
  let ptr = 0;

  try {
    ptr = mod.ccall<number>('validate_yara', 'number', ['string'], [source]);
    if (ptr === 0) {
      // calloc/malloc failure in WASM. Not a trap — the module remains usable.
      throw new Error('libyara WASM validate_yara returned null (allocation failed)');
    }
    const json = mod.UTF8ToString(ptr);
    const result = parseResult(json);
    const durationMs = Math.round(performance.now() - started);
    const outcome = result.errorCount > 0 ? 'compile_error' : 'success';

    logger?.debug(
      () =>
        `YARA validate completed: outcome=${outcome}, errorCount=${
          result.errorCount
        }, warningCount=${result.warningCount}, ruleCount=${
          result.rules.length
        }, durationMs=${durationMs}, sourceByteLength=${Buffer.byteLength(source, 'utf8')}`
    );

    if (durationMs > YARA_SLOW_VALIDATE_WARN_THRESHOLD_MS) {
      logger?.warn(
        `Slow YARA validate blocked the event loop for ${durationMs}ms (threshold: ${YARA_SLOW_VALIDATE_WARN_THRESHOLD_MS}ms): outcome=${outcome}, ruleCount=${
          result.rules.length
        }, sourceByteLength=${Buffer.byteLength(source, 'utf8')}, sourceSha256=${sourceSha256}`
      );
    }

    return result;
  } catch (error) {
    // WASM traps (signature mismatch, OOB, abort) can leave linear memory /
    // the function table unusable for the rest of the process. Drop the
    // singleton so the next call instantiates a fresh module.
    if (isWasmTrap(error)) {
      modulePromise = undefined;
      logger?.error('libyara WASM trap during validate; module will be reloaded on next call');
    }
    logger?.error(error);
    throw error;
  } finally {
    if (ptr !== 0) {
      try {
        mod.ccall('validate_yara_free', null, ['number'], [ptr]);
      } catch (freeError) {
        if (isWasmTrap(freeError)) {
          modulePromise = undefined;
          logger?.error(
            'libyara WASM trap during validate_yara_free; module will be reloaded on next call'
          );
        }
        logger?.error(freeError);
      }
    }
  }
}

/**
 * Returns the pinned libyara engine version string from the WASM module
 * (e.g. `"4.3.2"`). See `wasm/dist/ENGINE.md`.
 * Engine failures throw `YaraEngineUnavailableError`.
 */
export const getYaraEngineVersion = async (): Promise<string> => {
  try {
    const mod = await loadYaraValidateModule();
    try {
      return mod.ccall<string>('yara_engine_version', 'string', [], []);
    } catch (error) {
      if (isWasmTrap(error)) {
        modulePromise = undefined;
        logger?.error(
          'libyara WASM trap during yara_engine_version; module will be reloaded on next call'
        );
      }
      logger?.error(error);
      throw error;
    }
  } catch (error) {
    if (error instanceof YaraEngineUnavailableError) {
      throw error;
    }
    throw new YaraEngineUnavailableError(
      error instanceof Error ? error.message : 'libyara engine failed during yara_engine_version',
      error
    );
  }
};

/**
 * Emscripten MODULARIZE=1 factory shape for our compile-only wrapper.
 * Generated JS lives next to this package under wasm/dist/.
 */
interface YaraValidateModule {
  /**
   * Calls a compiled C function from JavaScript by name.
   * See https://emscripten.org/docs/api_reference/preamble.js.html#ccall
   *
   * @param ident - C function name (e.g. `'validate_yara'`)
   * @param returnType - `'number'`, `'string'`, or `null` for void
   * @param argTypes - type of each argument (`'number'` or `'string'`)
   * @param args - argument values as native JavaScript values
   */
  ccall: <T>(ident: string, returnType: string | null, argTypes: string[], args: unknown[]) => T;
  /**
   * Given a pointer `ptr` to a null-terminated UTF-8 C string in WASM linear
   * memory, returns a copy of that string as a JavaScript `string`.
   * See https://emscripten.org/docs/api_reference/preamble.js.html#UTF8ToString
   *
   * @param ptr - integer byte offset into WASM memory (the C `char*` address),
   *   not a JavaScript object
   */
  UTF8ToString: (ptr: number) => string;
}

type CreateYaraValidateModule = (opts?: {
  locateFile?: (file: string) => string;
}) => Promise<YaraValidateModule>;

let modulePromise: Promise<YaraValidateModule> | undefined;

/**
 * Checks if the error is a WASM trap, which means the WASM module is unusable for the rest of the process.
 */
const isWasmTrap = (error: unknown): boolean =>
  error instanceof WebAssembly.RuntimeError ||
  (error instanceof Error &&
    (/memory access out of bounds|function signature mismatch|Aborted\(/i.test(error.message) ||
      error.name === 'RuntimeError'));

/** @internal Exported so tests can stub WASM `ccall` on the loaded module. */
export const loadYaraValidateModule = async (): Promise<YaraValidateModule> => {
  if (!modulePromise) {
    modulePromise = (async () => {
      const started = performance.now();
      // Emscripten emits CJS; load it with createRequire. __filename/__dirname are
      // fine here — Kibana server code is Babel-transpiled to CJS at runtime.
      const require = createRequire(__filename);
      const distDir = path.join(__dirname, 'wasm', 'dist');
      const factory = require(path.join(distDir, 'validate_yara.js')) as CreateYaraValidateModule;

      const mod = await factory({
        locateFile: (file: string) => path.join(distDir, file),
      });
      const libyaraVersion = mod.ccall<string>('yara_engine_version', 'string', [], []);
      const loadDurationMs = Math.round(performance.now() - started);

      logger?.info(
        `libyara WASM module loaded (version ${libyaraVersion}, loadDurationMs=${loadDurationMs})`
      );

      return mod;
    })().catch((err) => {
      modulePromise = undefined;
      logger?.error(err);
      throw err;
    });
  }

  return modulePromise;
};

const isYaraMetaKeyOfInterest = (value: string): value is YaraMetaKeyOfInterest =>
  Object.values(YaraMetaKeyOfInterest).includes(value as YaraMetaKeyOfInterest);

const parseOptionalString = (value: string | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined;

const parseDuplicateMeta = (value: string[] | undefined): YaraMetaKeyOfInterest[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(isYaraMetaKeyOfInterest);
};

const parseCompiledRule = (item: {
  identifier?: string;
  meta?: { os?: string; arch?: string; scan_type?: string };
  duplicateMeta?: string[];
}): YaraCompiledRule => {
  const meta: YaraCompiledRuleMeta = {};
  const os = parseOptionalString(item.meta?.os);
  const arch = parseOptionalString(item.meta?.arch);
  const scanType = parseOptionalString(item.meta?.scan_type);

  if (os !== undefined) {
    meta.os = os;
  }
  if (arch !== undefined) {
    meta.arch = arch;
  }
  if (scanType !== undefined) {
    meta.scan_type = scanType;
  }

  return {
    identifier: item.identifier ?? '',
    meta,
    duplicateMeta: parseDuplicateMeta(item.duplicateMeta),
  };
};

const parseResult = (json: string): YaraValidateResult => {
  const parsed = JSON.parse(json) as {
    errors?: Array<{ severity?: string; message?: string; line?: number }>;
    warnings?: Array<{ severity?: string; message?: string; line?: number }>;
    rules?: Array<{
      identifier?: string;
      meta?: { os?: string; arch?: string; scan_type?: string };
      duplicateMeta?: string[];
    }>;
    errorCount?: number;
    warningCount?: number;
  };

  const toDiagnostic = (
    item: { severity?: string; message?: string; line?: number },
    fallback: YaraDiagnostic['severity']
  ): YaraDiagnostic => ({
    severity: item.severity === 'warning' ? 'warning' : fallback,
    message: item.message ?? 'Unknown YARA diagnostic',
    line: typeof item.line === 'number' ? item.line : 0,
  });

  const errors = (parsed.errors ?? []).map((e) => toDiagnostic(e, 'error'));
  const warnings = (parsed.warnings ?? []).map((w) => toDiagnostic(w, 'warning'));

  return {
    errors,
    warnings,
    errorCount: typeof parsed.errorCount === 'number' ? parsed.errorCount : errors.length,
    warningCount: typeof parsed.warningCount === 'number' ? parsed.warningCount : warnings.length,
    rules: (parsed.rules ?? []).map(parseCompiledRule),
  };
};
