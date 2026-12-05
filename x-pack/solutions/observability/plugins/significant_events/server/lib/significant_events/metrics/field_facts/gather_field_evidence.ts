/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FieldEvidence } from './describe_field';
import { canonicalName } from './names';

export type EvidenceCell =
  | string
  | number
  | boolean
  | null
  | Array<string | number | boolean | null>;
export type EvidenceRow = Record<string, EvidenceCell>;
/** Runs one ES|QL query and returns its rows as objects. */
export type EsqlRunner = (query: string) => Promise<EvidenceRow[]>;

export interface FieldCapsEntry {
  type: string;
  time_series_metric?: string;
  time_series_dimension?: boolean;
  meta?: Record<string, string[]>;
}
/** Returns field caps per field and type for an index pattern. */
export type FieldCapsReader = (
  index: string
) => Promise<Record<string, Record<string, FieldCapsEntry>>>;

export interface GatherWindow {
  /** ISO time, inclusive. */
  from: string;
  /** ISO time, exclusive. No query reads at or after this time. */
  to: string;
}

export interface GatherOptions {
  index: string;
  window: GatherWindow;
  runEsql: EsqlRunner;
  readFieldCaps: FieldCapsReader;
  /** Upper bound every query must respect; defaults to `window.to`. */
  asOf?: string;
  /** Minutes from the window end used for series metadata and cardinality samples. */
  sampleMinutes?: number;
  maxFields?: number;
}

export class WindowGuardError extends Error {}

const NUMERIC_TYPES = new Set([
  'long',
  'integer',
  'short',
  'byte',
  'double',
  'float',
  'half_float',
  'scaled_float',
  'unsigned_long',
  'histogram',
  'exponential_histogram',
  'tdigest',
  'aggregate_metric_double',
]);
const BATCH = 40;

const quote = (field: string): string =>
  field
    .split('.')
    .map((part) =>
      /^[A-Za-z_@][A-Za-z0-9_@]*$/.test(part) ? part : `\`${part.replace(/`/g, '``')}\``
    )
    .join('.');

const timeRange = ({ from, to }: GatherWindow): string =>
  `@timestamp >= TO_DATETIME("${from}") AND @timestamp < TO_DATETIME("${to}")`;

const assertWithin = (window: GatherWindow, asOf: string): void => {
  if (
    Date.parse(window.to) > Date.parse(asOf) ||
    Date.parse(window.from) >= Date.parse(window.to)
  ) {
    throw new WindowGuardError(`Window ${window.from} to ${window.to} reads past as_of ${asOf}`);
  }
};

const sampleWindow = (window: GatherWindow, minutes: number): GatherWindow => {
  const to = Date.parse(window.to);
  const from = Math.max(Date.parse(window.from), to - minutes * 60_000);
  return { from: new Date(from).toISOString(), to: window.to };
};

const asStrings = (cell: EvidenceCell | undefined): string[] =>
  Array.isArray(cell)
    ? cell.filter((item): item is string => typeof item === 'string')
    : typeof cell === 'string'
      ? [cell]
      : [];

interface MetricRow {
  field: string;
  dataStream: string;
  mappingType: string;
  timeSeriesMetric?: string;
  mappingUnit?: string;
  dimensions: string[];
}

const fromMetricsInfo = async (opts: GatherOptions): Promise<MetricRow[] | undefined> => {
  try {
    const rows = await opts.runEsql(
      `TS ${opts.index} | WHERE ${timeRange(opts.window)} | METRICS_INFO | LIMIT 10000`
    );
    return rows.map((row) => ({
      field: String(row.metric_name),
      dataStream: String(row.data_stream ?? ''),
      mappingType: String(row.field_type ?? ''),
      timeSeriesMetric: typeof row.metric_type === 'string' ? row.metric_type : undefined,
      mappingUnit: typeof row.unit === 'string' && row.unit !== '' ? row.unit : undefined,
      dimensions: asStrings(row.dimension_fields),
    }));
  } catch {
    // Not a time series source; the field caps path below covers it.
    return undefined;
  }
};

