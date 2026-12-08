/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvidenceChart } from '@kbn/agentic-investigations-plugin/common';
import { evidenceChartCaption, evidenceChartToSlackBlock } from './evidence_chart_slack_block';

const times = ['2026-12-04T09:00:00Z', '2026-12-04T09:30:00Z', '2026-12-04T10:00:00Z'];

const errorRate = (overrides: Partial<EvidenceChart> = {}): EvidenceChart => ({
  type: 'line',
  title: 'Checkout 5xx rate by region, per 30 min, 09:00 to 12:00 UTC',
  x_axis: { type: 'time' },
  y_axis: { label: '5xx rate', unit: 'percent' },
  series: [
    { name: 'eu-west-1', points: times.map((x, i) => ({ x, y: [0.75, 10.14, 11.98][i] })) },
    { name: 'us-east-1', points: times.map((x) => ({ x, y: 0.75 })) },
  ],
  annotations: [{ x: '2026-12-04T09:45:00Z', label: 'deploy' }],
  ...overrides,
});

describe('evidenceChartToSlackBlock', () => {
  it('draws a time series as a line chart with UTC time categories and units on the axes', () => {
    expect(evidenceChartToSlackBlock(errorRate())).toEqual({
      type: 'data_visualization',
      title: 'Checkout 5xx rate by region, per 30 min, 09:00 to…',
      chart: {
        type: 'line',
        series: [
          {
            name: 'eu-west-1',
            data: [
              { label: '09:00', value: 0.75 },
              { label: '09:30', value: 10.14 },
              { label: '10:00', value: 11.98 },
            ],
          },
          {
            name: 'us-east-1',
            data: [
              { label: '09:00', value: 0.75 },
              { label: '09:30', value: 0.75 },
              { label: '10:00', value: 0.75 },
            ],
          },
        ],
        axis_config: {
          categories: ['09:00', '09:30', '10:00'],
          x_label: 'Time (UTC)',
          y_label: '5xx rate (%)',
        },
      },
    });
  });

  it('adds the date to time labels when the times span days', () => {
    const block = evidenceChartToSlackBlock(
      errorRate({
        series: [
          {
            name: 'checkout',
            points: [
              { x: '2026-12-03T23:30:00Z', y: 1 },
              { x: '2026-12-04T00:00:00Z', y: 2 },
            ],
          },
        ],
      })
    );

    expect(block?.chart).toMatchObject({
      axis_config: { categories: ['12-03 23:30', '12-04 00:00'] },
    });
  });

  it('draws a category chart in first-seen order', () => {
    const block = evidenceChartToSlackBlock(
      errorRate({
        type: 'bar',
        x_axis: { type: 'category', label: 'Service' },
        series: [
          {
            name: 'errors',
            points: [
              { x: 'checkout', y: 3 },
              { x: 'cart', y: 1 },
            ],
          },
        ],
      })
    );

    expect(block?.chart).toMatchObject({
      type: 'bar',
      axis_config: { categories: ['checkout', 'cart'], x_label: 'Service' },
    });
  });

  it('clips a title to 50 UTF-16 units without splitting an emoji', () => {
    const block = evidenceChartToSlackBlock(errorRate({ title: `${'x'.repeat(46)}👨‍👩‍👧y` }));

    expect(block?.title).toBe(`${'x'.repeat(46)}…`);
  });

  it('draws a line chart marked stacked', () => {
    expect(evidenceChartToSlackBlock(errorRate({ stacked: true }))?.chart).toMatchObject({
      type: 'line',
    });
  });

  it('adds seconds to time labels for sub-minute buckets', () => {
    const block = evidenceChartToSlackBlock(
      errorRate({
        series: [
          {
            name: 'a',
            points: [
              { x: '2026-12-04T09:00:00Z', y: 1 },
              { x: '2026-12-04T09:00:30Z', y: 2 },
            ],
          },
        ],
      })
    );

    expect(block?.chart).toMatchObject({ axis_config: { categories: ['09:00:00', '09:00:30'] } });
  });

  it('thins a long time series to 20 points, keeping the first and last', () => {
    const xs = Array.from({ length: 30 }, (_, i) =>
      new Date(Date.UTC(2026, 11, 4, 9, i)).toISOString()
    );
    const block = evidenceChartToSlackBlock(
      errorRate({ series: [{ name: 'a', points: xs.map((x, i) => ({ x, y: i })) }] })
    );
    const { categories } = (block?.chart as { axis_config: { categories: string[] } }).axis_config;

    expect(categories).toHaveLength(20);
    expect([categories[0], categories[19]]).toEqual(['09:00', '09:29']);
  });

  it('keeps the highest bucket when thinning a long time series', () => {
    const xs = Array.from({ length: 30 }, (_, i) =>
      new Date(Date.UTC(2026, 11, 4, 9, i)).toISOString()
    );
    const block = evidenceChartToSlackBlock(
      errorRate({
        series: [{ name: 'a', points: xs.map((x, i) => ({ x, y: i === 4 ? 99 : 1 })) }],
      })
    );
    const chart = block?.chart as {
      axis_config: { categories: string[] };
      series: Array<{ data: Array<{ label: string; value: number }> }>;
    };

    expect(chart.axis_config.categories).toHaveLength(20);
    expect(chart.series[0].data.find(({ label }) => label === '09:04')?.value).toBe(99);
    expect(chart.axis_config.categories).toEqual([...chart.axis_config.categories].sort());
  });

  it('falls back instead of throwing when the peak shares a kept time under another spelling', () => {
    const minutes = Array.from({ length: 20 }, (_, i) =>
      new Date(Date.UTC(2026, 11, 4, 9, i)).toISOString()
    );
    const block = evidenceChartToSlackBlock(
      errorRate({
        series: [
          { name: 'a', points: minutes.map((x) => ({ x, y: 1 })) },
          {
            name: 'b',
            points: minutes.map((x, i) => ({ x: x.replace(':00.000Z', 'Z'), y: i === 0 ? 99 : 1 })),
          },
        ],
      })
    );

    expect(block).toBeUndefined();
  });

  it('clips a long series name to 20 characters', () => {
    const block = evidenceChartToSlackBlock(
      errorRate({
        series: [{ name: 'checkout-service-eu-west-1', points: times.map((x) => ({ x, y: 1 })) }],
      })
    );

    expect((block?.chart as { series: Array<{ name: string }> }).series[0].name).toHaveLength(20);
  });

  const point = (x: string) => ({ x, y: 1 });
  it.each<[string, Partial<EvidenceChart>]>([
    ['stacked bars', { type: 'bar', stacked: true }],
    [
      'more points than Slack draws',
      {
        x_axis: { type: 'category' },
        series: [{ name: 'a', points: Array.from({ length: 21 }, (_, i) => point(`x${i}`)) }],
      },
    ],
    [
      'an empty category label',
      { x_axis: { type: 'category' }, series: [{ name: 'a', points: [point('')] }] },
    ],
    [
      'a category label over 20 characters',
      {
        x_axis: { type: 'category' },
        series: [{ name: 'a', points: [point('a category label of 21')] }],
      },
    ],
    [
      'repeated series names',
      {
        series: [
          { name: 'a', points: [point(times[0])] },
          { name: 'a', points: [point(times[0])] },
        ],
      },
    ],
    [
      'a series with no value at an x',
      {
        series: [
          { name: 'a', points: [point(times[0]), point(times[1])] },
          { name: 'b', points: [point(times[0])] },
        ],
      },
    ],
  ])('has no block for %s', (_, overrides) => {
    expect(evidenceChartToSlackBlock(errorRate(overrides))).toBeUndefined();
  });
});

