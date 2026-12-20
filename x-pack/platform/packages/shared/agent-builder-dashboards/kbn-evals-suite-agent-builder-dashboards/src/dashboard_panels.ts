/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import { findLast } from 'lodash';
import {
  isSection,
  type AttachmentPanel,
  type DashboardAttachmentData,
} from '@kbn/agent-builder-dashboards-common';
import { parseVegaSpec } from '@kbn/dashboard-agent-authoring';
import { getQuerySummary } from '@kbn/esql-utils';
import { LENS_EMBEDDABLE_TYPE } from '@kbn/lens-common';
import { VEGA_EMBEDDABLE_TYPE } from '@kbn/vega-constants';

export const GRID_COLUMNS = 48;

/** Plain-object guard for walking untyped tool payloads and panel configs. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Panels that share one coordinate space: the top level, or one section. */
export interface PanelContainer {
  /** `undefined` for the top level. */
  sectionId?: string;
  /** `undefined` for the top level. */
  sectionTitle?: string;
  panels: AttachmentPanel[];
}

export const getPanelContainers = (dashboard: DashboardAttachmentData): PanelContainer[] => [
  { panels: dashboard.panels.filter((widget): widget is AttachmentPanel => !isSection(widget)) },
  ...dashboard.panels.filter(isSection).map(({ id, title, panels }) => ({
    sectionId: id,
    sectionTitle: title,
    panels,
  })),
];

export const getLeafPanels = (dashboard: DashboardAttachmentData): AttachmentPanel[] =>
  getPanelContainers(dashboard).flatMap(({ panels }) => panels);

export const getSectionTitles = (dashboard: DashboardAttachmentData): string[] =>
  dashboard.panels.filter(isSection).map(({ title }) => title);

/** Lens chart type (`metric`, `xy`, …) for Lens panels, the embeddable type otherwise. */
export const getPanelKind = ({ type, config }: AttachmentPanel): string =>
  type === LENS_EMBEDDABLE_TYPE && typeof config.type === 'string' ? config.type : type;

const SUMMARY_KINDS = new Set(['metric', 'gauge']);
const NON_CHART_KINDS = new Set(['markdown']);

export const isSummaryPanel = (panel: AttachmentPanel): boolean =>
  SUMMARY_KINDS.has(getPanelKind(panel));

export const isChartPanel = (panel: AttachmentPanel): boolean =>
  !NON_CHART_KINDS.has(getPanelKind(panel));

const getDataSourceQuery = (value: unknown): string | undefined =>
  isRecord(value) && isRecord(value.data_source) && typeof value.data_source.query === 'string'
    ? value.data_source.query
    : undefined;

/** Every ES|QL query behind a Lens panel: the root data source and each layer's. */
export const getPanelQueries = ({ config }: AttachmentPanel): string[] => {
  const layers = Array.isArray(config.layers) ? config.layers : [];
  return [config, ...layers]
    .map(getDataSourceQuery)
    .filter((query): query is string => query !== undefined);
};

const STATS_COMMAND = 'stats';

// A `STATS` outputs only its own columns, so what an earlier one groups by labels no row of the
// result: the later one drops that column or computes a new one under its name.
const getResultGroupings = (query: string): string[] => {
  const lastStats = findLast(
    Parser.parse(query).root.commands,
    ({ name }) => name === STATS_COMMAND
  );
  const resultStart = lastStats?.location.min ?? 0;
  return Array.from(getQuerySummary(query).grouping ?? [])
    .filter(({ arg }) => arg.location.min >= resultStart)
    .map(({ field }) => field);
};

/** Columns the result of any of the panel's queries groups by: the assigned name, else the expression text. */
export const getGroupByColumns = (panel: AttachmentPanel): ReadonlySet<string> =>
  new Set(getPanelQueries(panel).flatMap(getResultGroupings));

const ESQL_URL_TYPE = 'esql';

/** The data a panel reads: ES|QL queries, and the `index` of Vega Elasticsearch queries. */
export interface PanelDataSources {
  queries: string[];
  indices: string[];
}

const mergeSources = (sources: PanelDataSources[]): PanelDataSources => ({
  queries: sources.flatMap(({ queries }) => queries),
  indices: sources.flatMap(({ indices }) => indices),
});

/** Every Vega `data.url`: ES|QL ones (`%type%: esql`) by query, Elasticsearch ones by `index`. */
const collectVegaDataSources = (value: unknown): PanelDataSources => {
  if (Array.isArray(value)) {
    return mergeSources(value.map(collectVegaDataSources));
  }
  if (!isRecord(value)) {
    return { queries: [], indices: [] };
  }
  const { url } = value;
  const own: PanelDataSources = { queries: [], indices: [] };
  if (isRecord(url) && url['%type%'] === ESQL_URL_TYPE && typeof url.query === 'string') {
    own.queries.push(url.query);
  } else if (isRecord(url) && typeof url.index === 'string') {
    own.indices.push(url.index);
  }
  return mergeSources([own, ...Object.values(value).map(collectVegaDataSources)]);
};

