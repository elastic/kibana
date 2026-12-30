/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_FUNNEL_COUNT_BY, DEFAULT_FUNNEL_WINDOW } from '../../../common/funnels';
import { funnelRouteParams } from './params';

const step = (id: string, key: string) => ({
  id,
  matches: [{ step: { type: 'page', key }, mode: 'is' }],
});

const parse = (body: object) =>
  funnelRouteParams.safeParse({
    path: { serviceName: 'shop' },
    query: { start: '2026-12-17T00:00:00.000Z', end: '2026-12-18T00:00:00.000Z' },
    body,
  });

describe('the funnel route params', () => {
  it('counts users across sessions, in a day from the first step, by default', () => {
    const result = parse({ steps: [step('a', '/a'), step('b', '/b')] });

    expect(result.success).toBe(true);
    expect(result.success && result.data.body).toMatchObject({
      countBy: DEFAULT_FUNNEL_COUNT_BY,
      scope: 'acrossSessions',
      window: DEFAULT_FUNNEL_WINDOW,
    });
  });

  it.each([
    ['one step', { steps: [step('a', '/a')] }, /2 to 10 steps/],
    ['eleven steps', { steps: Array.from({ length: 11 }, (_, i) => step(`s${i}`, `/${i}`)) }, /./],
    [
      'a mode that is not built',
      {
        steps: [
          { id: 'a', matches: [{ step: { type: 'page', key: '/a' }, mode: 'contains' }] },
          step('b', '/b'),
        ],
      },
      /contains/,
    ],
    [
      'an attribute that is not the application’s',
      {
        steps: [step('a', '/a'), step('b', '/b')],
        countBy: { type: 'attribute', field: 'user.email' },
      },
      /not an attribute/,
    ],
    [
      'a window over 90 days',
      {
        steps: [step('a', '/a'), step('b', '/b')],
        window: { value: 91, unit: 'days', anchor: 'firstStep' },
      },
      /90 days/,
    ],
    [
      'a held-constant attribute',
      { steps: [step('a', '/a'), step('b', '/b')], holdConstant: 'checkout' },
      /constant/,
    ],
  ])('refuses %s', (_name, body, message) => {
    const result = parse(body);

    expect(result.success).toBe(false);
    expect(JSON.stringify(!result.success && result.error.issues)).toMatch(message);
  });

  it('bounds the text of a request', () => {
    expect(parse({ steps: [step('a', 'x'.repeat(1025)), step('b', '/b')] }).success).toBe(false);
    expect(parse({ steps: [step('x'.repeat(65), '/a'), step('b', '/b')] }).success).toBe(false);
    expect(parse({ steps: [step('a', ''), step('b', '/b')] }).success).toBe(false);
  });

  it('wants the time range', () => {
    expect(
      funnelRouteParams.safeParse({
        path: { serviceName: 'shop' },
        query: {},
        body: { steps: [step('a', '/a'), step('b', '/b')] },
      }).success
    ).toBe(false);
  });
});