const fromFieldCaps = async (opts: GatherOptions): Promise<MetricRow[]> => {
  const caps = await opts.readFieldCaps(opts.index);
  const dimensions = Object.entries(caps)
    .filter(([, byType]) => Object.values(byType).some((entry) => entry.time_series_dimension))
    .map(([field]) => field);
  const rows: MetricRow[] = [];
  for (const [field, byType] of Object.entries(caps)) {
    const entries = Object.values(byType);
    const numeric = entries.find((entry) => NUMERIC_TYPES.has(entry.type));
    if (!numeric || entries.some((entry) => entry.time_series_dimension) || field.startsWith('_'))
      continue;
    const unit = numeric.meta?.unit?.find((value) => value !== '');
    rows.push({
      field,
      dataStream: opts.index,
      mappingType: numeric.type,
      timeSeriesMetric: numeric.time_series_metric,
      mappingUnit: unit,
      dimensions,
    });
  }
  return rows;
};

const valueRanges = async (
  opts: GatherOptions,
  fields: MetricRow[]
): Promise<Map<string, { min: number; max: number }>> => {
  const ranges = new Map<string, { min: number; max: number }>();
  // The range check is for gauge units; ES|QL refuses MIN and MAX on counter types.
  const scalar = fields.filter(
    ({ mappingType, timeSeriesMetric }) =>
      timeSeriesMetric !== 'counter' && !/histogram|tdigest|aggregate_metric/.test(mappingType)
  );
  for (let start = 0; start < scalar.length; start += BATCH) {
    const batch = scalar.slice(start, start + BATCH);
    const stats = batch
      .map(
        ({ field }, index) => `mn${index} = MIN(${quote(field)}), mx${index} = MAX(${quote(field)})`
      )
      .join(', ');
    const [row] = await opts.runEsql(
      `FROM ${opts.index} | WHERE ${timeRange(opts.window)} | STATS ${stats} | LIMIT 1`
    );
    batch.forEach(({ field }, index) => {
      const min = row?.[`mn${index}`];
      const max = row?.[`mx${index}`];
      if (typeof min === 'number' && typeof max === 'number') ranges.set(field, { min, max });
    });
  }
  return ranges;
};

const startTimestampSamples = async (
  opts: GatherOptions,
  fields: MetricRow[],
  window: GatherWindow
): Promise<Map<string, { series: number; fixed: number; moving: number }>> => {
  const samples = new Map<string, { series: number; fixed: number; moving: number }>();
  for (const { field, dimensions } of fields) {
    const by = dimensions.filter((dimension) => dimension !== '_metric_names_hash').map(quote);
    if (by.length === 0) continue;
    const rows = await opts.runEsql(
      `FROM ${opts.index} | WHERE ${timeRange(window)} AND ${quote(field)} IS NOT NULL AND start_timestamp IS NOT NULL` +
        ` | STATS points = COUNT(*), starts = COUNT_DISTINCT(start_timestamp) BY ${by.join(', ')} | LIMIT 25`
    );
    const sample = { series: 0, fixed: 0, moving: 0 };
    for (const row of rows) {
      const points = Number(row.points);
      const starts = Number(row.starts);
      if (points < 3) continue;
      sample.series += 1;
      if (starts === 1) sample.fixed += 1;
      else if (starts >= points * 0.8) sample.moving += 1;
    }
    if (sample.series > 0) samples.set(field, sample);
  }
  return samples;
};

