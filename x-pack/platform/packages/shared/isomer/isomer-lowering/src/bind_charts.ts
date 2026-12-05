/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Binds a planned dashboard to the official charts pack (`@elastic/isomer-primitives-charts`): `xyChart`,
// `partitionChart`, `metric`, `gauge`, `heatmap` and `dataTable`. Each chart binds to rows first, then
// `officialNode` writes the node with its Lens presentation. Nodes are plain JSON; the runtime that holds the pack
// validates them. A panel the binding cannot carry faithfully is refused, never drawn wrong.

import { type EsqlResponse, type ExecuteEsql, tableCell } from './esql_response';
import type { Dimension, PlannedDashboard, PlannedPanel, TimeRange } from './dashboard';
import type {
  AdaptiveChart,
  AdaptiveDatatableChart,
  AdaptiveGaugeChart,
  AdaptiveHeatmapChart,
  AdaptiveMetricChart,
  AdaptivePartitionChart,
  AdaptiveXyChart,
} from './kibana/model/adaptive_lens';
import type { ValueFormatter } from './kibana/model/formatter';
import { bindAnnotations } from './lens_annotations';
import { lensCellColors } from './lens_palette';
import { bindNestedTreemap, isNestedTreemap } from './nested_treemap';
import { applyLensState, presentationHints, stampTimeZone } from './lens_presentation';
import { officialNode } from './official_nodes';

/** A predicate in the charts pack's selection contract. */
type Predicate =
  | { field: string; value: string | number | boolean }
  | { field: string; range: { gte: number | string; lt: number | string } };

export type ChartNode = { type: string } & Record<string, unknown>;

export type PanelOutcome =
  /** Bound to a pack node whose `id` is the panel id; `notes` names what of Kibana's styling no field carries. */
  | { status: 'converted'; nodeType: string; notes?: string[] }
  /** The panel holds something no node can carry faithfully, so it gets no node rather than a wrong one. */
  | { status: 'refused'; nodeType: string; reasons: string[] }
  /** The Lens chart kind or layout maps to none of the six types. */
  | { status: 'outside'; reason: string }
  /** The query or binding failed. */
  | { status: 'failed'; reason: string }
  /** The query returned no rows, so no node could be built. */
  | { status: 'empty' };

export interface ChartPanelReport {
  panelId: string;
  title: string;
  chartKind: string;
  outcome: PanelOutcome;
  esql: string;
}

export interface ChartsDashboard {
  composition: { type: 'view'; title: string; body: ChartNode[] };
  panels: ChartPanelReport[];
}

/** What binding found: reasons to refuse the panel, and presentation for `officialNode`. */
interface Binding {
  refuse: string[];
  hint: Record<string, unknown>;
}

const SELECT = 'dashboard/select';

const MISSING = '(missing)';

const keyOfValue = (value: unknown): string =>
  value === null || value === undefined ? MISSING : value === '' ? '(empty)' : String(value);

const columnIndex = ({ columns }: EsqlResponse, name: string): number => {
  const index = columns.findIndex((column) => column.name === name);
  if (index < 0) {
    throw new Error(
      `column ${name} is not in the response (${columns.map((c) => c.name).join(', ')})`
    );
  }
  return index;
};

const numberOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** Lens's formatter as the pack's `format`, and what of it the pack cannot carry. */
const toFormat = (
  format: ValueFormatter | undefined,
  { refuse }: Binding
): Record<string, unknown> | undefined => {
  if (!format) {
    return undefined;
  }
  const { kind, precision, optionalDecimals, compact, prefix, suffix, unit, template } = format;
  if (template) {
    refuse.push(`format template ${template}`);
  }
  // The pack prints up to two decimals for a number and one otherwise, as `0,0.[00]` does in Lens.
  const packMaximum = kind === 'percent' || kind === 'bytes' || kind === 'duration' ? 1 : 2;
  if (optionalDecimals && precision !== undefined && precision !== packMaximum) {
    refuse.push(`up to ${precision} optional decimals, where the pack prints up to ${packMaximum}`);
  }
  const digits = precision === undefined || optionalDecimals ? {} : { precision };
  const affixes = { ...(prefix ? { prefix } : {}), ...(suffix ? { suffix } : {}) };
  switch (kind) {
    case 'percent':
      return { style: 'percent', ...digits, ...affixes };
    case 'bytes':
      return { style: 'bytes', ...digits, ...affixes };
    case 'duration':
      return { style: 'duration', ...digits, ...affixes };
    case 'custom':
      refuse.push('custom format');
      return undefined;
    default:
      return {
        style: 'number',
        ...digits,
        ...(compact ? { compact: true } : {}),
        ...(unit ? { suffix: unit } : {}),
        ...affixes,
      };
  }
};

