/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod';
import {
  datatableConfigSchemaESQL,
  gaugeConfigSchemaESQL,
  heatmapConfigSchemaESQL,
  metricConfigSchemaESQL,
  pieConfigSchemaESQL,
  treemapConfigSchemaESQL,
  xyConfigSchemaESQL,
} from '@kbn/lens-embeddable-utils';
import type {
  ParsedPanel,
  VizType,
} from '../../../../../../../../../../common/siem_migrations/parsers/types';
import type { EsqlColumn } from '../../types';
import { assignXyColumnRoles, buildLensPanel } from './panel_builders';
import type { MigrationDashboardPanel } from './panel_builders';

const QUERY = 'FROM logs-* | STATS count = COUNT(*) BY source, host';

const createParsedPanel = (
  vizType: VizType,
  overrides: Partial<ParsedPanel> = {}
): ParsedPanel => ({
  id: 'panel-1',
  title: 'Test Panel',
  query: 'index=main | stats count by source, host',
  viz_type: vizType,
  position: { x: 1, y: 2, w: 12, h: 6 },
  ...overrides,
});

const createColumns = (names: string[]): EsqlColumn[] =>
  names.map((name, index) => ({
    name,
    type: index === 0 ? 'long' : 'keyword',
  }));

const lensConfig = (panel: MigrationDashboardPanel): Record<string, unknown> => {
  expect(panel.type).toBe('vis');
  if (panel.type !== 'vis') {
    throw new Error('Expected a Lens panel');
  }
  return panel.config as Record<string, unknown>;
};

const expectSchema = (config: unknown, schema: z.ZodType) => {
  const parsed = schema.safeParse(config);
  if (!parsed.success) {
    throw new Error(parsed.error.message);
  }
};

describe('assignXyColumnRoles', () => {
  it('uses the only column as the metric', () => {
    expect(assignXyColumnRoles(['count'], false)).toEqual({ metric: 'count' });
  });

  it('uses the last column as the x axis when two columns are present', () => {
    expect(assignXyColumnRoles(['count', 'host'], false)).toEqual({
      metric: 'count',
      x: 'host',
    });
  });

  it('uses the second-to-last column as the breakdown when more than two columns are present', () => {
    expect(assignXyColumnRoles(['count', 'source', 'host'], false)).toEqual({
      metric: 'count',
      x: 'host',
      breakdown: 'source',
    });
  });

  it('uses the last column as the breakdown for a stacked chart with exactly two columns', () => {
    expect(assignXyColumnRoles(['count', 'host'], true)).toEqual({
      metric: 'count',
      breakdown: 'host',
    });
  });
});

