/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../common/indices';
import { JOURNEY_FILTER_NAMES } from '../../../common/journeys';
import { journeyPickerSearch } from './picker_search';

describe('journeyPickerSearch', () => {
  const search = journeyPickerSearch({
    serviceName: 'shop',
    start: 0,
    end: 1,
    environment: 'production',
    filters: { browser: [{ value: 'Chrome', exclude: false }] },
    kuery: { term: { 'user.id': 'a' } },
    indices: LOCAL_INDICES,
  });

  it("lists the environments and each journey filter's values among the page views", () => {
    expect(Object.keys(search.aggs.filterOptions.aggs)).toEqual([...JOURNEY_FILTER_NAMES]);
    expect(JSON.stringify(search.aggs.filterOptions.filter)).toContain('browser.navigation');
    expect(search.aggs).toHaveProperty('environments');
    expect(search.aggs).toHaveProperty('environmentNotDefined');
  });

  it('narrows a filter by the others, but not by the KQL query', () => {
    expect(JSON.stringify(search.aggs.filterOptions.aggs.os.filter)).toContain('Chrome');
    expect(JSON.stringify(search.aggs.filterOptions.aggs.browser.filter)).not.toContain('Chrome');
    expect(JSON.stringify(search.query)).not.toContain('user.id');
  });
});