const withFormat = (
  format: ValueFormatter | undefined,
  binding: Binding
): { format?: Record<string, unknown> } => {
  const mapped = toFormat(format, binding);
  return mapped ? { format: mapped } : {};
};

const GRANULARITY_STEPS: Array<[number, string]> = [
  [365 * 86_400_000, 'year'],
  [28 * 86_400_000, 'month'],
  [86_400_000, 'day'],
  [3_600_000, 'hour'],
  [60_000, 'minute'],
];

const INTERVAL_UNITS: Array<[number, string]> = [
  [604_800_000, 'week'],
  [86_400_000, 'day'],
  [3_600_000, 'hour'],
  [60_000, 'minute'],
  [1_000, 'second'],
  [1, 'millisecond'],
];

/** A bucket width in milliseconds as the largest unit it is a whole number of. */
const intervalOf = (intervalMs: number) => {
  const [ms, unit] = INTERVAL_UNITS.find(([size]) => intervalMs % size === 0)!;
  return { value: intervalMs / ms, unit };
};

const granularityOf = (intervalMs: number): string =>
  GRANULARITY_STEPS.find(([ms]) => intervalMs >= ms)?.[1] ?? 'second';

const termPredicates = (dimension: Dimension | undefined, raw: unknown): Predicate[] =>
  dimension?.kind === 'terms' &&
  (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean')
    ? [{ field: dimension.field, value: raw }]
    : [];

const bucketPredicates = (dimension: Dimension | undefined, key: string): Predicate[] => {
  if (dimension?.kind === 'date_histogram') {
    return [
      {
        field: dimension.field,
        range: { gte: key, lt: new Date(Date.parse(key) + dimension.intervalMs).toISOString() },
      },
    ];
  }
  if (dimension?.kind === 'histogram') {
    const gte = Number(key);
    return Number.isFinite(gte)
      ? [{ field: dimension.field, range: { gte, lt: gte + dimension.width } }]
      : [];
  }
  return [];
};

const selectionFor = (panelId: string, on: Record<string, Record<string, Predicate[]>>) => {
  const bound = Object.fromEntries(
    Object.entries(on)
      .map(
        ([dimension, byKey]) =>
          [
            dimension,
            Object.fromEntries(Object.entries(byKey).filter(([, p]) => p.length > 0)),
          ] as const
      )
      .filter(([, byKey]) => Object.keys(byKey).length > 0)
  );
  return {
    name: SELECT,
    context: { panelId },
    ...(Object.keys(bound).length > 0 ? { on: bound } : {}),
  };
};

const heading = (title: string) => (title ? { title } : {});

const bindXy = (
  panel: PlannedPanel,
  chart: AdaptiveXyChart,
  response: EsqlResponse,
  title: string,
  binding: Binding,
  window: TimeRange | undefined
): ChartNode => {
  const xIndex = columnIndex(response, chart.xAxis.id);
  const xDimension = panel.dimensions[chart.xAxis.id];
  const split = chart.series[0]?.splitOnField;
  const splitIndex = split === undefined ? undefined : columnIndex(response, split);

  const isTime = xDimension?.kind === 'date_histogram';
  const isNumber = !isTime && xDimension?.kind === 'histogram';
  const xOf = (raw: unknown): string | number =>
    isNumber ? Number(raw) : isTime ? new Date(String(raw)).toISOString() : keyOfValue(raw);
  const width = isNumber ? (xDimension as { width: number }).width : undefined;
  if (width && response.values.some((row) => Number(row[xIndex]) % width !== 0)) {
    binding.refuse.push(`x values that do not start bins ${width} wide`);
  }

  const hasRight = chart.series.some(({ axis }) => axis === 'right');
  interface Series {
    key: string;
    label: string;
    kind?: string;
    axis?: string;
    points: Array<{ x: string | number; y: number | null }>;
    raw: unknown;
  }
  const series: Series[] = [];
  if (splitIndex !== undefined) {
    const yIndex = columnIndex(response, chart.series[0]!.id);
    const bySplit = new Map<string, Series>();
    for (const row of response.values) {
      const key = keyOfValue(row[splitIndex]);
      const entry = bySplit.get(key) ?? { key, label: key, points: [], raw: row[splitIndex] };
      entry.points.push({ x: xOf(row[xIndex]), y: numberOrNull(row[yIndex]) });
      bySplit.set(key, entry);
    }
    series.push(...bySplit.values());
    if (chart.series.length > 1) {
      binding.refuse.push(`series beyond the first with a split (${chart.series.length - 1})`);
    }
  } else {
    for (const ref of chart.series) {
      const yIndex = columnIndex(response, ref.id);
      series.push({
        key: ref.id,
        label: ref.label || ref.id,
        ...(ref.kind && ref.kind !== chart.mode ? { kind: ref.kind } : {}),
        ...(ref.axis === 'right' ? { axis: 'y2' } : {}),
        points: response.values.map((row) => ({
          x: xOf(row[xIndex]),
          y: numberOrNull(row[yIndex]),
        })),
        raw: undefined,
      });
    }
  }

  const kindOf = (kind: string | undefined) => kind ?? chart.mode;
  const categories =
    isTime || isNumber ? [] : [...new Set(response.values.map((row) => keyOfValue(row[xIndex])))];
  const horizontal = chart.orientation === 'horizontal';
  const canHorizontal =
    horizontal && !isTime && !isNumber && series.every(({ kind }) => kindOf(kind) === 'bar');
  if (horizontal && !canHorizontal) {
    binding.refuse.push('horizontal orientation on a time or numeric x');
  }

  const xKeys = [...new Set(series.flatMap(({ points }) => points.map(({ x }) => String(x))))];
  const node: ChartNode = {
    type: 'xyChart',
    ...heading(title),
    x: isTime
      ? {
          type: 'time',
          ...(chart.xAxis.label ? { title: chart.xAxis.label } : {}),
          granularity: granularityOf((xDimension as { intervalMs: number }).intervalMs),
          interval: intervalOf((xDimension as { intervalMs: number }).intervalMs),
          ...(window ? { domain: { from: window.from, to: window.to } } : {}),
        }
      : isNumber
      ? {
          type: 'number',
          ...(chart.xAxis.label ? { title: chart.xAxis.label } : {}),
          interval: (xDimension as { width: number }).width,
        }
      : { type: 'category', ...(chart.xAxis.label ? { title: chart.xAxis.label } : {}) },
    y: {
      ...(chart.yAxis.label ? { title: chart.yAxis.label } : {}),
      ...withFormat(panel.query.format, binding),
    },
    ...(hasRight && splitIndex === undefined
      ? { y2: { ...(chart.y2Axis?.label ? { title: chart.y2Axis.label } : {}) } }
      : {}),
    series: series.map(({ key, label, kind, axis, points }) => ({
      ...(key !== label ? { key } : {}),
      label,
      kind: kindOf(kind),
      ...(axis ? { axis } : {}),
      points,
    })),
    ...(chart.stack === 'percentage'
      ? { stack: 'percent' }
      : chart.stacked
      ? { stack: 'stacked' }
      : {}),
    ...(chart.missingValues ? { missing: chart.missingValues } : {}),
    ...(canHorizontal ? { orientation: 'horizontal' } : {}),
    selection: selectionFor(panel.panelId, {
      x: Object.fromEntries(
        (isTime || isNumber ? xKeys : categories).map((key) => [
          key,
          isTime || isNumber
            ? bucketPredicates(xDimension, key)
            : termPredicates(xDimension, key === MISSING ? null : key),
        ])
      ),
      ...(splitIndex === undefined
        ? {}
        : {
            series: Object.fromEntries(
              series.map(({ key, raw }) => [key, termPredicates(panel.dimensions[split!], raw)])
            ),
          }),
    }),
  };
  return node;
};

const bindMetric = async (
  panel: PlannedPanel,
  chart: AdaptiveMetricChart,
  response: EsqlResponse,
  title: string,
  binding: Binding,
  trend: EsqlResponse | undefined
): Promise<ChartNode> => {
  const value = numberOrNull(response.values[0]?.[columnIndex(response, chart.primary.id)]);
  const name = title || chart.primary.label;
  if (chart.secondary) {
    binding.refuse.push(`secondary metric ${chart.secondary.label}`);
  }
  if (chart.primary.colorRules?.length) {
    binding.refuse.push(`color by value (${chart.primary.colorRules.length} rules)`);
  }
  if (chart.max) {
    const max = numberOrNull(response.values[0]?.[columnIndex(response, chart.max.id)]);
    if (max !== null && max > 0) {
      return {
        type: 'gauge',
        title: name,
        value,
        domain: { min: 0, max },
        shape: 'bar',
        ...withFormat(panel.query.format, binding),
        selection: { name: SELECT, context: { panelId: panel.panelId } },
      };
    }
    binding.refuse.push('a max with no positive value');
  }
  const points =
    trend && trend.columns.length >= 2
      ? trend.values
          .map((row) => ({
            x: String(row[trend.columns.findIndex(({ type }) => type === 'date')] ?? ''),
            y: numberOrNull(row[trend.columns.findIndex(({ type }) => type !== 'date')]),
          }))
          .filter(({ x }) => x !== '' && !Number.isNaN(Date.parse(x)))
          .map(({ x, y }) => ({ x: new Date(x).toISOString(), y }))
      : [];
  return {
    type: 'metricTrend',
    title: name,
    value,
    ...withFormat(panel.query.format, binding),
    ...(points.length >= 2 ? { trend: { points } } : {}),
    selection: { name: SELECT, context: { panelId: panel.panelId } },
  };
};

const bindPartition = (
  panel: PlannedPanel,
  chart: AdaptivePartitionChart,
  response: EsqlResponse,
  title: string,
  binding: Binding
): ChartNode => {
  const sliceIndex = columnIndex(response, chart.slices.id);
  const valueIndex = columnIndex(response, chart.slices.valueField);
  const dimension = panel.dimensions[chart.slices.id];
  const rows = response.values.map((row) => ({
    key: keyOfValue(row[sliceIndex]),
    raw: row[sliceIndex],
    value: Math.max(0, numberOrNull(row[valueIndex]) ?? 0),
  }));
  const formatted = withFormat(panel.query.format, binding);
  if (chart.layout === 'treemap' || chart.layout === 'mosaic') {
    if (chart.layout === 'mosaic') {
      binding.refuse.push('mosaic layout');
    }
    return {
      type: 'treemap',
      ...heading(title),
      groupLabel: chart.slices.label,
      items: rows.map(({ key, value }) => ({ label: key, value })),
      ...formatted,
      selection: selectionFor(panel.panelId, {
        path: Object.fromEntries(rows.map(({ key, raw }) => [key, termPredicates(dimension, raw)])),
      }),
    };
  }
  return {
    type: 'donut',
    ...heading(title),
    groupLabel: chart.slices.label,
    parts: rows.map(({ key, value }) => ({ label: key, value })),
    ...formatted,
    selection: selectionFor(panel.panelId, {
      slice: Object.fromEntries(rows.map(({ key, raw }) => [key, termPredicates(dimension, raw)])),
    }),
  };
};

const bindHeatmap = (
  panel: PlannedPanel,
  chart: AdaptiveHeatmapChart,
  response: EsqlResponse,
  title: string,
  binding: Binding,
  window: TimeRange | undefined
): ChartNode => {
  const xIndex = columnIndex(response, chart.xBucket.id);
  const valueIndex = columnIndex(response, chart.value.id);
  const yIndex = response.columns.findIndex(({ name }) => name === chart.yBucket.id);
  const xDimension = panel.dimensions[chart.xBucket.id];
  const isTime = xDimension?.kind === 'date_histogram';
  if (chart.colorStops?.length) {
    binding.refuse.push(`color stops (${chart.colorStops.length})`);
  }
  const xOf = (raw: unknown) => (isTime ? new Date(String(raw)).toISOString() : keyOfValue(raw));
  return {
    type: 'heatmap',
    ...heading(title),
    x: isTime
      ? {
          type: 'time',
          ...(chart.xBucket.label ? { title: chart.xBucket.label } : {}),
          granularity: granularityOf((xDimension as { intervalMs: number }).intervalMs),
          interval: intervalOf((xDimension as { intervalMs: number }).intervalMs),
          ...(window ? { domain: { from: window.from, to: window.to } } : {}),
        }
      : { type: 'category', ...(chart.xBucket.label ? { title: chart.xBucket.label } : {}) },
    ...(yIndex >= 0
      ? { y: { type: 'category', ...(chart.yBucket.label ? { title: chart.yBucket.label } : {}) } }
      : {}),
    cells: response.values.map((row) => ({
      x: xOf(row[xIndex]),
      ...(yIndex >= 0 ? { y: keyOfValue(row[yIndex]) } : {}),
      value: numberOrNull(row[valueIndex]),
    })),
    ...withFormat(panel.query.format, binding),
  };
};

const bindGauge = (
  panel: PlannedPanel,
  chart: AdaptiveGaugeChart,
  response: EsqlResponse,
  title: string,
  binding: Binding
): ChartNode => {
  const value = numberOrNull(response.values[0]?.[columnIndex(response, chart.value.id)]);
  const bands = (chart.bands ?? []).filter(({ tone }) => tone);
  if ((chart.bands ?? []).some(({ color, tone }) => color && !tone)) {
    binding.refuse.push('band colors without a tone');
  }
  if (chart.shape === 'circle') {
    binding.hint.shape = 'circle';
  }
  return {
    type: 'gauge',
    title: title || chart.value.label,
    value,
    domain: { min: chart.range.min, max: chart.range.max },
    ...(chart.target === undefined ? {} : { target: chart.target }),
    ...(bands.length > 0
      ? {
          bands: bands.map(({ end, tone, label }) => ({
            to: end,
            tone,
            ...(label ? { label } : {}),
          })),
        }
      : {}),
    shape: chart.shape === 'horizontalBullet' || chart.shape === 'verticalBullet' ? 'bar' : 'arc',
    ...(chart.shape ? { lensShape: chart.shape } : {}),
    ...withFormat(panel.query.format, binding),
    selection: { name: SELECT, context: { panelId: panel.panelId } },
  };
};

const OUTSIDE: Record<string, string> = {};

// A table's budget: 20 columns, 1,000 rows, 10,000 cells, 500 characters a cell.
const TABLE_MAX_COLUMNS = 20;
const TABLE_MAX_CELLS = 10_000;
const TABLE_MAX_ROWS = 1000;
const TABLE_MAX_CELL = 500;

// A saved search without columns shows whole documents; as a table, it shows this many of their fields.
const DOCUMENT_COLUMNS = 6;

type TableColumn = AdaptiveDatatableChart['columns'][number];

/**
 * The columns a table shows: the chart's, as far as the response has them. A saved search without columns
 * (`_source`) shows the documents' own fields instead, time first, skipping metadata and `.keyword` copies.
 */
const tableColumns = (chart: AdaptiveDatatableChart, response: EsqlResponse): TableColumn[] => {
  const named = new Set(response.columns.map(({ name }) => name));
  const present = chart.columns.filter(({ id }) => named.has(id));
  if (present.length > 0 && !chart.columns.some(({ id }) => id === '_source')) {
    return present;
  }
  return response.columns
    .filter(({ name }) => !name.startsWith('_') && !name.endsWith('.keyword'))
    .sort((a, b) => Number(b.type === 'date') - Number(a.type === 'date'))
    .slice(0, DOCUMENT_COLUMNS)
    .map(({ name }) => ({ id: name, label: name }));
};

const NUMERIC_TYPES = new Set([
  'byte',
  'short',
  'integer',
  'long',
  'unsigned_long',
  'half_float',
  'float',
  'double',
  'scaled_float',
  'counter_integer',
  'counter_long',
  'counter_double',
]);

type CellType = 'number' | 'date' | 'boolean' | 'string';

/** The pack's column type for an ES|QL column whose cells, or their values, are all of it; anything else is text. */
const cellType = (type: string | undefined, cells: readonly unknown[]): CellType => {
  const values = cells.flatMap((cell) => (Array.isArray(cell) ? cell : [cell]));
  const all = (test: (cell: unknown) => boolean) =>
    values.every((cell) => cell === null || cell === undefined || test(cell));
  if (NUMERIC_TYPES.has(type ?? '') && all((cell) => Number.isFinite(cell))) {
    return 'number';
  }
  if (type === 'date' && all((cell) => !Number.isNaN(Date.parse(String(cell))))) {
    return 'date';
  }
  return type === 'boolean' && all((cell) => typeof cell === 'boolean') ? 'boolean' : 'string';
};

// Kibana's default `dateFormat:scaled`, by the shortest bucket interval each pattern takes.
const SCALED_DATE_FORMATS: Array<[number, string]> = [
  [31_536_000_000, 'YYYY'],
  [86_400_000, 'YYYY-MM-DD'],
  [3_600_000, 'YYYY-MM-DD HH:mm'],
  [60_000, 'HH:mm'],
  [1_000, 'HH:mm:ss'],
  [0, 'HH:mm:ss.SSS'],
];

// Kibana's default `dateFormat`.
const DATE_FORMAT = 'MMM D, YYYY @ HH:mm:ss.SSS';

/** An instant in `timeZone` by a moment.js pattern of the tokens Kibana's default date formats use. */
const formatDatePattern = (iso: string, pattern: string, timeZone = 'UTC'): string => {
  const at = new Date(iso);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZone,
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, value])
  );
  const monthNumber = new Intl.DateTimeFormat('en-US', { month: '2-digit', timeZone }).format(at);
  const tokens: Record<string, string> = {
    YYYY: parts.year,
    MMM: parts.month,
    MM: monthNumber,
    DD: parts.day.padStart(2, '0'),
    D: parts.day,
    HH: parts.hour,
    mm: parts.minute,
    ss: parts.second,
    SSS: String(at.getUTCMilliseconds()).padStart(3, '0'),
  };
  return pattern.replace(/YYYY|MMM|MM|DD|D|HH|mm|ss|SSS/g, (token) => tokens[token]);
};

