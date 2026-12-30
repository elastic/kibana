/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chartsPack } from '@elastic/isomer-primitives-charts';
import type { XyChartNode } from '@elastic/isomer-primitives-charts/schema';
import { createKibanaIsomerRuntime } from '@kbn/isomer';
import { componentsPack } from '@kbn/isomer-components';
import { euiDarkVars, euiLightVars } from '@kbn/ui-theme';
import type { EvidenceChart } from '@kbn/agentic-investigations-impact';
import {
  MAX_EVIDENCE_CHART_POINTS,
  MAX_EVIDENCE_CHART_SERIES,
} from '@kbn/agentic-investigations-impact';
import { evidenceChartToXyChart } from './evidence_chart_node';

const runtime = createKibanaIsomerRuntime({ packs: [componentsPack, chartsPack] });

const errorRate = (overrides: Partial<EvidenceChart> = {}): EvidenceChart => ({
  type: 'line',
  title: 'Checkout error rate',
  x_axis: { type: 'time' },
  y_axis: { label: 'Errors', unit: 'percent' },
  series: [
    {
      name: 'checkout',
      points: [
        { x: '2026-11-03T14:05:00Z', y: 12 },
        { x: '2026-11-03T14:00:00Z', y: 1 },
      ],
    },
    { name: 'payments-api', points: [{ x: '2026-11-03T14:05:00Z', y: 30 }] },
  ],
  ...overrides,
});

const toNode = (chart: EvidenceChart): XyChartNode => {
  const node = evidenceChartToXyChart(chart);
  expect(runtime.validate({ type: 'view', body: [node] }).errors).toEqual([]);
  return node;
};

const T0 = Date.UTC(2026, 10, 3, 14, 0);
const T5 = Date.UTC(2026, 10, 3, 14, 5);

