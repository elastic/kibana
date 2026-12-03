/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// A bound chart and its Lens presentation as a node of the official charts pack
// (`@elastic/isomer-primitives-charts`): `xyChart`, `partitionChart`, `metric`, `gauge` or `heatmap`. Nodes are plain
// JSON; the runtime that holds the pack validates them.

import type { ChartNode } from './bind_charts';

type Json = Record<string, unknown>;
interface Color {
  light: string;
  dark: string;
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

const colorOf = (hex: unknown): Color | undefined =>
  typeof hex === 'string' && HEX.test(hex) ? { light: hex, dark: hex } : undefined;

/** EUI Borealis status colors, for a band the binding knows only by tone. */
const TONES: Record<string, string> = {
  neutral: '#CAD3E2',
  success: '#24C292',
  warning: '#FCD883',
  risk: '#FF995E',
  danger: '#F6726A',
};

/** A value as the pack escapes a `colors.byKey` key part. */
const keyPart = (value: string) => value.replace(/[\\:]/g, '\\$&');

const present = (fields: Json): Json =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

const whenFilled = (name: string, fields: Json): Json => {
  const filled = present(fields);
  return Object.keys(filled).length > 0 ? { [name]: filled } : {};
};

interface BoundFormat {
  style?: string;
  precision?: number;
  compact?: boolean;
  prefix?: string;
  suffix?: string;
}

/** The binding's format as a `PortableFormat`; `unmatched` takes what it has no field for. */
const formatOf = (format: BoundFormat | undefined, unmatched: string[]): Json | undefined => {
  if (!format) {
    return undefined;
  }
  const { style = 'number', precision, compact, prefix, suffix } = format;
  if (prefix) {
    unmatched.push(`format prefix ${prefix}`);
  }
  // Without a precision, Lens prints up to two decimals for a number and one otherwise.
  const digits =
    precision === undefined
      ? { maximumFractionDigits: style === 'number' ? 2 : 1 }
      : { minimumFractionDigits: precision, maximumFractionDigits: precision };
  const affix = suffix ? { suffix } : {};
  if (style === 'percent' || style === 'bytes') {
    return { kind: style, ...digits, ...affix };
  }
  if (style === 'duration') {
    unmatched.push('duration format without its input unit');
  }
  return { kind: 'number', ...digits, ...(compact ? { notation: 'compact' } : {}), ...affix };
};

const column = (
  id: string,
  label: string,
  type: 'number' | 'string' | 'date',
  format?: Json
): Json => ({
  id,
  label,
  type,
  role: type === 'number' ? 'metric' : 'dimension',
  ...(format ? { format } : {}),
});

const POSITIONS = ['top', 'bottom', 'left', 'right'];

const legendOf = (legend: Json | undefined, extra: Json = {}): Json =>
  whenFilled('legend', {
    visibility:
      legend?.show === false
        ? 'hidden'
        : legend?.showSingleSeries === true || legend?.display === 'show'
        ? 'visible'
        : undefined,
    position: POSITIONS.includes(legend?.position as string) ? legend?.position : undefined,
    ...extra,
  });

const ORIENTATIONS: Record<number, string> = { 0: 'horizontal', 45: 'angled', 90: 'vertical' };

const axisOf = (bound: Json | undefined, lens: Json | undefined): Json =>
  present({
    title: typeof bound?.title === 'string' && lens?.title !== false ? bound.title : undefined,
    ticks: typeof lens?.tickLabels === 'boolean' ? lens.tickLabels : undefined,
    grid: typeof lens?.gridlines === 'boolean' ? lens.gridlines : undefined,
    labelOrientation:
      typeof lens?.labelOrientation === 'number'
        ? ORIENTATIONS[Math.abs(lens.labelOrientation)]
        : undefined,
  });

const yAxisOf = (bound: Json | undefined, lens: Json | undefined, unmatched: string[]): Json => {
  const { min, max } = (bound?.domain ?? {}) as { min?: number; max?: number };
  const bounded = min !== undefined && max !== undefined && min < max;
  if (!bounded && (min !== undefined || max !== undefined)) {
    unmatched.push('y axis bound on one side');
  }
  return {
    ...axisOf(bound, lens),
    ...(bounded ? { domain: { kind: 'custom', min, max } } : {}),
    ...(bound?.scale === 'log' ? { scale: 'log' } : {}),
  };
};

const UNIT_MS: Record<string, number> = {
  week: 604_800_000,
  day: 86_400_000,
  hour: 3_600_000,
  minute: 60_000,
  second: 1_000,
  millisecond: 1,
};

/** A time axis as Lens hands it to Elastic Charts: the bucket width and the queried window. */
const timeAxis = (x: Json): Json => {
  const interval = x.interval as { value: number; unit: string } | undefined;
  const window = x.domain as { from: string; to: string } | undefined;
  const [min, max] = window ? [Date.parse(window.from), Date.parse(window.to)] : [NaN, NaN];
  return {
    ...(interval && UNIT_MS[interval.unit]
      ? { interval: interval.value * UNIT_MS[interval.unit] }
      : {}),
    ...(min < max ? { domain: { kind: 'custom', min, max } } : {}),
  };
};

interface BoundSeries {
  key?: string;
  label: string;
  kind: string;
  axis?: string;
  points: Array<{ x: string | number; y: number | null }>;
}

const CURVES: Record<string, string> = {
  LINEAR: 'linear',
  CURVE_MONOTONE_X: 'smooth',
  CURVE_STEP_AFTER: 'stepped',
};

/** The pack's glyph for each EUI icon a Lens annotation or metric can name. */
const GLYPHS: Record<string, string> = {
  alert: 'alert',
  asterisk: 'asterisk',
  bell: 'bell',
  bolt: 'bolt',
  bug: 'bug',
  circle: 'circle',
  compute: 'processor',
  editorComment: 'comment',
  flag: 'flag',
  globe: 'globe',
  heart: 'heart',
  mapMarker: 'marker',
  pin: 'pin',
  pinFilled: 'pinFilled',
  sortDown: 'sortDown',
  sortUp: 'sortUp',
  starEmpty: 'star',
  starFilled: 'starFilled',
  tag: 'tag',
  temperature: 'temperature',
  triangle: 'triangle',
};

/** A Lens icon as a glyph, or the note that none draws it; `empty` is Lens's "no icon". */
const glyphOf = (icon: string | undefined, what: string): { glyph?: string; note?: string } =>
  !icon || icon === 'empty'
    ? {}
    : GLYPHS[icon]
    ? { glyph: GLYPHS[icon] }
    : { note: `${what} icon ${icon}` };

const DASHES = ['solid', 'dashed', 'dotted'];

interface AnnotationStyle {
  color?: string;
  icon?: string;
  lineStyle?: string;
  lineWidth?: number;
  outside?: boolean;
  extraFields?: string[];
}

const annotationLayer = (bound: ChartNode, hint: Json, unmatched: string[]): Json[] => {
  const annotations =
    (bound.annotations as
      | Array<{ key: string; label: string; at: string; until?: string; text?: string }>
      | undefined) ?? [];
  if (annotations.length === 0) {
    return [];
  }
  const styles = ((hint.annotations as Json | undefined)?.byAnnotation ?? {}) as Record<
    string,
    AnnotationStyle
  >;
  const notes = new Set<string>();
  const layer = {
    kind: 'annotations',
    events: annotations.map(({ key, label, at, until, text }) => {
      // A key starts with its Lens annotation's id, which keys its style.
      const { color, icon, lineStyle, lineWidth, outside, extraFields } =
        styles[key.split(':')[0]] ?? {};
      const styled = present({ label, color: colorOf(color) });
      if (extraFields?.length) {
        notes.add('annotation extra fields printed without their field formats');
      }
      if (until) {
        return {
          kind: 'range',
          from: at,
          to: until,
          ...styled,
          ...(outside ? { fill: 'outside' } : {}),
        };
      }
      if (icon === 'empty') {
        notes.add('annotation with no icon, which draws the default marker');
      }
      const { glyph, note } = glyphOf(icon, 'annotation');
      if (note) {
        notes.add(note);
      }
      if (lineWidth !== undefined && (lineWidth < 1 || lineWidth > 10)) {
        notes.add(`annotation line ${lineWidth} px wide`);
      }
      return {
        kind: 'point',
        at,
        ...styled,
        ...present({ text, icon: glyph }),
        ...(lineStyle || lineWidth
          ? {
              line: {
                width: Math.min(10, Math.max(1, lineWidth ?? 1)),
                dash: DASHES.includes(lineStyle ?? '') ? lineStyle : 'solid',
              },
            }
          : {}),
      };
    }),
  };
  unmatched.push(...notes);
  return [layer];
};

/** One row per x value and one y column per series, so series and x values keep the binding's order. */
const xyChart = (bound: ChartNode, hint: Json, unmatched: string[]): ChartNode => {
  const x = bound.x as { type: 'time' | 'number' | 'category'; title?: string };
  const series = bound.series as BoundSeries[];
  const format = formatOf((bound.y as Json | undefined)?.format as BoundFormat, unmatched);
  const xs = [...new Set(series.flatMap(({ points }) => points.map(({ x: at }) => at)))];
  if (x.type === 'time') {
    xs.sort((a, b) => Date.parse(String(a)) - Date.parse(String(b)));
  } else if (x.type === 'number') {
    xs.sort((a, b) => Number(a) - Number(b));
  }
  const byX = series.map(({ points }) => new Map(points.map(({ x: at, y }) => [at, y])));
  const ids = series.map((_, index) => `y${index}`);
  const stack =
    bound.stack === 'percent' ? 'percentage' : bound.stack === 'stacked' ? 'stacked' : undefined;
  const marks = [...new Set(series.map(({ kind }) => kind))];
  const seriesColors = (hint.seriesColors ?? {}) as Record<string, string>;
  const lensAxes = (hint.axes ?? {}) as Record<string, Json>;
  const xType = x.type === 'time' ? 'date' : x.type === 'number' ? 'number' : 'string';
  return {
    type: 'xyChart',
    ...present({ title: bound.title }),
    data: {
      columns: [
        column('x', x.title ?? '', xType),
        ...series.map(({ label }, index) => column(ids[index], label, 'number', format)),
      ],
      rows: xs.map((at) => [at, ...byX.map((points) => points.get(at) ?? null)]),
    },
    layers: [
      ...marks.map((mark) => ({
        kind: 'data',
        mark,
        ...(stack && mark !== 'line' ? { stack } : {}),
        x: 'x',
        y: series.flatMap(({ kind, axis }, index) =>
          kind === mark ? [{ column: ids[index], ...(axis === 'y2' ? { axis } : {}) }] : []
        ),
      })),
      ...annotationLayer(bound, hint, unmatched),
    ],
    axes: present({
      x: {
        ...axisOf(x, lensAxes.x),
        scale: x.type === 'time' ? 'temporal' : x.type === 'number' ? 'linear' : 'ordinal',
        ...(x.type === 'time'
          ? timeAxis(x)
          : typeof (x as Json).interval === 'number'
          ? { interval: (x as Json).interval }
          : {}),
      },
      y: yAxisOf(bound.y as Json | undefined, lensAxes.y, unmatched),
      y2: bound.y2 ? yAxisOf(bound.y2 as Json, lensAxes.y2, unmatched) : undefined,
    }),
    ...whenFilled('colors', {
      byKey: whenFilled(
        'byKey',
        Object.fromEntries(
          series.map(({ key, label }, index) => [ids[index], colorOf(seriesColors[key ?? label])])
        )
      ).byKey,
    }),
    ...legendOf(hint.legend as Json | undefined),
    ...whenFilled('style', {
      interpolation: CURVES[hint.curve as string],
      areaOpacity: typeof hint.fillOpacity === 'number' ? hint.fillOpacity : undefined,
      barValueLabels: hint.valueLabels === true ? true : undefined,
      fitting: typeof bound.missing === 'string' ? { kind: bound.missing } : undefined,
    }),
    ...(bound.orientation === 'horizontal' ? { orientation: 'horizontal' } : {}),
  };
};

interface BoundSlice {
  key?: string;
  label: string;
  value?: number;
  children?: Array<{ label: string; value: number }>;
}

const NUMBER_DISPLAYS = ['percent', 'value', 'hidden'];
const CATEGORY_DISPLAYS: Record<string, string> = {
  default: 'auto',
  inside: 'inside',
  hide: 'hidden',
};

const partitionChart = (bound: ChartNode, hint: Json, unmatched: string[]): ChartNode => {
  const slices = (bound.parts ?? bound.items ?? []) as BoundSlice[];
  const nested = slices.some(({ children }) => children);
  const colors = (hint.seriesColors ?? {}) as Record<string, string>;
  const legend = hint.legend as Json | undefined;
  return {
    type: 'partitionChart',
    ...present({ title: bound.title }),
    shape: bound.type === 'treemap' ? 'treemap' : hint.shape === 'pie' ? 'pie' : 'donut',
    data: {
      columns: [
        column('group', (bound.groupLabel as string | undefined) ?? 'Group', 'string'),
        ...(nested ? [column('subgroup', 'Subgroup', 'string')] : []),
        column(
          'value',
          (bound.valueLabel as string | undefined) ?? 'Value',
          'number',
          formatOf(bound.format as BoundFormat, unmatched)
        ),
      ],
      rows: nested
        ? slices.flatMap(({ label, children = [] }) =>
            children.map((child) => [label, child.label, child.value])
          )
        : slices.map(({ label, value = 0 }) => [label, value]),
    },
    metrics: [{ column: 'value' }],
    groups: [{ column: 'group' }, ...(nested ? [{ column: 'subgroup' }] : [])],
    ...whenFilled('labels', {
      values: NUMBER_DISPLAYS.includes(hint.numberDisplay as string)
        ? hint.numberDisplay
        : undefined,
      categories: CATEGORY_DISPLAYS[hint.categoryDisplay as string],
      percentDecimals: typeof hint.percentDecimals === 'number' ? hint.percentDecimals : undefined,
    }),
    ...whenFilled('colors', {
      byKey: whenFilled(
        'byKey',
        Object.fromEntries(
          slices.map(({ key, label }) => [keyPart(label), colorOf(colors[key ?? label])])
        )
      ).byKey,
    }),
    ...legendOf(legend, { nested: legend?.nested === true ? true : undefined }),
  };
};

interface Band {
  from?: number;
  to?: number;
  tone?: string;
}

/** Ascending bands with the colors Lens drew, or each band's tone where the binding kept no color. */
const bandsOf = (bands: Band[], exact: Json | undefined, start: number | undefined): Json[] =>
  bands.flatMap(({ from, to, tone }, index) => {
    const lower = from ?? (index === 0 ? start : bands[index - 1].to);
    const upper = to ?? bands[index + 1]?.from;
    const color = colorOf(exact?.[`band:${index}`]) ?? colorOf(TONES[tone ?? 'neutral']);
    return color && (lower === undefined || upper === undefined || lower < upper)
      ? [{ ...present({ from: lower, to: upper }), color }]
      : [];
  });

const ALIGNMENTS = ['left', 'center', 'right'];
const VALUE_POSITIONS = ['top', 'middle', 'bottom'];

/**
 * A Lens metric's layout as `metricVis` gets it (`lens/public/visualizations/metric/to_expression.ts`). Lens's
 * defaults are the pack's, but for an icon, which Lens puts on the left (`getEffectiveIconAlign`).
 */
const metricLayout = (hint: Json, unmatched: string[]): Json => {
  if (hint.lensType !== 'lnsMetric') {
    return {};
  }
  const pick = (value: unknown, allowed: string[]) =>
    allowed.includes(value as string) ? value : undefined;
  const { glyph, note } = glyphOf(hint.icon as string | undefined, 'metric');
  if (note) {
    unmatched.push(note);
  }
  return whenFilled('layout', {
    density: hint.density === 'compact' ? 'compact' : 'default',
    labelsAlignment: pick(hint.titlesTextAlign, ALIGNMENTS),
    valueAlignment: pick(hint.primaryAlign ?? hint.valuesTextAlign, ALIGNMENTS),
    secondaryAlignment: pick(hint.secondaryAlign, ALIGNMENTS),
    valuePosition: pick(hint.primaryPosition, VALUE_POSITIONS),
    valueSizing: hint.valueFontMode === 'fit' ? 'fill' : undefined,
    icon: glyph
      ? { name: glyph, alignment: hint.iconAlign === 'right' ? 'right' : 'left' }
      : undefined,
  });
};

/** A Lens metric: its value, its progress bar to a max, its trend line and its color by value. */
const metric = (bound: ChartNode, hint: Json, unmatched: string[]): ChartNode => {
  const format = formatOf(bound.format as BoundFormat, unmatched);
  const domain = bound.domain as { min: number; max: number } | undefined;
  const progress = ['horizontal', 'vertical'].includes(hint.progress as string) && domain;
  const points =
    ((bound.trend as Json | undefined)?.points as
      | Array<{ x: string; y: number | null }>
      | undefined) ?? [];
  const bands = bandsOf(
    (bound.bands as Band[] | undefined) ?? [],
    hint.colors as Json,
    domain?.min
  );
  return {
    type: 'metric',
    data: {
      columns: [
        column('value', String(bound.title ?? ''), 'number', format),
        ...(progress ? [column('max', 'Maximum', 'number', format)] : []),
      ],
      rows: [[bound.value, ...(progress ? [domain.max] : [])]],
    },
    value: { column: 'value', ...(bands.length > 0 ? { color: 'bands' } : {}) },
    ...(bands.length > 0 ? { colors: { bands } } : {}),
    ...(progress
      ? { background: { kind: 'bar', max: 'max', orientation: hint.progress } }
      : points.length > 0
      ? {
          background: {
            kind: 'trend',
            data: {
              columns: [column('time', 'Time', 'date'), column('value', 'Value', 'number')],
              rows: points.map(({ x, y }) => [x, y]),
            },
            x: 'time',
            y: 'value',
          },
        }
      : {}),
    ...metricLayout(hint, unmatched),
  };
};

const gauge = (bound: ChartNode, hint: Json, unmatched: string[]): ChartNode => {
  const { min, max } = bound.domain as { min: number; max: number };
  const format = formatOf(bound.format as BoundFormat, unmatched);
  const goal = typeof bound.target === 'number' ? bound.target : undefined;
  const bands = bandsOf((bound.bands as Band[] | undefined) ?? [], undefined, min);
  return {
    type: 'gauge',
    shape:
      hint.shape === 'circle'
        ? 'circle'
        : (bound.lensShape as string | undefined) ??
          (bound.shape === 'bar' ? 'horizontalBullet' : 'arc'),
    data: {
      columns: [
        column('value', String(bound.title ?? ''), 'number', format),
        column('min', 'Minimum', 'number'),
        column('max', 'Maximum', 'number'),
        ...(goal === undefined ? [] : [column('goal', 'Goal', 'number', format)]),
      ],
      rows: [[bound.value, min, max, ...(goal === undefined ? [] : [goal])]],
    },
    value: { column: 'value' },
    min: { column: 'min' },
    max: { column: 'max' },
    ...(goal === undefined ? {} : { goal: { column: 'goal' } }),
    ...(bands.length > 0 ? { colors: { bands } } : {}),
  };
};

const heatmap = (bound: ChartNode, hint: Json, unmatched: string[]): ChartNode => {
  const x = bound.x as { type: 'time' | 'category'; title?: string };
  const y = bound.y as { title?: string; categories?: Array<{ key: string }> } | undefined;
  const rank = new Map((y?.categories ?? []).map(({ key }, index) => [key, index]));
  const cells = [...(bound.cells as Array<{ x: string; y?: string; value: number | null }>)].sort(
    (a, b) => (rank.get(a.y ?? '') ?? 0) - (rank.get(b.y ?? '') ?? 0)
  );
  const scale = (bound.colorScale as { bands?: Band[] } | undefined)?.bands ?? [];
  const bands = bandsOf(scale, hint.colors as Json, undefined);
  const lensAxes = (hint.axes ?? {}) as Record<string, Json>;
  const axis = (title: string | undefined, lens: Json | undefined): Json =>
    present({
      title: lens?.title === false ? undefined : title,
      labels: typeof lens?.tickLabels === 'boolean' ? lens.tickLabels : undefined,
    });
  const { interval, domain } = (x.type === 'time' ? timeAxis(x) : {}) as Json;
  return {
    type: 'heatmap',
    ...present({ title: bound.title }),
    data: {
      columns: [
        column('x', x.title ?? '', x.type === 'time' ? 'date' : 'string'),
        ...(y ? [column('y', y.title ?? '', 'string')] : []),
        column('value', 'Value', 'number', formatOf(bound.format as BoundFormat, unmatched)),
      ],
      rows: cells.map((cell) => [cell.x, ...(y ? [cell.y ?? null] : []), cell.value]),
    },
    x: { column: 'x', ...present({ interval }) },
    ...(y ? { y: { column: 'y' } } : {}),
    value: { column: 'value' },
    ...(bands.length > 0 ? { colors: { bands } } : {}),
    ...(hint.cellLabels === true ? { cellLabels: true } : {}),
    ...whenFilled('axes', {
      x: whenFilled('x', { ...axis(x.title, lensAxes.x), domain }).x,
      y: whenFilled('y', axis(y?.title, lensAxes.y)).y,
    }),
    ...legendOf(hint.legend as Json | undefined),
  };
};

/**
 * The official node for a bound chart, with every presentation hint that has an official field folded in.
 * `unmatched` names what the binding found that no field carries.
 */
export const officialNode = (
  bound: ChartNode,
  hint: Json = {}
): { node: ChartNode; unmatched: string[] } => {
  const unmatched: string[] = [];
  const build = () => {
    switch (bound.type) {
      case 'xyChart':
        return xyChart(bound, hint, unmatched);
      case 'donut':
      case 'treemap':
        return partitionChart(bound, hint, unmatched);
      case 'heatmap':
        return heatmap(bound, hint, unmatched);
      case 'gauge':
        // A Lens metric with a max binds as a gauge, and draws as a metric with a progress bar.
        return hint.lensType === 'lnsMetric'
          ? metric(bound, hint, unmatched)
          : gauge(bound, hint, unmatched);
      default:
        return metric(bound, hint, unmatched);
    }
  };
  return { node: build(), unmatched };
};