describe('evidenceChartCaption', () => {
  it('lists a point and a range annotation with UTC times, escaping Slack markup', () => {
    expect(
      evidenceChartCaption(
        errorRate({
          annotations: [
            { x: '2026-12-04T09:45:00Z', label: 'checkout v2.14.3 deploy' },
            { x: '2026-12-04T09:30:00Z', x_end: '2026-12-04T10:00:00Z', label: 'a < b & c' },
          ],
        })
      )
    ).toBe('▲ 09:45 UTC · checkout v2.14.3 deploy\n▲ 09:30 to 10:00 UTC · a &lt; b &amp; c');
  });

  it('keeps each annotation on one line and mentions inert', () => {
    expect(
      evidenceChartCaption(
        errorRate({
          annotations: [{ x: '2026-12-04T09:45:00Z', label: 'roll back\n<!here> @here' }],
        })
      )
    ).toBe('▲ 09:45 UTC · roll back &lt;!here&gt; @here');
  });

  it('orders a reversed range and keeps UTC times beside an unparsable x', () => {
    expect(
      evidenceChartCaption(
        errorRate({
          annotations: [
            { x: '2026-12-04T10:00:00Z', x_end: '2026-12-04T09:30:00Z', label: 'spike' },
            { x: 'not a time', label: 'note' },
          ],
        })
      )
    ).toBe('▲ 09:30 to 10:00 UTC · spike\n▲ not a time · note');
  });

  it('keeps the raw x on a category axis, and has no caption without annotations', () => {
    expect(
      evidenceChartCaption(
        errorRate({
          x_axis: { type: 'category' },
          annotations: [{ x: 'eu-west-1', label: 'worst region' }],
        })
      )
    ).toBe('▲ eu-west-1 · worst region');
    expect(evidenceChartCaption(errorRate({ annotations: [] }))).toBeUndefined();
    expect(
      evidenceChartCaption(errorRate({ annotations: [{ x: times[0], label: '  ' }] }))
    ).toBeUndefined();
  });
});