/** The data behind a Lens or Vega panel. */
export const getPanelDataSources = (panel: AttachmentPanel): PanelDataSources =>
  panel.type === VEGA_EMBEDDABLE_TYPE
    ? collectVegaDataSources(parseVegaSpec(panel.config.spec))
    : { queries: getPanelQueries(panel), indices: [] };

/** The data sources of many panels, merged. */
export const mergePanelDataSources = (panels: AttachmentPanel[]): PanelDataSources =>
  mergeSources(panels.map(getPanelDataSources));

export const normalizeQuery = (query: string): string => query.replace(/\s+/g, ' ').trim();

/** One key per set of queries, so panels running the same ES|QL compare equal. */
export const getPanelQueryKey = (queries: readonly string[]): string =>
  queries.map(normalizeQuery).sort().join('\n');

export const TIME_SLIDER_CONTROL = 'time_slider_control';
export const RANGE_SLIDER_CONTROL = 'range_slider_control';

const KEYWORD_SUFFIX = '.keyword';

/** The field a `.keyword` multi-field belongs to; other names are returned as they are. */
export const withoutKeyword = (field: string): string =>
  field.endsWith(KEYWORD_SUFFIX) ? field.slice(0, -KEYWORD_SUFFIX.length) : field;

const STATS_BY = /\bSTATS\b[^|]*?\bBY\s+([^|]+)/i;

/** Stored controls of a dashboard: `pinned_panels` entries that are plain objects. */
export const getControls = (dashboard: DashboardAttachmentData): Array<Record<string, unknown>> =>
  (dashboard.pinned_panels ?? []).filter(isRecord);

/** Fields a control filters on: the `STATS … BY` targets of its ES|QL, or its DSL field. */
export const getControlFields = (control: Record<string, unknown>): string[] => {
  const config = isRecord(control.config) ? control.config : {};
  if (typeof config.esql_query === 'string') {
    const byClause = STATS_BY.exec(config.esql_query)?.[1] ?? '';
    return byClause
      .split(',')
      .map((field) => field.replace(/`/g, '').trim())
      .filter((field) => field.length > 0);
  }
  const field = config.field_name ?? config.field;
  return typeof field === 'string' ? [field] : [];
};

/** Reading order inside a container: top to bottom, then left to right. */
export const byReadingOrder = (a: AttachmentPanel, b: AttachmentPanel): number =>
  a.grid.y - b.grid.y || a.grid.x - b.grid.x;

/** `x,y wxh`, the grid as the evaluators print it. */
export const formatGrid = ({ x, y, w, h }: AttachmentPanel['grid']): string =>
  `${x},${y} ${w}x${h}`;

const formatPanel = (panel: AttachmentPanel, indent: string): string => {
  const { id, config, grid } = panel;
  const title = typeof config.title === 'string' ? ` "${config.title}"` : '';
  return [
    `${indent}[${id}] ${getPanelKind(panel)} grid=${grid.x},${grid.y},${grid.w}x${grid.h}${title}`,
    ...getPanelQueries(panel).map((query) => `${indent}    esql: ${normalizeQuery(query)}`),
  ].join('\n');
};

const formatControls = (dashboard: DashboardAttachmentData): string => {
  const controls = getControls(dashboard);
  const fields = controls.flatMap(getControlFields);
  return `  controls: ${controls.length}${fields.length > 0 ? ` (${fields.join(', ')})` : ''}`;
};

/** Compact rendering for logs: one line per panel with its grid and ES|QL. */
export const formatDashboard = (dashboard: DashboardAttachmentData): string =>
  [
    `  title: ${dashboard.title}`,
    ...dashboard.panels.map((widget) =>
      isSection(widget)
        ? [
            `  section "${widget.title}" y=${widget.grid.y}`,
            ...widget.panels.map((panel) => formatPanel(panel, '    ')),
          ].join('\n')
        : formatPanel(widget, '  ')
    ),
    formatControls(dashboard),
  ].join('\n');

export interface DecoratedTableColumn {
  entry: Record<string, unknown>;
  /** The bound column, or the entry's path when it has none. */
  name: string;
  path: string;
}

/**
 * Columns of a data table with a cell decoration: a badge, a colored value or background,
 * or a bar. `undefined` for any other kind.
 */
export const getDecoratedTableColumns = (
  panel: AttachmentPanel
): DecoratedTableColumn[] | undefined =>
  getPanelKind(panel) === 'data_table'
    ? (['rows', 'metrics'] as const).flatMap((key) => {
        const value = panel.config[key];
        const entries: unknown[] = Array.isArray(value) ? value : [];
        return entries.flatMap((entry, index): DecoratedTableColumn[] => {
          const path = `${key}[${index}]`;
          return isRecord(entry) && entry.apply_color_to !== undefined
            ? [{ entry, name: typeof entry.column === 'string' ? entry.column : path, path }]
            : [];
        });
      })
    : undefined;
