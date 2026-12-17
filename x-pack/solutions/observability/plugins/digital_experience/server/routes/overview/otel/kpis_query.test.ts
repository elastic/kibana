/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import { overviewKpisQuery } from './kpis_query';

const queryText = (filters = {}) =>
  overviewKpisQuery(filters, 75, LOCAL_INDICES).toRequest().query;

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