describe('evidenceChartToXyChart', () => {
  it('puts one row per time in time order, one column per series, and a missing point as null', () => {
    const node = toNode(errorRate());
    expect(node.data.columns.map(({ label, type }) => [label, type])).toEqual([
      ['Time', 'date'],
      ['checkout', 'number'],
      ['payments-api', 'number'],
    ]);
    expect(node.data.rows).toEqual([
      [T0, 1, null],
      [T5, 12, 30],
    ]);
    expect(node.layers).toEqual([
      {
        kind: 'data',
        mark: 'line',
        x: 'x',
        y: [{ column: 'series0' }, { column: 'series1' }],
      },
    ]);
    expect(node.axes).toEqual({ x: { scale: 'temporal' }, y: { title: 'Errors' } });
    expect(node.losses).toBeUndefined();
  });

  it('asks Slack to thin past its point limit and caption annotations, and fills no gap', () => {
    const node = toNode(errorRate());
    expect(node.slack).toEqual({ thin: true, annotations: 'below', summary: 'none' });
    expect(node).not.toHaveProperty('style');
  });

  it.each([
    ['number', 1234.5, '1,234.5'],
    ['percent', 0.84, '0.84%'],
    ['bytes', 2048, '2 kB'],
    ['ms', 250, '250 ms'],
    ['s', 90, '1.5 min'],
  ] as const)('prints %s values in their unit', (unit, y, printed) => {
    const node = toNode(
      errorRate({
        y_axis: { unit },
        series: [{ name: 'value', points: [{ x: '2026-11-03T14:00:00Z', y }] }],
      })
    );
    expect(runtime.surfaces.text.render({ type: 'view', body: [node] })).toContain(printed);
  });

  it('prints times in UTC, as the rest of the message does', () => {
    const text = runtime.surfaces.text.render({ type: 'view', body: [toNode(errorRate())] });
    expect(text).toContain('Nov 3, 14:05 UTC');
  });

  it('reads an ISO date or a date-time with no offset as UTC', () => {
    const node = toNode(
      errorRate({
        series: [
          {
            name: 'checkout',
            points: [
              { x: '2026-11-03', y: 1 },
              { x: '2026-11-03 14:05', y: 2 },
              { x: '2026-11-03T14:00:00+01:00', y: 3 },
            ],
          },
        ],
      })
    );
    expect(node.data.rows).toEqual([
      [Date.UTC(2026, 10, 3), 1],
      [Date.UTC(2026, 10, 3, 13), 3],
      [T5, 2],
    ]);
  });

  it('draws a time axis with no value at a time as categories, in the order given, and records it', () => {
    const node = toNode(
      errorRate({
        series: [
          {
            name: 'checkout',
            points: [
              { x: 'after deploy', y: 12 },
              { x: 'before deploy', y: 1 },
            ],
          },
        ],
      })
    );
    expect(node.data.columns[0]).toMatchObject({ type: 'string', label: 'Time' });
    expect(node.data.rows).toEqual([
      ['after deploy', 12],
      ['before deploy', 1],
    ]);
    expect(node.axes?.x).toEqual({ scale: 'ordinal' });
    expect(node.losses).toEqual([
      expect.objectContaining({ kind: 'approximated', path: 'x_axis.type' }),
    ]);
  });

  it('leaves out a point that is not at a time, keeps the time axis and its annotations, and records it', () => {
    const node = toNode(
      errorRate({
        series: [
          {
            name: 'checkout',
            points: [
              { x: '2026-11-03T14:00:00Z', y: 1 },
              { x: 'now', y: 12 },
            ],
          },
        ],
        annotations: [{ x: '2026-11-03T14:00:00Z', label: 'Deployed' }],
      })
    );
    expect(node.data.rows).toEqual([[T0, 1]]);
    expect(node.axes?.x).toEqual({ scale: 'temporal' });
    expect(node.layers).toHaveLength(2);
    expect(node.losses).toEqual([expect.objectContaining({ kind: 'dropped', path: 'series' })]);
  });

  it('marks a range whose end is not a time at its start, and records it', () => {
    const node = toNode(
      errorRate({
        annotations: [{ x: '2026-11-03T14:00:00Z', x_end: 'ongoing', label: 'Outage' }],
      })
    );
    expect(node.layers[1]).toMatchObject({ events: [{ kind: 'point', at: T0, label: 'Outage' }] });
    expect(node.losses).toEqual([
      expect.objectContaining({ kind: 'approximated', path: 'annotations' }),
    ]);
  });

  it('marks annotations at their times in the accent color, a point with a dot, a range at 10% opacity, a reversed range in order, and drops one not at a time', () => {
    const accent = { light: euiLightVars.euiColorAccent, dark: euiDarkVars.euiColorAccent };
    const translucentAccent = { light: `${accent.light}1A`, dark: `${accent.dark}1A` };
    const node = toNode(
      errorRate({
        annotations: [
          { x: '2026-11-03T14:02:00Z', label: 'payments-api deploy' },
          { x: '2026-11-03T14:05:00Z', x_end: '2026-11-03T14:00:00Z', label: 'Pool exhausted' },
          { x: 'later', label: 'Rollback' },
        ],
      })
    );
    expect(node.layers[1]).toEqual({
      kind: 'annotations',
      events: [
        {
          kind: 'point',
          at: Date.UTC(2026, 10, 3, 14, 2),
          label: 'payments-api deploy',
          icon: 'circle',
          color: accent,
        },
        { kind: 'range', from: T0, to: T5, label: 'Pool exhausted', color: translucentAccent },
      ],
    });
    expect(node.losses).toEqual([
      expect.objectContaining({ kind: 'dropped', path: 'annotations' }),
    ]);
  });

  it('drops annotations on a category axis, and records it', () => {
    const node = toNode(
      errorRate({
        x_axis: { type: 'category', label: 'Service' },
        series: [{ name: 'errors', points: [{ x: 'checkout', y: 12 }] }],
        annotations: [{ x: 'checkout', label: 'Deployed' }],
      })
    );
    expect(node.layers).toHaveLength(1);
    expect(node.axes?.x).toEqual({ scale: 'ordinal', title: 'Service' });
    expect(node.data.columns[0]).toMatchObject({ label: 'Service', type: 'string' });
    expect(node.losses).toEqual([
      expect.objectContaining({ kind: 'dropped', path: 'annotations' }),
    ]);
  });

  it('stacks bars when asked, and never lines', () => {
    expect(toNode(errorRate({ type: 'bar', stacked: true })).layers[0]).toMatchObject({
      mark: 'bar',
      stack: 'stacked',
    });
    expect(toNode(errorRate({ stacked: true })).layers[0]).not.toHaveProperty('stack');
  });

  it('keeps the last of two points at one x in a series, and records it', () => {
    const node = toNode(
      errorRate({
        series: [
          {
            name: 'checkout',
            points: [
              { x: '2026-11-03T14:00:00Z', y: 1 },
              { x: '2026-11-03T14:00:00Z', y: 2 },
            ],
          },
        ],
      })
    );
    expect(node.data.rows).toEqual([[T0, 2]]);
    expect(node.losses).toEqual([expect.objectContaining({ kind: 'dropped', path: 'series' })]);
  });

  it('names an unnamed series by its place', () => {
    const node = toNode(errorRate({ series: [{ name: '', points: [{ x: 'a', y: 1 }] }] }));
    expect(node.data.columns[1].label).toBe('Series 1');
  });

  it('validates the largest chart the evidence schema allows', () => {
    toNode(
      errorRate({
        series: Array.from({ length: MAX_EVIDENCE_CHART_SERIES }, (_, index) => ({
          name: `service-${index}`,
          points: Array.from({ length: MAX_EVIDENCE_CHART_POINTS }, (__, minute) => ({
            x: new Date(T0 + (minute + index) * 60_000).toISOString(),
            y: minute,
          })),
        })),
      })
    );
  });
});
