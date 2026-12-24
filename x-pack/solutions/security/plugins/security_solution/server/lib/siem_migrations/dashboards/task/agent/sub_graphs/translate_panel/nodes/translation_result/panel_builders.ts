/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GridData } from '@kbn/as-code-dashboard-schema';
import {
  lensApiConfigSchemaESQL,
  type DatatableConfigInput,
  type GaugeConfigInput,
  type HeatmapConfigInput,
  type LensApiConfigInput,
  type MetricConfigInput,
  type PieConfigInput,
  type TreemapConfigInput,
  type XYConfigInput,
  type XYLayer,
} from '@kbn/lens-embeddable-utils';
import type {
  ParsedPanel,
  VizType,
} from '../../../../../../../../../../common/siem_migrations/parsers/types';
import type { EsqlColumn } from '../../types';

/** Lens panels are registered on the dashboard schema as `vis`, not the saved-object type `lens`. */
const LENS_PANEL_TYPE = 'vis' as const;

type LensPanelConfig = Extract<
  LensApiConfigInput,
  { type: 'xy' | 'metric' | 'gauge' | 'pie' | 'heatmap' | 'data_table' | 'treemap' }
>;

export type MigrationDashboardPanel =
  | {
      id: string;
      type: typeof LENS_PANEL_TYPE;
      grid: GridData;
      config: LensPanelConfig;
    }
  | {
      id: string;
      type: 'markdown';
      grid: GridData;
      config: { title?: string; content: string };
    };

type XySeriesType = Extract<
  XYLayer['type'],
  | 'area'
  | 'area_stacked'
  | 'bar'
  | 'bar_horizontal'
  | 'bar_stacked'
  | 'bar_horizontal_stacked'
  | 'line'
>;

const XY_SERIES_TYPE: Record<
  | 'area'
  | 'area_stacked'
  | 'bar_horizontal'
  | 'bar_horizontal_stacked'
  | 'bar_vertical'
  | 'bar_vertical_stacked'
  | 'line',
  XySeriesType
> = {
  area: 'area',
  area_stacked: 'area_stacked',
  bar_horizontal: 'bar_horizontal',
  bar_horizontal_stacked: 'bar_horizontal_stacked',
  bar_vertical: 'bar',
  bar_vertical_stacked: 'bar_stacked',
  line: 'line',
};

const esqlDataSource = (query: string) => ({ type: 'esql' as const, query });

const columnRef = (column: string) => ({ column });

/** Grid position taken from the parsed Splunk panel. */
export const buildGrid = (parsedPanel: ParsedPanel): GridData => ({
  x: parsedPanel.position.x,
  y: parsedPanel.position.y,
  w: parsedPanel.position.w,
  h: parsedPanel.position.h,
});

/**
 * Column roles used by the XY builders.
 * The first column is the metric and the last is the x axis. Stacked and line charts with more
 * than two columns use the second-to-last column as the breakdown. A stacked chart with exactly
 * two columns uses the last column as both the x axis and the breakdown.
 */
export const assignXyColumnRoles = (
  columnNames: string[],
  vizType: string
): { metric?: string; x?: string; breakdown?: string } => {
  const metric = columnNames[0];
  const x = columnNames.length > 1 ? columnNames[columnNames.length - 1] : undefined;
  const stackedOrLine = vizType.includes('stacked') || vizType.includes('line');
  const breakdown =
    columnNames.length > 2 && stackedOrLine
      ? columnNames[columnNames.length - 2]
      : vizType.includes('stacked') && columnNames.length === 2
        ? columnNames[columnNames.length - 1]
        : undefined;
  return {
    metric,
    ...(x ? { x } : {}),
    ...(breakdown ? { breakdown } : {}),
  };
};

const lensPanel = (parsedPanel: ParsedPanel, config: LensPanelConfig): MigrationDashboardPanel => {
  // Schema failures throw so the translation node can replace this panel with markdown.
  lensApiConfigSchemaESQL.parse(config);
  return {
    id: parsedPanel.id,
    type: LENS_PANEL_TYPE,
    grid: buildGrid(parsedPanel),
    config,
  };
};

const buildXyPanel = (
  seriesType: XySeriesType,
  vizType: string,
  query: string,
  columnNames: string[],
  parsedPanel: ParsedPanel
): MigrationDashboardPanel => {
  const { metric, x, breakdown } = assignXyColumnRoles(columnNames, vizType);
  const config: XYConfigInput = {
    type: 'xy',
    title: parsedPanel.title,
    layers: [
      {
        type: seriesType,
        data_source: esqlDataSource(query),
        y: metric ? [columnRef(metric)] : [],
        ...(x ? { x: columnRef(x) } : {}),
        ...(breakdown ? { breakdown_by: columnRef(breakdown) } : {}),
      },
    ],
  };
  return lensPanel(parsedPanel, config);
};

const buildMetricPanel = (
  query: string,
  columnNames: string[],
  parsedPanel: ParsedPanel
): MigrationDashboardPanel => {
  const metric = columnNames[0];
  if (!metric) {
    throw new Error('Metric visualization requires at least one column');
  }
  const config: MetricConfigInput = {
    type: 'metric',
    title: parsedPanel.title,
    data_source: esqlDataSource(query),
    metrics: [{ type: 'primary', column: metric }],
  };
  return lensPanel(parsedPanel, config);
};

