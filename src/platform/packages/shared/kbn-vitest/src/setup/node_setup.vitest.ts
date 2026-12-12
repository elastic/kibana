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

describe('@kbn/vitest Node setup files', () => {
  it('blocks eval() via disallow_code_generation', () => {
    const evalFn = Reflect.get(globalThis, 'eval') as (code: string) => unknown;
    expect(() => evalFn('1 + 1')).toThrow(EvalError);
    expect(() => evalFn('1 + 1')).toThrow(DISALLOW_ERROR);
  });

  it('blocks new Function() and Function() calls', () => {
    const DynamicFunction = globalThis.Function;
    expect(() => new DynamicFunction('return 1 + 1')).toThrow(EvalError);
    expect(() => DynamicFunction('return 1 + 1')).toThrow(DISALLOW_ERROR);
    expect(() => new DynamicFunction('kbnUnsafeEvalTest', 'return true;')).toThrow(EvalError);
  });

  it('preserves Function.prototype for instanceof checks', () => {
    const sample = () => {};
    expect(sample instanceof Function).toBe(true);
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
