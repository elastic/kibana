/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DEFAULT_FUNNEL_WINDOW,
  type FunnelDefinition,
  type FunnelStepDefinition,
} from '../../../common/funnels';
import { LOCAL_INDICES } from '../../../common/indices';
import { sessionSlice } from '../../../common/analysis/sampling';
import { funnelColumn, funnelIdentityColumn, funnelProbeQuery, funnelQuery } from './funnel_query';

const step = (
  id: string,
  type: 'page' | 'click' | 'action',
  key: string,
  overrides: Partial<FunnelStepDefinition> = {}
): FunnelStepDefinition => ({
  id,
  matches: [{ step: { type, key }, mode: 'is' }],
  ...overrides,
});

const funnel = (overrides: Partial<FunnelDefinition> = {}): FunnelDefinition => ({
  steps: [
    step('cart', 'page', '/cart'),
    step('buy', 'click', '#buy'),
    step('paid', 'action', 'paid'),
  ],
  countBy: { type: 'user' },
  scope: 'acrossSessions',
  window: DEFAULT_FUNNEL_WINDOW,
  ...overrides,
});

const queryOf = (definition: FunnelDefinition, filters = {}) =>
  funnelQuery({ serviceName: 'shop', indices: LOCAL_INDICES, definition, filters })
    .toRequest()
    .query.replace(/\s+/g, ' ');

describe('funnelQuery steps', () => {
  it('reads the application’s events that can be a step, by their stored fields', () => {
    const query = queryOf(funnel());

    expect(query).toContain('resource.attributes.service.name == "shop"');
    expect(query).toContain('attributes.session.id IS NOT NULL');
    expect(query).toContain(
      '((event_name IN ("browser.navigation")) OR event_name == "browser.user_action.click" AND attributes.browser.css_selector == "#buy" OR event_name == "action.paid")'
    );
    expect(query).toMatch(/SET unmapped_fields\s*=\s*"nullify"/i);
  });

  it('marks the events of each step, a page by its route and a click by its selector', () => {
    const query = queryOf(funnel());

    expect(query).toContain('m1 = ((event_name IN ("browser.navigation")) AND page == "/cart")');
    expect(query).toContain(
      'm2 = (event_name == "browser.user_action.click" AND attributes.browser.css_selector == "#buy")'
    );
    expect(query).toContain('m3 = event_name == "action.paid"');
    expect(query).toContain('page_route = TRIM(TO_STRING(attributes.url.template))');
  });

  it('does not parse URLs when no step is a page', () => {
    const query = queryOf(funnel({ steps: [step('a', 'click', '#a'), step('b', 'action', 'b')] }));

    expect(query).not.toContain('page_route');
    expect(query).not.toContain('browser.navigation');
  });

  it('matches a pattern with LIKE for a wildcard step of each type', () => {
    const query = queryOf(
      funnel({
        steps: [
          { id: 'a', matches: [{ step: { type: 'page', key: '/products/*' }, mode: 'wildcard' }] },
          { id: 'b', matches: [{ step: { type: 'click', key: '#buy-*' }, mode: 'wildcard' }] },
          { id: 'c', matches: [{ step: { type: 'action', key: 'cart.*' }, mode: 'wildcard' }] },
        ],
      })
    );

    expect(query).toContain('page LIKE "/products/*"');
    expect(query).toContain('attributes.browser.css_selector LIKE "#buy-*"');
    expect(query).toContain('event_name LIKE "action.cart.*"');
  });

  it('quotes the string it is given', () => {
    const query = queryOf(
      funnel({ steps: [step('a', 'page', '/a"b'), step('b', 'page', '/c\\d')] })
    );

    expect(query).toContain('page == "/a\\"b"');
    expect(query).toContain('page == "/c\\\\d"');
  });
});

