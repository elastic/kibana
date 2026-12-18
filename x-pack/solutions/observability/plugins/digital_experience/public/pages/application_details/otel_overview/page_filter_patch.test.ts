/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { pageFilterPatch } from './page_filter_patch';

describe('pageFilterPatch', () => {
  const filters = {
    pageUrl: [
      { value: '/cart', exclude: false },
      { value: '/checkout', exclude: false },
    ],
    pageContains: [{ value: 'shop', exclude: false }],
    browser: [{ value: 'Chrome', exclude: false }],
  };

  it('filters by the page alone, as its details read it, without the URL text', () => {
    expect(pageFilterPatch(filters, '/checkout')).toEqual({
      pageUrl: [{ value: '/checkout', exclude: false }],
      pageContains: [],
    });
  });

  it('adds the segment to the values of its filter', () => {
    expect(
      pageFilterPatch(filters, '/checkout', { dimension: 'browser', value: 'Firefox' })
    ).toEqual({
      pageUrl: [{ value: '/checkout', exclude: false }],
      pageContains: [],
      browser: [
        { value: 'Chrome', exclude: false },
        { value: 'Firefox', exclude: false },
      ],
    });
  });
});