// Kibana's `convertDurationToNormalizedEsInterval` units; a week only as a whole one.
const INTERVAL_DESCRIPTIONS: Array<[number, string]> = [
  [86_400_000, 'day'],
  [3_600_000, 'hour'],
  [60_000, 'minute'],
  [1_000, 'second'],
  [1, 'millisecond'],
];

/** A date histogram's header as Lens names it, the bucket's `makeLabel`: `order_date per day`. */
const perBucket = (label: string, intervalMs: number) => {
  const [size, unit] =
    intervalMs === 604_800_000
      ? [intervalMs, 'week']
      : INTERVAL_DESCRIPTIONS.find(([ms]) => intervalMs % ms === 0)!;
  const value = intervalMs / size;
  return `${label} per ${value === 1 ? unit : `${value} ${unit}s`}`;
};

/**
 * A Lens data table or saved search as the charts pack's `dataTable`: typed cells in the query's order, with dates
 * and formatted numbers as `display` strings, as Kibana shows them.
 */
const bindDatatable = (
  panel: PlannedPanel,
  chart: AdaptiveDatatableChart,
  response: EsqlResponse,
  timeZone?: string
): ChartNode => {
  const columns = tableColumns(chart, response).slice(0, TABLE_MAX_COLUMNS);
  const indices = columns.map(({ id }) => columnIndex(response, id));
  const cap = Math.min(TABLE_MAX_ROWS, Math.floor(TABLE_MAX_CELLS / Math.max(1, columns.length)));
  const shown = response.values.slice(0, cap);
  const cellsOf = (index: number) => shown.map((row) => row[indices[index]!]);
  const types = columns.map((_, index) =>
    cellType(response.columns[indices[index]!]?.type, cellsOf(index))
  );
  const multivalue = columns.map((_, index) => cellsOf(index).some(Array.isArray));
  const buckets = columns.map(({ id }) => {
    const dimension = panel.dimensions[id];
    return dimension?.kind === 'date_histogram' ? dimension.intervalMs : undefined;
  });
  const ids = columns.map((_, index) => `c${index}`);
  // A date histogram prints by its interval, as `dateFormat:scaled` says; any other date by `dateFormat`.
  const datePattern = (index: number) => {
    const intervalMs = buckets[index];
    return intervalMs === undefined
      ? DATE_FORMAT
      : SCALED_DATE_FORMATS.find(([ms]) => intervalMs >= ms)![1];
  };
  const shownValue = (index: number, value: unknown): string => {
    if (value === null || value === undefined) {
      return '';
    }
    if (types[index] === 'date') {
      return formatDatePattern(String(value), datePattern(index), timeZone);
    }
    return String(types[index] === 'number' ? tableCell(value, columns[index]!.format) : value);
  };
  // Discover's `formatReactArray`: `[a, b]`, a lone value bare.
  const shownCell = (index: number, cell: unknown) =>
    Array.isArray(cell)
      ? cell.length === 1
        ? shownValue(index, cell[0])
        : cell.length === 0
        ? ''
        : `[${cell.map((value) => shownValue(index, value)).join(', ')}]`
      : shownValue(index, cell);
  const display = Object.fromEntries(
    columns.flatMap(({ format }, index) =>
      types[index] === 'date' || multivalue[index] || (types[index] === 'number' && format)
        ? [[ids[index], cellsOf(index).map((cell) => shownCell(index, cell))]]
        : []
    )
  );
  const cellValue = (index: number, value: unknown) => {
    if (value === null || value === undefined) {
      return null;
    }
    if (types[index] === 'date') {
      return new Date(String(value)).toISOString();
    }
    return types[index] === 'string' ? String(value).slice(0, TABLE_MAX_CELL) || null : value;
  };
  const sortColumn = chart.sort ? columns.findIndex(({ id }) => id === chart.sort!.column) : -1;
  return {
    type: 'dataTable',
    data: {
      columns: columns.map(({ label }, index) => ({
        id: ids[index],
        label: (buckets[index] === undefined ? label : perBucket(label, buckets[index]!)).slice(
          0,
          100
        ),
        type: types[index],
        role: types[index] === 'number' ? 'metric' : 'dimension',
        // Lens rounds an unformatted number to two places.
        ...(types[index] === 'number'
          ? { format: { kind: 'number', maximumFractionDigits: 2 } }
          : {}),
        ...(multivalue[index] ? { multivalue: true } : {}),
      })),
      rows: shown.map((row) =>
        columns.map((_, index) => {
          const cell = row[indices[index]!];
          return Array.isArray(cell)
            ? cell.map((value) => cellValue(index, value))
            : cellValue(index, cell);
        })
      ),
      ...(Object.keys(display).length > 0 ? { display } : {}),
    },
    ...(chart.pageSize ? { pageSize: chart.pageSize } : {}),
    columns: columns.map(({ align, width, valueColor, summary }, index) => {
      const cells = cellsOf(index);
      const colors = valueColor ? lensCellColors(valueColor.palette, cells) : undefined;
      // Lens colors each cell by its own value, so the colors go by cell value.
      const byKey = Object.fromEntries(
        (colors ?? []).flatMap((color, row) =>
          color ? [[String(cells[row]), { light: color, dark: color }]] : []
        )
      );
      return {
        column: ids[index],
        ...(align ? { alignment: align } : {}),
        ...(width ? { width: Math.min(4096, Math.max(16, width)) } : {}),
        ...(valueColor && types[index] === 'number' && Object.keys(byKey).length > 0
          ? {
              decoration: {
                kind: valueColor.mode === 'cell' ? 'background' : 'text',
                colors: { byKey },
              },
            }
          : {}),
        ...(summary && types[index] === 'number'
          ? {
              summary: {
                kind: summary.function,
                ...(summary.label ? { label: summary.label } : {}),
              },
            }
          : {}),
      };
    }),
    ...(sortColumn >= 0
      ? {
          interactions: {
            initial: { sort: { column: ids[sortColumn], direction: chart.sort!.direction } },
          },
        }
      : {}),
    ...(response.values.length > shown.length
      ? {
          losses: [
            {
              path: 'data.rows',
              kind: 'dropped',
              note: `Shows the first ${shown.length} of ${response.values.length} rows.`,
            },
          ],
        }
      : {}),
  };
};