/** Finds dimensions with more than one value inside one entity, per distinct dimension set. */
const varyingDimensions = async (
  opts: GatherOptions,
  fields: MetricRow[],
  window: GatherWindow,
  entityFieldOf: (dimensions: string[]) => string | undefined
): Promise<Map<string, string[]>> => {
  const bySet = new Map<string, MetricRow>();
  // The first field by name stands for its dimension set, so reruns measure the same field.
  for (const row of [...fields].sort((left, right) => left.field.localeCompare(right.field))) {
    const key = [...row.dimensions].sort().join('|');
    if (!bySet.has(key)) bySet.set(key, row);
  }
  const result = new Map<string, string[]>();
  for (const [key, representative] of bySet) {
    const entityField = entityFieldOf(representative.dimensions);
    const candidates = representative.dimensions.filter(
      (dimension) => dimension !== entityField && dimension !== '_metric_names_hash'
    );
    if (candidates.length === 0) {
      result.set(key, []);
      continue;
    }
    const inner = candidates
      .map((dimension, index) => `d${index} = COUNT_DISTINCT(${quote(dimension)})`)
      .join(', ');
    const outer = candidates.map((_, index) => `m${index} = MAX(d${index})`).join(', ');
    const query =
      `FROM ${opts.index} | WHERE ${timeRange(window)} AND ${quote(representative.field)} IS NOT NULL` +
      ` | STATS ${inner}${entityField ? ` BY ${quote(entityField)}` : ''} | STATS ${outer} | LIMIT 1`;
    const [row] = await opts.runEsql(query);
    result.set(
      key,
      candidates.filter((_, index) => Number(row?.[`m${index}`] ?? 0) > 1)
    );
  }
  return result;
};

const SERVICE_OR_NATIVE = [
  'service_name',
  'container_name',
  'kubernetes_container_name',
  'k8s_container_name',
  'kubernetes_pod_name',
  'k8s_pod_name',
  'kubernetes_node_name',
  'k8s_node_name',
  'host_name',
];
const defaultEntityField = (dimensions: string[]): string | undefined => {
  for (const candidate of SERVICE_OR_NATIVE) {
    const match = dimensions.find((dimension) => canonicalName(dimension) === candidate);
    if (match) return match;
  }
  return undefined;
};

/** Identity keywords Elastic integrations often leave undeclared as dimensions. */
const IDENTITY_KEYWORDS = [
  'service.name',
  'kubernetes.deployment.name',
  'kubernetes.statefulset.name',
  'kubernetes.daemonset.name',
  'kubernetes.pod.name',
  'kubernetes.container.name',
  'kubernetes.node.name',
  'container.name',
  'host.name',
];

const clusterPrefix = (index: string): string => {
  const prefixes = index
    .split(',')
    .map((part) => (part.includes(':') ? `${part.split(':')[0]}:` : ''));
  return prefixes.every((prefix) => prefix === prefixes[0]) ? prefixes[0] : '';
};

/**
 * Collects the evidence part B needs for every metric field of an index, inside an absolute
 * window. Every query carries the window; nothing reads past `asOf`. Queries run per data stream,
 * since one field can have incompatible mappings across the streams of a source.
 */