describe('buildLensPanel', () => {
  const xyCases: Array<{ vizType: VizType; seriesType: string }> = [
    { vizType: 'area', seriesType: 'area' },
    { vizType: 'area_stacked', seriesType: 'area_stacked' },
    { vizType: 'bar_vertical', seriesType: 'bar' },
    { vizType: 'bar_horizontal', seriesType: 'bar_horizontal' },
    { vizType: 'bar_vertical_stacked', seriesType: 'bar_stacked' },
    { vizType: 'bar_horizontal_stacked', seriesType: 'bar_horizontal_stacked' },
    { vizType: 'line', seriesType: 'line' },
  ];

  it.each(xyCases)('builds a valid $vizType panel', ({ vizType, seriesType }) => {
    const panel = buildLensPanel(
      QUERY,
      createColumns(['count', 'source', 'host']),
      createParsedPanel(vizType)
    );

    expect(panel).toMatchObject({
      id: 'panel-1',
      type: 'vis',
      grid: { x: 1, y: 2, w: 12, h: 6 },
    });
    const config = lensConfig(panel);
    expectSchema(config, xyConfigSchemaESQL);
    expect(config).toMatchObject({
      type: 'xy',
      title: 'Test Panel',
      layers: [
        {
          type: seriesType,
          data_source: { type: 'esql', query: QUERY },
          x: { column: 'host' },
          y: [{ column: 'count' }],
          breakdown_by: { column: 'source' },
        },
      ],
    });
  });

  it('omits the x axis for a stacked chart with exactly two columns', () => {
    const panel = buildLensPanel(
      QUERY,
      createColumns(['count', 'host']),
      createParsedPanel('bar_vertical_stacked')
    );
    const [layer] = lensConfig(panel).layers as Array<Record<string, unknown>>;
    expect(layer).toMatchObject({
      type: 'bar_stacked',
      y: [{ column: 'count' }],
      breakdown_by: { column: 'host' },
    });
    expect(layer).not.toHaveProperty('x');
  });

  it('builds a valid metric panel', () => {
    const panel = buildLensPanel(QUERY, createColumns(['count']), createParsedPanel('metric'));
    const config = lensConfig(panel);
    expectSchema(config, metricConfigSchemaESQL);
    expect(config).toMatchObject({
      type: 'metric',
      data_source: { type: 'esql', query: QUERY },
      metrics: [{ type: 'primary', column: 'count' }],
    });
  });

  it('builds a valid gauge panel', () => {
    const panel = buildLensPanel(QUERY, createColumns(['count']), createParsedPanel('gauge'));
    const config = lensConfig(panel);
    expectSchema(config, gaugeConfigSchemaESQL);
    expect(config).toMatchObject({
      type: 'gauge',
      metric: { column: 'count' },
    });
  });

  it('builds a valid pie panel from the first and last columns', () => {
    const panel = buildLensPanel(
      QUERY,
      createColumns(['count', 'source', 'host']),
      createParsedPanel('pie')
    );
    const config = lensConfig(panel);
    expectSchema(config, pieConfigSchemaESQL);
    expect(config).toMatchObject({
      type: 'pie',
      metrics: [{ column: 'count' }],
      group_by: [{ column: 'host' }],
    });
  });

  it('builds a donut as a pie with a donut hole', () => {
    const panel = buildLensPanel(
      QUERY,
      createColumns(['count', 'host']),
      createParsedPanel('donut')
    );
    const config = lensConfig(panel);
    expectSchema(config, pieConfigSchemaESQL);
    expect(config).toMatchObject({
      type: 'pie',
      styling: { donut_hole: 'm' },
    });
  });

  it('builds a heatmap with y only when three or more columns are present', () => {
    const panel = buildLensPanel(
      QUERY,
      createColumns(['count', 'source', 'host']),
      createParsedPanel('heatmap')
    );
    const config = lensConfig(panel);
    expectSchema(config, heatmapConfigSchemaESQL);
    expect(config).toMatchObject({
      type: 'heatmap',
      metric: { column: 'count' },
      x: { column: 'host' },
      y: { column: 'source' },
    });

    const twoColumnPanel = buildLensPanel(
      QUERY,
      createColumns(['count', 'host']),
      createParsedPanel('heatmap')
    );
    expect(lensConfig(twoColumnPanel)).not.toHaveProperty('y');
  });

  it('builds a treemap grouped by every column after the metric', () => {
    const panel = buildLensPanel(
      QUERY,
      createColumns(['count', 'source', 'host']),
      createParsedPanel('treemap')
    );
    const config = lensConfig(panel);
    expectSchema(config, treemapConfigSchemaESQL);
    expect(config).toMatchObject({
      type: 'treemap',
      metrics: [{ column: 'count' }],
      group_by: [{ column: 'source' }, { column: 'host' }],
    });
  });

  it('builds a table that lists every column', () => {
    const panel = buildLensPanel(
      QUERY,
      createColumns(['count', 'host']),
      createParsedPanel('table')
    );
    const config = lensConfig(panel);
    expectSchema(config, datatableConfigSchemaESQL);
    expect(config).toMatchObject({
      type: 'data_table',
      metrics: [{ column: 'count' }, { column: 'host' }],
    });
  });

  it('rejects markdown visualizations', () => {
    expect(() =>
      buildLensPanel(QUERY, createColumns(['count']), createParsedPanel('markdown'))
    ).toThrow('Markdown panels are not Lens visualizations');
  });
});