describe('funnelQuery conditions', () => {
  const conditionOf = (condition: NonNullable<FunnelStepDefinition['conditions']>[number]) =>
    queryOf(
      funnel({
        steps: [step('a', 'click', '#a', { conditions: [condition] }), step('b', 'click', '#b')],
      })
    );
  const field = 'attributes.elastic.attributes.brand-name';
  const quoted = 'attributes.elastic.attributes.`brand-name`';

  it.each([
    ['is', { field, operator: 'is', value: 'acme' }, `TO_STRING(${quoted}) == "acme"`],
    [
      'isNot',
      { field, operator: 'isNot', value: 'acme' },
      `(${quoted} IS NULL OR TO_STRING(${quoted}) != "acme")`,
    ],
    [
      'contains, taking the pattern characters literally',
      { field, operator: 'contains', value: 'a*b?c' },
      `TO_STRING(${quoted}) LIKE "*a\\\\*b\\\\?c*"`,
    ],
    ['gt', { field, operator: 'gt', value: 5 }, `TO_DOUBLE(${quoted}) > 5`],
    ['lt', { field, operator: 'lt', value: 5 }, `TO_DOUBLE(${quoted}) < 5`],
    ['exists', { field, operator: 'exists' }, `${quoted} IS NOT NULL`],
  ] as const)('reads %s on a quoted field, ANDed to the match', (_name, condition, expected) => {
    expect(conditionOf(condition)).toContain(`AND ${expected}`);
  });

  it('ANDs several conditions', () => {
    const query = queryOf(
      funnel({
        steps: [
          step('a', 'click', '#a', {
            conditions: [
              { field, operator: 'exists' },
              { field, operator: 'is', value: 'x' },
            ],
          }),
          step('b', 'click', '#b'),
        ],
      })
    );

    expect(query).toContain(`${quoted} IS NOT NULL AND TO_STRING(${quoted}) == "x"`);
  });
});

describe('funnelQuery order and window', () => {
  it('finds each step at or after the one before, within a day of the first step', () => {
    const query = queryOf(funnel());

    expect(query).toContain('| EVAL e1 = m1 | INLINE STATS t1 = MIN(@timestamp) WHERE e1 BY part');
    expect(query).toContain(
      'e2 = (m2 AND t1 IS NOT NULL AND @timestamp >= t1 AND @timestamp <= t1 + 1 days) | INLINE STATS t2 = MIN(@timestamp) WHERE e2 BY part'
    );
    expect(query).toContain(
      'e3 = (m3 AND t2 IS NOT NULL AND @timestamp >= t2 AND @timestamp <= t1 + 1 days)'
    );
  });

  it('counts the window from the step before when anchored to it, in the unit it is given', () => {
    const query = queryOf(
      funnel({ window: { value: 30, unit: 'minutes', anchor: 'previousStep' } })
    );

    expect(query).toContain('@timestamp <= t1 + 30 minutes');
    expect(query).toContain('@timestamp <= t2 + 30 minutes');
  });

  it('has a time per step and takes the durations between them', () => {
    const query = queryOf(funnel());

    expect(query).toContain('t1 = MAX(t1), t2 = MAX(t2), t3 = MAX(t3)');
    expect(query).toContain(
      'd2 = DATE_DIFF("milliseconds", t1, t2), d3 = DATE_DIFF("milliseconds", t2, t3)'
    );
    expect(query).toContain(`${funnelColumn('median', 1)} = MEDIAN(d2)`);
    expect(query).toContain(`${funnelColumn('p90', 2)} = PERCENTILE(d3, 90)`);
  });

  it('chains as many steps as the funnel has', () => {
    const steps = Array.from({ length: 10 }, (_, i) => step(`s${i}`, 'action', `a${i}`));
    const query = queryOf(funnel({ steps }));

    expect(query).toContain('INLINE STATS t10 = MIN(@timestamp) WHERE e10 BY part');
    expect(query).toContain(
      `${funnelColumn('reached', 9)} = COUNT_DISTINCT(identity) WHERE t10 IS NOT NULL`
    );
  });
});