const buildGaugePanel = (
  query: string,
  columnNames: string[],
  parsedPanel: ParsedPanel
): MigrationDashboardPanel => {
  const metric = columnNames[0];
  if (!metric) {
    throw new Error('Gauge visualization requires at least one column');
  }
  const config: GaugeConfigInput = {
    type: 'gauge',
    title: parsedPanel.title,
    data_source: esqlDataSource(query),
    metric: columnRef(metric),
    styling: { shape: { type: 'semi_circle' } },
  };
  return lensPanel(parsedPanel, config);
};

const buildPiePanel = (
  isDonut: boolean,
  query: string,
  columnNames: string[],
  parsedPanel: ParsedPanel
): MigrationDashboardPanel => {
  const metric = columnNames[0];
  if (!metric) {
    throw new Error('Pie visualization requires at least one column');
  }
  const group = columnNames.length > 1 ? columnNames[columnNames.length - 1] : undefined;
  const config: PieConfigInput = {
    type: 'pie',
    title: parsedPanel.title,
    data_source: esqlDataSource(query),
    metrics: [columnRef(metric)],
    ...(group ? { group_by: [columnRef(group)] } : {}),
    ...(isDonut ? { styling: { donut_hole: 'm' } } : {}),
  };
  return lensPanel(parsedPanel, config);
};

const buildHeatmapPanel = (
  query: string,
  columnNames: string[],
  parsedPanel: ParsedPanel
): MigrationDashboardPanel => {
  const metric = columnNames[0];
  const x = columnNames.length > 1 ? columnNames[columnNames.length - 1] : metric;
  if (!metric || !x) {
    throw new Error('Heatmap visualization requires at least one column');
  }
  const y = columnNames.length > 2 ? columnNames[columnNames.length - 2] : undefined;
  const config: HeatmapConfigInput = {
    type: 'heatmap',
    title: parsedPanel.title,
    data_source: esqlDataSource(query),
    metric: columnRef(metric),
    x: columnRef(x),
    ...(y ? { y: columnRef(y) } : {}),
  };
  return lensPanel(parsedPanel, config);
};

const buildTreemapPanel = (
  query: string,
  columnNames: string[],
  parsedPanel: ParsedPanel
): MigrationDashboardPanel => {
  const metric = columnNames[0];
  if (!metric) {
    throw new Error('Treemap visualization requires at least one column');
  }
  // The last column is not a group level. More than two non-collapsed groups fail the treemap schema.
  const groups = columnNames.slice(1, -1);
  const config: TreemapConfigInput = {
    type: 'treemap',
    title: parsedPanel.title,
    data_source: esqlDataSource(query),
    metrics: [columnRef(metric)],
    ...(groups.length ? { group_by: groups.map(columnRef) } : {}),
  };
  return lensPanel(parsedPanel, config);
};

const buildTablePanel = (
  query: string,
  columnNames: string[],
  parsedPanel: ParsedPanel
): MigrationDashboardPanel => {
  const [metric, ...rows] = columnNames;
  const config: DatatableConfigInput = {
    type: 'data_table',
    title: parsedPanel.title,
    data_source: esqlDataSource(query),
    ...(metric ? { metrics: [columnRef(metric)] } : {}),
    ...(rows.length ? { rows: rows.map(columnRef) } : {}),
  };
  return lensPanel(parsedPanel, config);
};

const isXyVizType = (vizType: VizType): vizType is keyof typeof XY_SERIES_TYPE =>
  vizType in XY_SERIES_TYPE;

/** Builds a Lens API panel for a translated visualization. Markdown panels are built separately. */
export const buildLensPanel = (
  query: string,
  columns: EsqlColumn[],
  parsedPanel: ParsedPanel
): MigrationDashboardPanel => {
  const columnNames = columns.map(({ name }) => name);
  const { viz_type: vizType } = parsedPanel;

  if (isXyVizType(vizType)) {
    return buildXyPanel(XY_SERIES_TYPE[vizType], vizType, query, columnNames, parsedPanel);
  }

  switch (vizType) {
    case 'metric':
      return buildMetricPanel(query, columnNames, parsedPanel);
    case 'gauge':
      return buildGaugePanel(query, columnNames, parsedPanel);
    case 'pie':
      return buildPiePanel(false, query, columnNames, parsedPanel);
    case 'donut':
      return buildPiePanel(true, query, columnNames, parsedPanel);
    case 'heatmap':
      return buildHeatmapPanel(query, columnNames, parsedPanel);
    case 'treemap':
      return buildTreemapPanel(query, columnNames, parsedPanel);
    case 'table':
      return buildTablePanel(query, columnNames, parsedPanel);
    case 'markdown':
      throw new Error('Markdown panels are not Lens visualizations');
    default: {
      const unsupported: never = vizType;
      throw new Error(`Unsupported visualization type "${unsupported}"`);
    }
  }
};
