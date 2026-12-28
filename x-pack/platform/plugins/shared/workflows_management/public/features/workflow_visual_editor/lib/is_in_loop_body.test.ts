/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isInLoopBody } from './is_in_loop_body';

const step = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  type: 'console',
  ...extra,
});

describe('isInLoopBody', () => {
  const steps = [
    step('top'),
    step('each', {
      type: 'foreach',
      steps: [
        step('in_each'),
        step('gate', {
          type: 'if',
          steps: [step('in_if_in_each')],
          else: [step('in_else_in_each')],
        }),
      ],
    }),
    step('again', { type: 'while', steps: [step('in_while')] }),
    step('branching', { type: 'if', steps: [step('in_if')], else: [step('in_else')] }),
  ];

  it.each(['in_each', 'in_if_in_each', 'in_else_in_each', 'in_while', 'gate'])(
    'is true for %s, which runs inside a loop body',
    (name) => {
      expect(isInLoopBody(steps, name)).toBe(true);
    }
  );

  it.each(['top', 'each', 'again', 'branching', 'in_if', 'in_else', 'missing'])(
    'is false for %s',
    (name) => {
      expect(isInLoopBody(steps, name)).toBe(false);
    }
  );

  it('counts the body of the named loop itself when asked, for a step inserted into it', () => {
    expect(isInLoopBody(steps, 'each', { includeOwnBody: true })).toBe(true);
    expect(isInLoopBody(steps, 'again', { includeOwnBody: true })).toBe(true);
    expect(isInLoopBody(steps, 'branching', { includeOwnBody: true })).toBe(false);
    expect(isInLoopBody(steps, 'gate', { includeOwnBody: true })).toBe(true);
  });

  it('is false when there are no steps', () => {
    expect(isInLoopBody(undefined, 'any')).toBe(false);
  });
});
