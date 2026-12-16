/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import { overviewKpisQuery } from './kpis_query';

const queryText = (thresholdMs: number, filters = {}) =>
  overviewKpisQuery(filters, 75, LOCAL_INDICES, thresholdMs).toRequest().query;

describe('overviewKpisQuery', () => {
  it('counts the page loads by Apdex band at T, with the three counts in the same STATS', () => {
    const query = queryText(2500);

    expect(query).toContain(
      'PERCENTILE(TO_DOUBLE(attributes.browser.navigation_timing.load_event_end), 75)'
    );
    // The composer prints the helper's parentheses around `is_page_load` away.
    expect(query).toContain('apdex_satisfied = COUNT(*) WHERE is_page_load AND');
    expect(query).toContain('apdex_tolerating = COUNT(*) WHERE is_page_load AND');
    expect(query).toContain('apdex_frustrated = COUNT(*) WHERE is_page_load AND');
    const loadTime = 'TO_DOUBLE(attributes.browser.navigation_timing.load_event_end)';
    // Satisfied up to T, tolerating up to 4T, frustrated above: "≤" is inclusive.
    expect(query).toContain(`${loadTime} <= 2500`);
    expect(query).toContain(`${loadTime} > 2500 AND ${loadTime} <= 10000`);
    expect(query).toContain(`${loadTime} > 10000`);
  });

  it('follows the saved T, not a fixed one', () => {
    const query = queryText(2000);

    expect(query).toContain('<= 2000');
    expect(query).toContain('<= 8000');
    expect(query).not.toContain('<= 3000');
  });

  it('scores the page loads the filters keep, as the other KPIs do', () => {
    const query = queryText(3000, { pageUrl: [{ value: '/cart', exclude: false }] });

    expect(query).toContain('apdex_satisfied = COUNT(*) WHERE is_page_load AND');
    expect(query).toContain('filter_page_url IN ("/cart")');
  });
});
