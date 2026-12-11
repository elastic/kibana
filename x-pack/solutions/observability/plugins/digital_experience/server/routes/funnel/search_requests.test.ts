/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { stepFilter } from './search_requests';
import { toFunnelPages, toFunnelSessions } from './to_funnel_sessions';

describe('stepFilter', () => {
  it('matches the views of a page route', () => {
    expect(stepFilter({ type: 'page', value: '/cart' })).toEqual({
      bool: {
        filter: [
          { term: { event_name: 'browser.navigation' } },
          { term: { 'attributes.url.template': '/cart' } },
        ],
      },
    });
  });

  it('matches the clicks on an element', () => {
    expect(JSON.stringify(stepFilter({ type: 'click', value: '#pay-now' }))).toContain(
      '"attributes.browser.css_selector":"#pay-now"'
    );
  });

  it('matches successful requests of a path, with its method when given', () => {
    const filter = JSON.stringify(stepFilter({ type: 'outcome', value: 'POST /api/payment' }));
    expect(filter).toContain('"attributes.http.request.method":"POST"');
    expect(filter).toContain('"gte":200,"lt":400');
    expect(filter).toContain('"value":"*/api/payment"');
    expect(filter).toContain('"value":"*/api/payment\\\\?*"');
  });

  it('keeps the wildcards of a request path literal', () => {
    expect(JSON.stringify(stepFilter({ type: 'outcome', value: '/a*b?c' }))).toContain(
      '*/a\\\\*b\\\\?c'
    );
  });
});

describe('toFunnelPages', () => {
  it('lists the pages with their views, keeping the order', () => {
    expect(
      toFunnelPages([
        { key: '/', doc_count: 9 },
        { key: '/cart', doc_count: 3 },
      ])
    ).toEqual([
      { path: '/', views: 9 },
      { path: '/cart', views: 3 },
    ]);
  });
});

describe('toFunnelSessions', () => {
  it('reads the first time of each step, and null where the session did not do it', () => {
    expect(
      toFunnelSessions([
        {
          key: 'a',
          steps: {
            buckets: [
              { doc_count: 2, first: { value: 1000 } },
              { doc_count: 0, first: { value: null } },
            ],
          },
        },
      ])
    ).toEqual([{ sessionId: 'a', firstTimestamps: [1000, null] }]);
  });
});
