/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvidenceChart } from '@kbn/agentic-investigations-impact';
import { entityCharts } from './entity_charts';

const latency = (name: string, ys: number[], overrides: Partial<EvidenceChart> = {}) => ({
  name,
  chart: {
    type: 'line' as const,
    title: `${name} P95 latency`,
    x_axis: { type: 'time' as const },
    y_axis: { label: 'P95 latency', unit: 'ms' as const },
    series: [
      {
        name: 'P95',
        points: ys.map((y, index) => ({ x: `2026-12-15T01:0${index}:00Z`, y })),
      },
    ],
    annotations: [{ x: '2026-12-15T01:01:00Z', label: 'v2.8.1 rollout' }],
    ...overrides,
  },
});

describe('entityCharts', () => {
  it('merges one metric over the same x values into a chart with a series per entity', () => {
    const [chart, ...rest] = entityCharts(
      [latency('web-frontend', [120, 890]), { name: 'cart' }, latency('api-gateway', [40, 760])],
      50
    );

    expect(rest).toEqual([]);
    expect(chart.title).toBe('P95 latency');
    expect(chart.series.map(({ name, points }) => [name, points.map(({ y }) => y)])).toEqual([
      ['web-frontend', [120, 890]],
      ['api-gateway', [40, 760]],
    ]);
    expect(chart.annotations).toEqual([{ x: '2026-12-15T01:01:00Z', label: 'v2.8.1 rollout' }]);
  });

  it('keeps a chart of its own, with a title that names its entity once, when it measures something else or another span, or its name could not label a merged series', () => {
    const titles = entityCharts(
      [
        latency('web-frontend', [120, 890]),
        latency('api-gateway', [1, 9], { y_axis: { label: 'Error rate', unit: 'percent' } }),
        latency('auth-service', [15, 22, 30]),
        latency('web-frontend', [100, 700]),
        latency('a-service-name-past-twenty', [120, 890]),
        latency('postgres', [5, 8], {
          series: [
            { name: 'reads', points: [{ x: '2026-12-15T01:00:00Z', y: 5 }] },
            { name: 'writes', points: [{ x: '2026-12-15T01:00:00Z', y: 8 }] },
          ],
        }),
      ],
      50
    ).map(({ title }) => title);

    expect(titles).toEqual([
      'web-frontend P95 latency',
      'api-gateway P95 latency',
      'auth-service P95 latency',
      'web-frontend P95 latency',
      'a-service-name-past-twenty P95 latency',
      'postgres P95 latency',
    ]);
  });

  it('names the entity in a title that only contains its name inside another word', () => {
    const [chart] = entityCharts([latency('db', [1, 2], { title: 'mongodb latency' })], 50);
    expect(chart.title).toBe('db · mongodb latency');
  });

  it.each([
    ['the y axis label when the titles are only names', 'db', 'api', 'P95 latency'],
    ['whole names removed', 'db mongodb latency', 'api mongodb latency', 'mongodb latency'],
  ])('titles a merged chart with %s', (_, first, second, title) => {
    const charts = entityCharts(
      [latency('db', [1, 2], { title: first }), latency('api', [3, 4], { title: second })],
      50
    );
    expect(charts.map((chart) => chart.title)).toEqual([title]);
  });

  it('does not merge charts that name no metric', () => {
    const unnamed = (name: string) => latency(name, [1, 2], { title: name, y_axis: {} });
    const charts = entityCharts([unnamed('web'), unnamed('api')], 50);
    expect(charts.map(({ title }) => title)).toEqual(['web', 'api']);
  });

  it('does not merge charts whose series measure different things', () => {
    const titled = (name: string, series: string) =>
      latency(name, [1, 2], {
        title: 'Latency',
        series: [{ name: series, points: [{ x: '2026-12-15T01:00:00Z', y: 1 }] }],
      });
    const titlesOf = (first: string, second: string) =>
      entityCharts([titled('web', first), titled('api', second)], 50).map(({ title }) => title);

    expect(titlesOf('P95', 'P99')).toEqual(['web · Latency', 'api · Latency']);
    expect(titlesOf('web', 'api')).toEqual(['Latency']);
  });

  it('merges charts that list the same times in another order or offset, but not categories', () => {
    const ordered = (name: string, xs: string[], type: 'time' | 'category') =>
      latency(name, [], {
        x_axis: { type },
        series: [{ name: 'P95', points: xs.map((x, y) => ({ x, y })) }],
      });
    const countOf = (first: string[], second: string[], type: 'time' | 'category') =>
      entityCharts([ordered('web', first, type), ordered('api', second, type)], 50).length;

    expect(
      countOf(
        ['2026-12-15T01:00:00Z', '2026-12-15T01:01:00Z'],
        ['2026-12-15T02:01:00+01:00', '2026-12-15T01:00:00Z'],
        'time'
      )
    ).toBe(1);
    expect(countOf(['GET', 'POST'], ['POST', 'GET'], 'category')).toBe(2);
  });

  it('does not stack merged entities', () => {
    const bars = { type: 'bar' as const, stacked: true };
    const charts = entityCharts([latency('web', [1, 2], bars), latency('api', [3, 4], bars)], 50);
    expect(charts).toHaveLength(1);
    expect(charts[0].stacked).toBeUndefined();
  });

  it('names the entities of an annotation that not every merged chart has', () => {
    const rollout = { x: '2026-12-15T01:01:00Z', label: 'v2.8.1 rollout' };
    const restart = { x: '2026-12-15T01:00:00Z', label: 'Restarted' };
    const [chart] = entityCharts(
      [latency('web', [1, 2], { annotations: [rollout, restart] }), latency('api', [3, 4])],
      50
    );
    expect(chart.annotations).toEqual([rollout, { ...restart, label: 'web · Restarted' }]);
  });

  it('starts another chart past the series Slack draws in one', () => {
    const charts = entityCharts(
      Array.from({ length: 13 }, (_, index) => latency(`svc-${index}`, [1, 2])),
      50
    );

    expect(charts.map(({ series }) => series.length)).toEqual([12, 1]);
  });
});