export const gatherFieldEvidence = async (opts: GatherOptions): Promise<FieldEvidence[]> => {
  const asOf = opts.asOf ?? opts.window.to;
  assertWithin(opts.window, asOf);
  const sample = sampleWindow(opts.window, opts.sampleMinutes ?? 60);
  const prefix = clusterPrefix(opts.index);

  const rawRows = ((await fromMetricsInfo(opts)) ?? (await fromFieldCaps(opts))).map((row) => ({
    ...row,
    dataStream:
      row.dataStream && !row.dataStream.includes(':') && prefix
        ? `${prefix}${row.dataStream}`
        : row.dataStream || opts.index,
  }));
  const caps = await opts.readFieldCaps(opts.index);
  // A target METRICS_INFO cannot read (not a time series stream) is read through its own field caps.
  const targets = opts.index
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part && !part.includes('*'));
  if (targets.length > 1) {
    for (const target of targets) {
      const ownInfo = await fromMetricsInfo({ ...opts, index: target });
      if (ownInfo !== undefined) continue;
      try {
        const fallback = await fromFieldCaps({ ...opts, index: target });
        rawRows.push(...fallback.map((row) => ({ ...row, dataStream: target })));
      } catch {
        // A target without readable field caps simply has no facts.
      }
    }
  }
  // OTel streams declare resource attributes as dimensions; only integration streams need this, read
  // per stream so a keyword another stream carries is never added.
  const identityByStream = new Map<string, string[]>();
  for (const stream of new Set(rawRows.map(({ dataStream }) => dataStream))) {
    try {
      const streamCaps = stream === opts.index ? caps : await opts.readFieldCaps(stream);
      identityByStream.set(
        stream,
        IDENTITY_KEYWORDS.filter((field) =>
          Object.keys(streamCaps[field] ?? {}).includes('keyword')
        )
      );
    } catch {
      identityByStream.set(stream, []);
    }
  }
  for (const row of rawRows) {
    if (row.dimensions.some((dimension) => dimension.startsWith('resource.attributes.'))) continue;
    for (const field of identityByStream.get(row.dataStream) ?? []) {
      if (!row.dimensions.includes(field)) row.dimensions.push(field);
    }
  }
  const keptFields = new Set(
    [...new Set(rawRows.map(({ field }) => field))].slice(0, opts.maxFields ?? 2000)
  );
  const rows = rawRows.filter(({ field }) => keptFields.has(field));
  const hasStartTimestamp = Boolean(caps.start_timestamp);

  const byStream = new Map<string, MetricRow[]>();
  for (const row of rows)
    byStream.set(row.dataStream, [...(byStream.get(row.dataStream) ?? []), row]);

  const perStream: FieldEvidence[] = [];
  for (const [stream, streamRows] of byStream) {
    const streamOpts = { ...opts, index: stream };
    const errors: string[] = [];
    const attempt = async <T>(step: string, run: () => Promise<T>, fallback: T): Promise<T> => {
      try {
        return await run();
      } catch {
        errors.push(`${step}_query_failed`);
        return fallback;
      }
    };
    const ranges = await attempt(
      'value_range',
      () => valueRanges(streamOpts, streamRows),
      new Map()
    );
    const kindFields = streamRows.filter(
      ({ timeSeriesMetric, mappingType }) =>
        timeSeriesMetric === 'counter' ||
        timeSeriesMetric === 'histogram' ||
        /histogram/.test(mappingType)
    );
    const starts = hasStartTimestamp
      ? await attempt(
          'start_timestamp',
          () => startTimestampSamples(streamOpts, kindFields, sample),
          new Map()
        )
      : new Map();
    const varying = await attempt(
      'cardinality',
      () => varyingDimensions(streamOpts, streamRows, sample, defaultEntityField),
      new Map<string, string[]>()
    );
    for (const row of streamRows) {
      perStream.push({
        field: row.field,
        dataStream: stream,
        mappingType: row.mappingType,
        timeSeriesMetric: row.timeSeriesMetric,
        mappingUnit: row.mappingUnit,
        dimensions: row.dimensions,
        startTimestamp: starts.get(row.field),
        valueRange: ranges.get(row.field),
        varyingDimensions: varying.get([...row.dimensions].sort().join('|')),
        evidenceErrors: errors.length > 0 ? [...errors] : undefined,
      });
    }
  }

  const typeOf = (field: string): string | undefined => {
    const byType = caps[field];
    return byType ? Object.keys(byType)[0] : undefined;
  };
  // One evidence per field: the first stream's readings, every stream and dimension it appears in.
  const merged = new Map<string, FieldEvidence>();
  for (const item of perStream) {
    const prior = merged.get(item.field);
    if (!prior) {
      merged.set(item.field, { ...item, dimensions: [...item.dimensions] });
      continue;
    }
    merged.set(item.field, {
      ...prior,
      dataStream: [...new Set([...prior.dataStream.split(','), item.dataStream])].join(','),
      dimensions: [...new Set([...prior.dimensions, ...item.dimensions])],
      mappingUnit: prior.mappingUnit ?? item.mappingUnit,
      startTimestamp: prior.startTimestamp ?? item.startTimestamp,
      valueRange: prior.valueRange ?? item.valueRange,
      varyingDimensions:
        prior.varyingDimensions || item.varyingDimensions
          ? [...new Set([...(prior.varyingDimensions ?? []), ...(item.varyingDimensions ?? [])])]
          : undefined,
    });
  }
  return [...merged.values()].map((item) => ({
    ...item,
    dimensionTypes: Object.fromEntries(
      item.dimensions.flatMap((dimension) => {
        const type = typeOf(dimension);
        return type ? [[dimension, type]] : [];
      })
    ),
  }));
};
