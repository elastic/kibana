/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment-timezone';
import { describe, expect, it, vi } from 'vitest';

const DISALLOW_ERROR = 'Code generation from strings disallowed for this context';

const getConstructor = (fn: (...args: never[]) => unknown): FunctionConstructor =>
  Object.getPrototypeOf(fn).constructor;

describe('@kbn/vitest Node setup files', () => {
  it('runs the forked worker with --disallow-code-generation-from-strings', () => {
    expect(process.execArgv).toContain('--disallow-code-generation-from-strings');
  });

  it.each([
    [
      'eval()',
      () => {
        const evalFn = Reflect.get(globalThis, 'eval') as (code: string) => unknown;
        return evalFn('1 + 1');
      },
    ],
    [
      'new Function()',
      () => {
        const DynamicFunction = globalThis.Function;
        return new DynamicFunction('return 1 + 1');
      },
    ],
    [
      'Function()',
      () => {
        const DynamicFunction = globalThis.Function;
        return DynamicFunction('return 1 + 1');
      },
    ],
    ['a function constructor', () => (() => {}).constructor('return 1')],
    ['the AsyncFunction constructor', () => getConstructor(async () => {})('return 1')],
    ['the GeneratorFunction constructor', () => getConstructor(function* () {})('return 1')],
  ])('blocks %s at the V8 level', (_label, generate) => {
    expect(generate).toThrow(EvalError);
    expect(generate).toThrow(DISALLOW_ERROR);
  });

  // @vitest/snapshot reads .snap files with new Function() unless patches/@vitest__snapshot@4.1.12.patch
  // is applied, so this test fails immediately if the patch goes missing.
  it('reads existing snapshot files with node:vm while --disallow-code-generation-from-strings is active', () => {
    expect({ snapshot: 'read with node:vm' }).toMatchSnapshot();
  });

  it('sets globalThis.__zod_globalConfig.jitless = true', () => {
    const zodConfig = (globalThis as unknown as Record<string, { jitless?: boolean }>)
      .__zod_globalConfig;
    expect(zodConfig?.jitless).toBe(true);
  });

  it('sets Error.stackTraceLimit to 10', () => {
    expect(Error.stackTraceLimit).toBe(10);
  });

  it('mocks moment-timezone to America/New_York', () => {
    expect(moment.tz.guess()).toBe('America/New_York');
  });

  it('exposes the temporary globalThis.jest = vi runtime bridge', () => {
    const bridge = (globalThis as Record<string, unknown>).jest as typeof vi;
    expect(bridge).toBe(vi);
    const spy = bridge.fn((value: number) => value * 2);
    expect(spy(21)).toBe(42);
    expect(spy).toHaveBeenCalledWith(21);
  });
});