describe('funnelQuery counting', () => {
  it('counts people by the user id of their sessions, across sessions', () => {
    const query = queryOf(funnel());

    expect(query).toContain('INLINE STATS session_user = MAX(identity_user) BY session');
    expect(query).toContain('identity = COALESCE(session_user, identity_anonymous, session)');
    expect(query).toContain('part = identity');
  });

  it('counts sessions, which have to be within one', () => {
    const query = queryOf(funnel({ countBy: { type: 'session' } }));

    expect(query).toContain('identity = session, identity_kind = "session"');
    expect(query).toContain('part = session');
    expect(query).not.toContain('session_user');
  });

  it('counts people within a session when asked', () => {
    const query = queryOf(funnel({ scope: 'withinSession' }));

    expect(query).toContain('session_user');
    expect(query).toContain('part = session');
    expect(query).toContain(
      `${funnelColumn('reached', 0)} = COUNT_DISTINCT(identity) WHERE t1 IS NOT NULL`
    );
  });

  it('counts the values of an attribute, leaving out the events without one', () => {
    const query = queryOf(
      funnel({
        countBy: { type: 'attribute', field: 'attributes.elastic.attributes.account' },
      })
    );

    expect(query).toContain(
      'identity = TO_STRING(attributes.elastic.attributes.account), identity_kind = "attribute"'
    );
    expect(query).toContain('WHERE identity IS NOT NULL');
    expect(query).toContain('part = identity');
  });

  it('counts the sessions of each step and the identities of each kind that began', () => {
    const query = queryOf(funnel());

    expect(query).toContain(`${funnelColumn('sessions', 1)} = COUNT_DISTINCT(session) WHERE e2`);
    expect(query).toContain(`${funnelColumn('sessions', 1)} = SUM(${funnelColumn('sessions', 1)})`);
    expect(query).toContain(
      `${funnelIdentityColumn('user')} = COUNT_DISTINCT(identity) WHERE t1 IS NOT NULL AND identity_kind == "user"`
    );
  });

  it('keeps to the Overview filters', () => {
    const query = queryOf(funnel(), { browser: [{ value: 'Chrome', exclude: false }] });

    expect(query).toContain('"Chrome"');
  });
});

describe('funnelQuery slices', () => {
  const slice = sessionSlice(2);
  const sliced = (definition: FunnelDefinition) =>
    funnelQuery({ serviceName: 'shop', indices: LOCAL_INDICES, definition, slice })
      .toRequest()
      .query.replace(/\s+/g, ' ');

  it('reads every identity without a slice', () => {
    expect(queryOf(funnel())).not.toContain('MD5');
    expect(queryOf(funnel({ countBy: { type: 'session' } }))).not.toContain(
      'attributes.session.id <'
    );
  });

  it('keeps a person or an attribute value whole by the hash of the identity, after it is known', () => {
    const byUser = sliced(funnel());
    const byAttribute = sliced(
      funnel({ countBy: { type: 'attribute', field: 'attributes.elastic.attributes.account' } })
    );

    for (const query of [byUser, byAttribute]) {
      expect(query).toContain('SUBSTRING(MD5(identity), 1, 3) < "400"');
    }
    expect(byUser.indexOf('identity_kind')).toBeLessThan(byUser.indexOf('MD5(identity)'));
    expect(byUser.indexOf('MD5(identity)')).toBeLessThan(byUser.indexOf('INLINE STATS t1'));
  });

  it('slices a count of sessions by their id in the first filter, as a lookup', () => {
    const query = sliced(funnel({ countBy: { type: 'session' } }));

    expect(query).toContain('attributes.session.id < "400"');
    expect(query).not.toContain('MD5');
  });
});

describe('funnelProbeQuery', () => {
  it('counts the identities of the events of the slice, without the steps', () => {
    const query = funnelProbeQuery({
      serviceName: 'shop',
      indices: LOCAL_INDICES,
      definition: funnel(),
      slice: sessionSlice(8),
    })
      .toRequest()
      .query.replace(/\s+/g, ' ');

    expect(query).toContain('MD5(identity)');
    expect(query).toContain('STATS identities = COUNT_DISTINCT(identity)');
    expect(query).not.toContain('INLINE STATS t1');
  });
});
