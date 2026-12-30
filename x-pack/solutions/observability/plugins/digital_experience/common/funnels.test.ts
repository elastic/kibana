/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DEFAULT_FUNNEL_WINDOW,
  effectiveFunnelScope,
  funnelDefinitionIssue,
  isFunnelAttributeField,
  type FunnelDefinition,
  type FunnelStepDefinition,
} from './funnels';

const step = (id: string, overrides: Partial<FunnelStepDefinition> = {}): FunnelStepDefinition => ({
  id,
  matches: [{ step: { type: 'page', key: `/${id}` }, mode: 'is' }],
  ...overrides,
});

const funnel = (overrides: Partial<FunnelDefinition> = {}): FunnelDefinition => ({
  steps: [step('cart'), step('pay')],
  countBy: { type: 'user' },
  scope: 'acrossSessions',
  window: DEFAULT_FUNNEL_WINDOW,
  ...overrides,
});

describe('funnelDefinitionIssue', () => {
  it('takes a funnel of required steps with one match each', () => {
    expect(funnelDefinitionIssue(funnel())).toBeUndefined();
    expect(
      funnelDefinitionIssue(
        funnel({
          steps: [
            step('a', {
              matches: [{ step: { type: 'click', key: '#buy*' }, mode: 'wildcard' }],
              conditions: [
                { field: 'attributes.elastic.attributes.plan', operator: 'is', value: 'pro' },
                { field: 'attributes.elastic.user.attributes.age', operator: 'gt', value: 18 },
                { field: 'attributes.elastic.attributes.vip', operator: 'exists' },
              ],
            }),
            step('b'),
          ],
        })
      )
    ).toBeUndefined();
  });

  it('wants 2 to 10 steps with ids of their own', () => {
    expect(funnelDefinitionIssue(funnel({ steps: [step('a')] }))).toMatch(/2 to 10 steps/);
    expect(
      funnelDefinitionIssue(funnel({ steps: Array.from({ length: 11 }, (_, i) => step(`s${i}`)) }))
    ).toMatch(/2 to 10 steps/);
    expect(funnelDefinitionIssue(funnel({ steps: [step('a'), step('a')] }))).toMatch(/ids/);
  });

  it.each([
    [
      'alternatives',
      step('a', {
        matches: [
          { step: { type: 'page', key: '/a' }, mode: 'is' },
          { step: { type: 'page', key: '/b' }, mode: 'is' },
        ],
      }),
      /exactly one match/,
    ],
    [
      'a match mode that is not built',
      step('a', { matches: [{ step: { type: 'page', key: '/a' }, mode: 'startsWith' }] }),
      /startsWith/,
    ],
    ['an optional step', step('a', { state: 'optional' }), /only required steps/],
    ['a disabled step', step('a', { state: 'disabled' }), /only required steps/],
    ['repeats', step('a', { occurrence: { atLeast: 2 } }), /repeats or exclusions/],
    [
      'exclusions',
      step('a', { excludes: [{ step: { type: 'page', key: '/x' }, mode: 'is' }] }),
      /repeats or exclusions/,
    ],
    [
      'a condition on a field that is not an attribute of the application',
      step('a', { conditions: [{ field: 'user.email', operator: 'is', value: 'x' }] }),
      /not an attribute/,
    ],
    [
      'a condition without its value',
      step('a', {
        conditions: [{ field: 'attributes.elastic.attributes.plan', operator: 'is' }],
      }),
      /wrong value/,
    ],
    [
      'a number condition on a text',
      step('a', {
        conditions: [
          { field: 'attributes.elastic.attributes.plan', operator: 'gt', value: 'many' },
        ],
      }),
      /wrong value/,
    ],
  ])('refuses %s', (_name, refused, issue) => {
    expect(funnelDefinitionIssue(funnel({ steps: [refused, step('b')] }))).toMatch(issue);
  });

  it('refuses a count by an attribute that is not the application’s own', () => {
    expect(
      funnelDefinitionIssue(funnel({ countBy: { type: 'attribute', field: 'user.email' } }))
    ).toMatch(/not an attribute/);
    expect(
      funnelDefinitionIssue(
        funnel({
          countBy: { type: 'attribute', field: 'attributes.elastic.attributes.account' },
        })
      )
    ).toBeUndefined();
  });

  it('bounds the window to 90 days, in any unit', () => {
    const windowOf = (value: number, unit: 'minutes' | 'hours' | 'days') =>
      funnelDefinitionIssue(funnel({ window: { value, unit, anchor: 'firstStep' } }));

    expect(windowOf(90, 'days')).toBeUndefined();
    expect(windowOf(2160, 'hours')).toBeUndefined();
    expect(windowOf(129_600, 'minutes')).toBeUndefined();
    expect(windowOf(91, 'days')).toMatch(/90 days/);
    expect(windowOf(2161, 'hours')).toMatch(/90 days/);
    expect(windowOf(0, 'days')).toMatch(/90 days/);
  });

  it('refuses what is reserved: any order and a held-constant attribute', () => {
    expect(funnelDefinitionIssue(funnel({ order: 'ordered' }))).toBeUndefined();
    expect(funnelDefinitionIssue(funnel({ order: 'anyOrder' }))).toMatch(/ordered/);
    expect(funnelDefinitionIssue(funnel({ holdConstant: 'checkout_id' }))).toMatch(/constant/);
  });
});

describe('effectiveFunnelScope', () => {
  it('is the scope, but within a session when counting sessions', () => {
    expect(effectiveFunnelScope(funnel({ scope: 'acrossSessions' }))).toBe('acrossSessions');
    expect(
      effectiveFunnelScope(funnel({ scope: 'acrossSessions', countBy: { type: 'session' } }))
    ).toBe('withinSession');
  });
});

describe('isFunnelAttributeField', () => {
  it.each([
    ['attributes.elastic.attributes.plan', true],
    ['attributes.elastic.user.attributes.brand-name', true],
    ['attributes.elastic.attributes.a.b', true],
    ['attributes.elastic.attributes.', false],
    ['attributes.elastic.attributes.bad key', false],
    ['attributes.elastic.attributes.`x`', false],
    ['attributes.session.id', false],
    ['resource.attributes.elastic.attributes.plan', false],
  ])('%p is %p', (field, expected) => {
    expect(isFunnelAttributeField(field)).toBe(expected);
  });
});
