/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

describe('Jest-compatible window code-generation guard', () => {
  it('blocks code generation through window.eval', () => {
    const evaluate = Reflect.get(window, 'eval') as (source: string) => number;
    expect(() => evaluate('1+1')).toThrow(EvalError);
  });

  it('blocks code generation through window.Function', () => {
    const createFunction = Reflect.get(window, 'Function') as FunctionConstructor;
    expect(() => createFunction('return 1+1')).toThrow(EvalError);
    expect(() => new createFunction('return 1+1')).toThrow(EvalError);
  });

  it('keeps the CSP probe blocked through both global objects', () => {
    for (const context of [window, globalThis]) {
      const createFunction = Reflect.get(context, 'Function') as FunctionConstructor;
      expect(() => createFunction('kbnUnsafeEvalTest', 'return true;')).toThrow(EvalError);
    }
  });
});
