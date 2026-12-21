/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import { overviewKpiCountsQuery, overviewKpisQuery } from './kpis_query';

const queryText = (filters = {}) => overviewKpisQuery(filters, 75, LOCAL_INDICES).toRequest().query;

describe('overviewKpisQuery', () => {
  it('takes the load time percentile of the page loads', () => {
    expect(queryText()).toContain(
      'PERCENTILE(TO_DOUBLE(attributes.browser.navigation_timing.load_event_end), 75) WHERE is_page_load'
    );
  });

  it('has no Apdex bands, as the Session Apdex comes from the session summaries', () => {
    expect(queryText()).not.toContain('apdex');
  });

  it('reads the page loads the filters keep, as the other KPIs do', () => {
    const query = queryText({ pageUrl: [{ value: '/cart', exclude: false }] });

    expect(query).toContain('load_time = PERCENTILE');
    expect(query).toContain('filter_page_url IN ("/cart")');
  });
});

describe('overviewKpiCountsQuery', () => {
  const countsText = (filters = {}) =>
    overviewKpiCountsQuery(filters, LOCAL_INDICES).toRequest().query;

  it('counts the sessions with any event without a page filter', () => {
    const query = countsText({ browser: [{ value: 'Chrome', exclude: false }] });

    expect(query).toContain('sessions = COUNT_DISTINCT(session_id)');
    expect(query).not.toContain('page_views');
  });

  it('counts the sessions that viewed the page with a page route, not those of HTTP spans', () => {
    const query = countsText({ pageUrl: [{ value: '/cart', exclude: false }] });

    expect(query).toContain('page_views = COUNT(*) WHERE');
    expect(query).toContain('browser.navigation_timing');
    expect(query).toContain('sessions = COUNT(*) WHERE session_id IS NOT NULL AND page_views > 0');
    expect(query).not.toContain('COUNT_DISTINCT');
  });

  it('counts the sessions that viewed a page whose URL contains the text', () => {
    const query = countsText({ pageContains: [{ value: 'Checkout', exclude: false }] });

    expect(query).toContain(
      'page_views = COUNT(*) WHERE (event_name == "browser.navigation_timing" OR event_name == "browser.navigation" AND attributes.browser.navigation.same_document == TRUE) AND TO_LOWER(attributes.url.`full`) LIKE "*checkout*"'
    );
    expect(query).toContain('page_views > 0');
  });

  it('keeps the sessions with errors among the sessions that viewed the page', () => {
    const query = countsText({ pageUrl: [{ value: '/cart', exclude: false }] });

    expect(query).toContain(
      'sessions_with_errors = COUNT(*) WHERE session_id IS NOT NULL AND page_views > 0 AND errors > 0'
    );
  });
});
