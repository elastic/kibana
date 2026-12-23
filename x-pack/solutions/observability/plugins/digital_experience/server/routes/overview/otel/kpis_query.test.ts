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

  it('counts the sessions of every document without a page filter', () => {
    const query = countsText({ browser: [{ value: 'Chrome', exclude: false }] });

    expect(query).toContain('sessions = COUNT_DISTINCT(session_id),');
    expect(query).not.toContain('is_page_view');
  });

  it('counts only the sessions that viewed the page of a route, not those of its spans', () => {
    const query = countsText({ pageUrl: [{ value: '/cart', exclude: false }] });

    // The logs left by the route's filter are the page's; the HTTP request spans have no event name
    expect(query).toContain('EVAL is_page_view = event_name IS NOT NULL');
    expect(query).toContain('sessions = COUNT_DISTINCT(session_id) WHERE is_page_view,');
    expect(query).toContain(
      'sessions_with_errors = COUNT_DISTINCT(session_id) WHERE (event == "exception" OR is_failed_request) AND is_page_view'
    );
  });

  it('counts only the sessions with a page load of the URL text, which only page loads carry', () => {
    const query = countsText({ pageContains: [{ value: 'checkout', exclude: false }] });

    expect(query).toMatch(/EVAL is_page_view = .*navigation_timing.* AND /);
    expect(query).toContain('sessions = COUNT_DISTINCT(session_id) WHERE is_page_view,');
  });
});
