/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  gaugeSchema,
  heatmapSchema,
  metricSchema,
  partitionChartSchema,
  xyChartSchema,
} from '@elastic/isomer-primitives-charts';

import { officialNode } from './official_nodes';

interface Schema {
  safeParse(node: unknown): { success: boolean; error?: { issues: unknown[] } };
}

const issues = (schema: Schema, node: unknown) => schema.safeParse(node).error?.issues ?? [];

describe('officialNode', () => {
  it('writes an xyChart with one column per series, and the Lens presentation in its fields', () => {
    const { node, unmatched } = officialNode(
      {
        type: 'xyChart',
        title: 'Requests',
        x: {
          type: 'time',
          title: 'timestamp per hour',
          interval: { value: 1, unit: 'hour' },
          domain: { from: '2026-11-03T00:00:00.000Z', to: '2026-11-03T03:00:00.000Z' },
        },
        y: {
          title: 'Count',
          format: { style: 'number', prefix: '$' },
          domain: { min: 0, max: 10 },
        },
        series: [
          {
            key: 'a',
            label: '200',
            kind: 'bar',
            points: [
              { x: '2026-11-03T01:00:00.000Z', y: 2 },
              { x: '2026-11-03T00:00:00.000Z', y: 1 },
            ],
          },
          { label: '404', kind: 'bar', points: [{ x: '2026-11-03T01:00:00.000Z', y: 3 }] },
        ],
        stack: 'percent',
        annotations: [{ key: 'event:0', label: 'Deploy', at: '2026-11-03T01:30:00.000Z' }],
      },
      {
        seriesColors: { a: '#16C5C0', '404': '#61A2FF' },
        legend: { show: true, position: 'bottom' },
        valueLabels: true,
        curve: 'CURVE_MONOTONE_X',
        fillOpacity: 0.5,
        axes: { x: { title: false, gridlines: false, labelOrientation: -45 } },
        annotations: { byAnnotation: { event: { color: '#F6726A', icon: 'bell' } } },
      }
    );
    expect(issues(xyChartSchema, node)).toEqual([]);
    expect(unmatched).toEqual(['format prefix $']);
    expect(node).toMatchObject({
      data: {
        rows: [
          ['2026-11-03T00:00:00.000Z', 1, null],
          ['2026-11-03T01:00:00.000Z', 2, 3],
        ],
      },
      layers: [
        { kind: 'data', mark: 'bar', stack: 'percentage', y: [{ column: 'y0' }, { column: 'y1' }] },
        { kind: 'annotations', events: [{ kind: 'point', icon: 'bell' }] },
      ],
      axes: {
        x: { scale: 'temporal', interval: 3_600_000, grid: false, labelOrientation: 'angled' },
        y: { title: 'Count', domain: { kind: 'custom', min: 0, max: 10 } },
      },
      colors: { byKey: { y0: { light: '#16C5C0' }, y1: { light: '#61A2FF' } } },
      legend: { position: 'bottom' },
      style: { interpolation: 'smooth', areaOpacity: 0.5, barValueLabels: true },
    });
    expect((node.axes as { x: object }).x).not.toHaveProperty('title');
  });

  it('writes pies, donuts and nested treemaps as partitionChart', () => {
    const pie = officialNode(
      { type: 'donut', parts: [{ label: 'a:b', value: 2 }], groupLabel: 'Carrier' },
      {
        shape: 'pie',
        numberDisplay: 'value',
        seriesColors: { 'a:b': '#16C5C0' },
        legend: { show: false },
      }
    ).node;
    expect(issues(partitionChartSchema, pie)).toEqual([]);
    expect(pie).toMatchObject({
      shape: 'pie',
      labels: { values: 'value' },
      legend: { visibility: 'hidden' },
      colors: { byKey: { 'a\\:b': { light: '#16C5C0' } } },
    });
    const treemap = officialNode({
      type: 'treemap',
      items: [{ label: 'US', children: [{ label: 'NY', value: 3 }] }],
    }).node;
    expect(issues(partitionChartSchema, treemap)).toEqual([]);
    expect(treemap).toMatchObject({
      shape: 'treemap',
      data: { rows: [['US', 'NY', 3]] },
      groups: [{ column: 'group' }, { column: 'subgroup' }],
    });
  });

  it('writes a Lens metric with its progress bar, trend and color by value', () => {
    const lens = { lensType: 'lnsMetric' };
    const bar = officialNode(
      { type: 'gauge', title: 'Disk', value: 40, domain: { min: 0, max: 100 }, shape: 'bar' },
      { ...lens, progress: 'horizontal' }
    ).node;
    expect(issues(metricSchema, bar)).toEqual([]);
    expect(bar).toMatchObject({
      type: 'metric',
      data: { rows: [[40, 100]] },
      background: { kind: 'bar', max: 'max', orientation: 'horizontal' },
    });
    const trend = officialNode(
      {
        type: 'metricTrend',
        title: 'Visits',
        value: 12,
        trend: { points: [{ x: '2026-11-03T00:00:00.000Z', y: 1 }] },
        bands: [{ tone: 'success' }, { from: 10, tone: 'danger' }],
      },
      { ...lens, colors: { 'band:1': '#FF0000' } }
    ).node;
    expect(issues(metricSchema, trend)).toEqual([]);
    expect(trend).toMatchObject({
      value: { column: 'value', color: 'bands' },
      colors: { bands: [{ to: 10 }, { from: 10, color: { light: '#FF0000' } }] },
      background: { kind: 'trend', x: 'time', y: 'value' },
    });
  });

  it('writes a Lens gauge with its shape, goal and bands', () => {
    const { node } = officialNode(
      {
        type: 'gauge',
        title: 'CPU',
        value: 72,
        domain: { min: 0, max: 100 },
        target: 80,
        bands: [
          { to: 60, tone: 'success' },
          { to: 100, tone: 'danger' },
        ],
        shape: 'arc',
        lensShape: 'verticalBullet',
      },
      { lensType: 'lnsGauge' }
    );
    expect(issues(gaugeSchema, node)).toEqual([]);
    expect(node).toMatchObject({
      shape: 'verticalBullet',
      data: { rows: [[72, 0, 100, 80]] },
      colors: {
        bands: [
          { from: 0, to: 60 },
          { from: 60, to: 100 },
        ],
      },
    });
  });

  it('writes a heatmap with its rows in the binding’s order and Lens’s bands', () => {
    const { node } = officialNode(
      {
        type: 'heatmap',
        x: { type: 'category', title: 'Hour' },
        y: { title: 'Country', categories: [{ key: 'US' }, { key: 'CN' }] },
        cells: [
          { x: '0', y: 'CN', value: 1 },
          { x: '0', y: 'US', value: 5 },
        ],
        colorScale: { type: 'bands', bands: [{ from: 1, to: 3 }, { from: 3 }] },
      },
      {
        colors: { 'band:0': '#CFE1FF', 'band:1': '#1D3E73' },
        cellLabels: true,
        legend: { show: true, position: 'right' },
        axes: { x: { title: false, tickLabels: true }, y: { title: true } },
      }
    );
    expect(issues(heatmapSchema, node)).toEqual([]);
    expect(node).toMatchObject({
      data: {
        rows: [
          ['0', 'US', 5],
          ['0', 'CN', 1],
        ],
      },
      colors: { bands: [{ from: 1, to: 3 }, { from: 3 }] },
      cellLabels: true,
      axes: { x: { labels: true }, y: { title: 'Country' } },
      legend: { position: 'right' },
    });
  });

  it('lays a Lens metric out as Lens resolves it: default density, an icon on the left', () => {
    const plain = officialNode(
      { type: 'metricTrend', title: 'Visits', value: 12 },
      { lensType: 'lnsMetric' }
    );
    expect(issues(metricSchema, plain.node)).toEqual([]);
    expect(plain.node.layout).toEqual({ density: 'default' });

    const styled = officialNode(
      { type: 'metricTrend', title: 'Visits', value: 12 },
      {
        lensType: 'lnsMetric',
        density: 'compact',
        titlesTextAlign: 'center',
        primaryAlign: 'center',
        secondaryAlign: 'left',
        primaryPosition: 'top',
        valueFontMode: 'fit',
        icon: 'mapMarker',
      }
    );
    expect(issues(metricSchema, styled.node)).toEqual([]);
    expect(styled.node.layout).toEqual({
      density: 'compact',
      labelsAlignment: 'center',
      valueAlignment: 'center',
      secondaryAlignment: 'left',
      valuePosition: 'top',
      valueSizing: 'fill',
      icon: { name: 'marker', alignment: 'left' },
    });

    const legacy = officialNode(
      { type: 'metricTrend', title: 'Visits', value: 12 },
      { lensType: 'lnsMetric', valuesTextAlign: 'left', icon: 'empty', iconAlign: 'right' }
    );
    expect(legacy.node.layout).toEqual({ density: 'default', valueAlignment: 'left' });
  });

  it('draws annotations with Lens’s text, line, icon and range fill, and notes what it prints plainly', () => {
    const { node, unmatched } = officialNode(
      {
        type: 'xyChart',
        x: { type: 'time', interval: { value: 1, unit: 'hour' } },
        series: [
          { label: 'Count', kind: 'line', points: [{ x: '2026-11-03T00:00:00.000Z', y: 1 }] },
        ],
        annotations: [
          {
            key: 'deploy',
            label: 'Deploy',
            text: 'Deploy',
            at: '2026-11-03T00:30:00.000Z',
          },
          {
            key: 'orders:0',
            label: 'Event (taxful_total_price: 310)',
            at: '2026-11-03T00:40:00.000Z',
          },
          {
            key: 'outage',
            label: 'Outage',
            at: '2026-11-03T00:10:00.000Z',
            until: '2026-11-03T00:20:00.000Z',
          },
        ],
      },
      {
        annotations: {
          byAnnotation: {
            deploy: { icon: 'editorComment', lineStyle: 'dashed', lineWidth: 3 },
            orders: { icon: 'triangle', extraFields: ['taxful_total_price'] },
            outage: { outside: true },
          },
        },
      }
    );
    expect(issues(xyChartSchema, node)).toEqual([]);
    expect((node.layers as Array<{ events?: unknown }>)[1]?.events).toEqual([
      {
        kind: 'point',
        at: '2026-11-03T00:30:00.000Z',
        label: 'Deploy',
        text: 'Deploy',
        icon: 'comment',
        line: { width: 3, dash: 'dashed' },
      },
      {
        kind: 'point',
        at: '2026-11-03T00:40:00.000Z',
        label: 'Event (taxful_total_price: 310)',
        icon: 'triangle',
      },
      {
        kind: 'range',
        from: '2026-11-03T00:10:00.000Z',
        to: '2026-11-03T00:20:00.000Z',
        label: 'Outage',
        fill: 'outside',
      },
    ]);
    expect(unmatched).toEqual(['annotation extra fields printed without their field formats']);
  });
});
