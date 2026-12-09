/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  NETWORK_TREND,
  networkTrendAttributes,
  networkTrendConfig,
  networkTrendTitle,
} from './network_trend_lens';
import type { NetworkTrend } from './network_trend_lens';

const COLORS = {
  p50: '#p50',
  p95: '#p95',
  average: '#average',
  failureRate: '#failureRate',
  success: '#success',
  redirect: '#redirect',
  clientError: '#clientError',
  serverError: '#serverError',
  noResponse: '#noResponse',
};

const configOf = (trend: NetworkTrend) =>
  networkTrendConfig({
    trend,
    params: { serviceName: 'shop', environment: 'production' },
    colors: COLORS,
  });

describe('networkTrendConfig', () => {
  it('draws the median, 95th percentile and average latency as lines, in milliseconds', () => {
    const [layer] = configOf(NETWORK_TREND.latency).layers;

    expect(layer).toMatchObject({
      type: 'line',
      data_source: { type: 'esql', query: expect.stringContaining('PERCENTILE(duration, 95)') },
      x: { column: 'time' },
      y: [
        { column: 'p50', label: 'Median', color: { type: 'static', color: '#p50' } },
        { column: 'p95', label: '95th percentile', color: { type: 'static', color: '#p95' } },
        { column: 'average', label: 'Average', color: { type: 'static', color: '#average' } },
      ],
    });
    expect(layer).toMatchObject({
      y: [{ format: { type: 'duration', from: 'ms' } }, {}, {}],
    });
  });

  it('draws the failure rate as a percentage line, without a legend for its one series', () => {
    const config = configOf(NETWORK_TREND.failureRate);

    expect(config.legend).toMatchObject({ visibility: 'hidden' });
    expect(config.layers[0]).toMatchObject({
      type: 'line',
      y: [
        {
          column: 'failure_rate',
          format: { type: 'percent' },
          color: { type: 'static', color: '#failureRate' },
        },
      ],
    });
  });

  it('stacks the requests of each class of response status, and those without a response', () => {
    const config = configOf(NETWORK_TREND.status);

    expect(config.legend).toMatchObject({ visibility: 'visible' });
    expect(config.layers[0]).toMatchObject({
      type: 'bar_stacked',
      y: [
        { column: 'success', label: '2xx', color: { color: '#success' } },
        { column: 'redirect', label: '3xx', color: { color: '#redirect' } },
        { column: 'client_error', label: '4xx', color: { color: '#clientError' } },
        { column: 'server_error', label: '5xx', color: { color: '#serverError' } },
        { column: 'no_response', label: 'No response', color: { color: '#noResponse' } },
      ],
    });
  });

  it.each([NETWORK_TREND.latency, NETWORK_TREND.failureRate, NETWORK_TREND.status])(
    'titles the %s chart for Inspect and Open in Discover, and queries the application',
    (trend) => {
      const config = configOf(trend);

      expect(config.title).toBe(networkTrendTitle(trend));
      expect(JSON.stringify(config.layers)).toContain(
        'resource.attributes.service.name == \\"shop\\"'
      );
      expect(JSON.stringify(config.layers)).toContain('production');
    }
  );
});

describe('networkTrendAttributes', () => {
  it('is a Lens chart over the one ES|QL query, with the partial buckets at the range edges', () => {
    const config = configOf(NETWORK_TREND.status);
    const attributes = networkTrendAttributes(config);

    expect(Object.keys(attributes.state.datasourceStates)).toEqual(['textBased']);
    const columns = Object.values(
      attributes.state.datasourceStates.textBased?.layers ?? {}
    ).flatMap((layer) => layer.columns);
    expect(columns.find((column) => column.fieldName === 'time')).toMatchObject({
      params: { dropPartials: false },
    });
  });
});