/** Executes each panel's query and binds it to one of the six chart types, reporting every panel. */
export const bindChartsDashboard = async (
  planned: PlannedDashboard,
  executeEsql: ExecuteEsql,
  /** Each panel's own executor, for a host that sends per-panel context such as the dashboard's DSL filter. */
  executeFor?: (panel: PlannedPanel) => ExecuteEsql
): Promise<ChartsDashboard> => {
  const trendQueries = new Map<string, string>();
  for (const panel of planned.panels) {
    const trendId = panel.binding.auxiliaryQueryIds?.trend;
    if (trendId) {
      trendQueries.set(panel.panelId, trendId);
    }
  }
  const panels = await Promise.all(
    planned.panels.map(
      async (
        panel
      ): Promise<{
        report: ChartPanelReport;
        /** The official node; absent unless the panel converted. */
        node?: ChartNode;
      }> => {
        const run = executeFor ? executeFor(panel) : executeEsql;
        const chart = panel.query.chart as AdaptiveChart;
        const title = panel.query.label ?? '';
        const { esql } = panel.query.query;
        const report = (outcome: PanelOutcome): ChartPanelReport => ({
          panelId: panel.panelId,
          title,
          chartKind: chart.kind,
          outcome,
          esql,
        });
        const ownRange = planned.unresolvedPanelTimeRanges[panel.panelId];
        if (ownRange) {
          return {
            report: report({
              status: 'refused',
              nodeType: chart.kind,
              reasons: [`panel time range ${ownRange.from} to ${ownRange.to} has no ES|QL window`],
            }),
          };
        }
        if (OUTSIDE[chart.kind]) {
          return { report: report({ status: 'outside', reason: OUTSIDE[chart.kind]! }) };
        }
        if (chart.kind === 'partition' && chart.layout === 'waffle') {
          return { report: report({ status: 'outside', reason: 'waffle layout' }) };
        }
        try {
          const response = await run(esql);
          if (response.values.length === 0 && chart.kind !== 'datatable') {
            return { report: report({ status: 'empty' }) };
          }
          const binding: Binding = { refuse: [], hint: {} };
          let colorRank: string[] | undefined;
          let node: ChartNode;
          switch (chart.kind) {
            case 'xy':
              node = bindXy(
                panel,
                chart,
                response,
                title,
                binding,
                panel.timeRange ?? planned.timeRange
              );
              break;
            case 'metric': {
              const trendId = trendQueries.get(panel.panelId);
              const trendQuery = trendId
                ? (panel.auxiliaryEsql ?? planned.auxiliaryEsql)[trendId]
                : undefined;
              node = await bindMetric(
                panel,
                chart,
                response,
                title,
                binding,
                trendQuery ? await run(trendQuery) : undefined
              );
              break;
            }
            case 'partition': {
              if (isNestedTreemap(panel.lens)) {
                const nested = await bindNestedTreemap(panel, title, run);
                binding.refuse.push(...nested.refusals);
                colorRank = nested.colorRank;
                node = nested.node ?? { type: 'treemap' };
                break;
              }
              node = bindPartition(panel, chart, response, title, binding);
              break;
            }
            case 'heatmap':
              node = bindHeatmap(
                panel,
                chart,
                response,
                title,
                binding,
                panel.timeRange ?? planned.timeRange
              );
              break;
            case 'gauge':
              node = bindGauge(panel, chart, response, title, binding);
              break;
            case 'datatable':
              node = bindDatatable(panel, chart, response, planned.timeZone);
              break;
            default:
              return {
                report: report({
                  status: 'outside',
                  reason: `chart kind ${(chart as { kind: string }).kind}`,
                }),
              };
          }
          if (node.type === 'dataTable') {
            // The pack takes no table without a column.
            if ((node.columns as unknown[]).length === 0) {
              return { report: report({ status: 'empty' }) };
            }
            // A table past its column cap still draws its first columns, which beats a placeholder.
            return {
              report: report({ status: 'converted', nodeType: 'dataTable' }),
              node: { id: panel.panelId, ...node },
            };
          }
          const reasons = [
            ...binding.refuse,
            ...applyLensState(panel.lens, node, planned.timeZone),
          ];
          const window = panel.timeRange ?? planned.timeRange;
          const {
            annotations,
            hints: annotationHints,
            refusals,
          } = await bindAnnotations(panel.lens, node, { window, esql, executeEsql: run });
          reasons.push(...refusals);
          if (annotations.length > 0) {
            node.annotations = annotations;
          }
          Object.assign(binding.hint, annotationHints);
          if (reasons.length > 0) {
            return { report: report({ status: 'refused', nodeType: node.type, reasons }) };
          }
          const official = officialNode(node, {
            ...presentationHints(panel.lens, node, { ...panel, colorRank }),
            ...binding.hint,
          });
          return {
            report: report({
              status: 'converted',
              nodeType: official.node.type,
              ...(official.unmatched.length > 0 ? { notes: official.unmatched } : {}),
            }),
            node: { id: panel.panelId, ...official.node },
          };
        } catch (error) {
          return {
            report: report({
              status: 'failed',
              reason: error instanceof Error ? error.message : String(error),
            }),
          };
        }
      }
    )
  );
  const body = panels.flatMap(({ node }) => (node ? [node] : []));
  if (planned.timeZone) {
    stampTimeZone(body, planned.timeZone);
  }
  return {
    composition: { type: 'view', title: planned.title, body },
    panels: panels.map(({ report }) => report),
  };
};
