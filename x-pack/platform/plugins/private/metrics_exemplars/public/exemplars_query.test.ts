/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getExemplarsQuery, isExemplarsQuery } from './exemplars_query';

const TS_QUERY =
  'TS metrics-* | STATS value = PERCENTILE(http.server.request.duration, 95) BY TBUCKET(100)';

describe('isExemplarsQuery', () => {
  it('accepts a TS query plotting a percentile', () => {
    expect(isExemplarsQuery(TS_QUERY)).toBe(true);
  });

  it('accepts a TS query plotting a percentile of a legacy histogram', () => {
    expect(
      isExemplarsQuery(
        'TS metrics-* | STATS PERCENTILE(TO_TDIGEST(http.server.request.duration), 95) BY TBUCKET(100)'
      )
    ).toBe(true);
  });

  it('accepts a TS query with another SET instruction', () => {
    expect(isExemplarsQuery(`SET unmapped_fields="NULLIFY";\n${TS_QUERY}`)).toBe(true);
  });

  it('rejects a FROM query', () => {
    expect(
      isExemplarsQuery('FROM metrics-* | STATS PERCENTILE(duration, 95) BY BUCKET(@timestamp, 50)')
    ).toBe(false);
  });

  it('rejects a TS query without STATS', () => {
    expect(isExemplarsQuery('TS metrics-* | LIMIT 10')).toBe(false);
  });

  it('rejects a query that already sets exemplars', () => {
    expect(isExemplarsQuery(`SET exemplars=true;\n${TS_QUERY}`)).toBe(false);
  });

  it.each([
    ['a counter rate', 'SUM(RATE(orders.created))'],
    ['a gauge average', 'AVG(AVG_OVER_TIME(http.server.active_requests))'],
  ])('rejects %s, plotted on another scale than its exemplars', (_, aggregation) => {
    expect(isExemplarsQuery(`TS metrics-* | STATS ${aggregation} BY TBUCKET(100)`)).toBe(false);
  });
});

describe('getExemplarsQuery', () => {
  it('prepends SET exemplars to the chart query', () => {
    expect(getExemplarsQuery(TS_QUERY)).toBe(`SET exemplars=true;\n${TS_QUERY}`);
  });
});
