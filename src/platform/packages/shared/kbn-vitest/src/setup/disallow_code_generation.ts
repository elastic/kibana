/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Disallow runtime code generation from strings (`eval` and `new Function`) in Vitest unit tests,
 * mirroring the packaged Kibana server's `--disallow-code-generation-from-strings` V8 flag.
 *
 * Exempts Vite's `ModuleRunner` and Vitest internal direct callers so module evaluation, mocking,
 * and snapshotting continue to function, while blocking user and production code calls.
 */

const ERROR_MESSAGE = 'Code generation from strings disallowed for this context';
const CSP_PROBE_MARKER = 'kbnUnsafeEvalTest';
const INSTALLED_MARKER = Symbol.for('kbn.vitest.disallowCodeGenerationInstalled');

const globalRecord = globalThis as Record<PropertyKey, unknown>;

// Zod v4 uses a JIT compiler backed by `new Function()`. Setting `jitless` before Zod schemas
// initialize keeps Zod on its interpreter path regardless of module import order.
const existingZodConfig = (globalRecord.__zod_globalConfig ?? {}) as Record<string, unknown>;
globalRecord.__zod_globalConfig = Object.assign(existingZodConfig, { jitless: true });

// Checked ONLY against the immediate caller frame (the code directly invoking eval/Function),
// because every test executes underneath `@vitest/runner` and `ModuleRunner` on the outer stack.
const ALLOWED_DIRECT_CALLERS: readonly RegExp[] = [
  /vite[\\/]dist[\\/]node[\\/]module-runner/,
  /vite[\\/]module-runner/,
  /\bModuleRunner\b/,
  /\bESModulesEvaluator\b/,
  /[\\/]vitest[\\/]dist[\\/]/,
  /[\\/]@vitest[\\/](?:runner|mocker|spy|snapshot|expect|utils|coverage-v8)[\\/]/,
  /[\\/]tinypool[\\/]/,
  /[\\/]tinyspy[\\/]/,
  /[\\/]chai[\\/]/,
  /^node:/,
];

// Checked across the full caller stack for Kibana dev-only test harnesses that delegate to
// eval-based compilers (e.g. ajv, handlebars parity tests).
const ALLOWED_STACK_CALLERS: readonly RegExp[] = [
  /eslint.*ajv/,
  /i18n_eui_mapping.*\.test/,
  /kbn-handlebars.*test/,
  /kbn-rspack-optimizer.*hmr_client\.test/,
];

const isCspProbe = (args: unknown[]): boolean => args.length > 0 && args[0] === CSP_PROBE_MARKER;

const formatCallSites = (_error: Error, callSites: NodeJS.CallSite[]): string =>
  callSites.join('\n');

const isCallerAllowed = (): boolean => {
  const { prepareStackTrace, stackTraceLimit } = Error;
  Error.prepareStackTrace = formatCallSites;
  Error.stackTraceLimit = 100;
  const stack = new Error().stack ?? '';
  Error.prepareStackTrace = prepareStackTrace;
  Error.stackTraceLimit = stackTraceLimit;

  // Frame 0 is `isCallerAllowed`, frame 1 is our `eval`/`Function` trap; frame 2 is the caller.
  const frames = stack.split('\n').slice(2);
  const directFrame = frames[0] ?? '';
  if (ALLOWED_DIRECT_CALLERS.some((pattern) => pattern.test(directFrame))) {
    return true;
  }

  const callerStack = frames.join('\n');
  return ALLOWED_STACK_CALLERS.some((pattern) => pattern.test(callerStack));
};

if (!globalRecord[INSTALLED_MARKER]) {
  globalRecord[INSTALLED_MARKER] = true;

  const originalEval = Reflect.get(globalThis, 'eval') as (...args: unknown[]) => unknown;
  Reflect.set(globalThis, 'eval', function disallowedEval(this: unknown, ...args: unknown[]) {
    if (isCallerAllowed()) {
      return Reflect.apply(originalEval, this, args);
    }
    throw new EvalError(ERROR_MESSAGE);
  });

  const OriginalFunction = globalThis.Function;
  const FunctionProxy = new Proxy(OriginalFunction, {
    apply(target, thisArg, args: unknown[]) {
      if (!isCspProbe(args) && isCallerAllowed()) {
        return Reflect.apply(target, thisArg, args);
      }
      throw new EvalError(ERROR_MESSAGE);
    },
    construct(target, args: unknown[], newTarget) {
      if (!isCspProbe(args) && isCallerAllowed()) {
        return Reflect.construct(target, args, newTarget);
      }
      throw new EvalError(ERROR_MESSAGE);
    },
  });

  Object.defineProperty(FunctionProxy, 'prototype', {
    value: OriginalFunction.prototype,
    writable: false,
  });

  globalThis.Function = FunctionProxy;
}
