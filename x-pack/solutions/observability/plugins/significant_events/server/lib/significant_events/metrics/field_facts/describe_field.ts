/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { canonicalName } from './names';

export type MetricType =
  | 'counter'
  | 'gauge'
  | 'histogram'
  | 'exponential_histogram'
  | 'summary'
  | 'other';
export type CounterKind = 'cumulative' | 'delta';
export type ReadRecipe = 'rate' | 'delta_sum' | 'gauge' | 'histogram_percentile' | 'not_readable';
export type Unit =
  | 'ns'
  | 'us'
  | 'ms'
  | 's'
  | 'bytes'
  | 'ratio'
  | 'percent'
  | 'count'
  | 'count_per_s'
  | 'bytes_per_s'
  | 'celsius'
  | 'other';
export type UnitClass = 'latency' | 'count' | 'ratio' | 'bytes' | 'other';
export type UnitSource = 'mapping' | 'catalog' | 'inferred' | 'none';
export type Basis = 'mapping' | 'source_docs' | 'convention' | 'name' | 'values' | 'default';
export type EntityType = 'service' | 'dependency' | 'source';
export type NativeEntityType = 'host' | 'container' | 'node' | 'pod' | 'volume';
export type Combine = 'sum' | 'avg' | 'max' | 'merge_distribution' | 'none';

/** What the gatherer read for one metric field. Nothing here is guessed. */
export interface FieldEvidence {
  field: string;
  dataStream: string;
  /** Elasticsearch mapping type, for example `double`, `histogram`, `scaled_float`. */
  mappingType: string;
  /** `time_series_metric` from the mapping, if set. */
  timeSeriesMetric?: string;
  /** `meta.unit` from the mapping, if set and not empty. */
  mappingUnit?: string;
  dimensions: readonly string[];
  /** Series sample: how many series keep one `start_timestamp`, and how many move it per point. */
  startTimestamp?: { series: number; fixed: number; moving: number };
  /** Value range over the sample window, for the unit range check. */
  valueRange?: { min: number; max: number };
  /** Dimensions that take more than one value inside one entity over the sample window. */
  varyingDimensions?: readonly string[];
  /** Mapping type per dimension, from field caps. */
  dimensionTypes?: Readonly<Record<string, string>>;
  /** Evidence queries that failed for this field's stream; their readings are missing. */
  evidenceErrors?: readonly string[];
}

/** A catalog hint for a field the binding builder matched; only its unit is used here. */
export interface CatalogUnitHint {
  unit: string;
}

export interface FieldFacts {
  field: string;
  data_stream: string;
  mapping_type: string;
  metric_type: MetricType;
  metric_type_basis: Basis;
  counter_kind: CounterKind | null;
  counter_kind_basis: Basis | null;
  temporality: CounterKind | null;
  temporality_basis: Basis | null;
  read_recipe: ReadRecipe;
  unit: Unit;
  unit_source: UnitSource;
  unit_basis: Basis;
  unit_class: UnitClass;
  scale: number;
  bounded: boolean;
  entity: { type: EntityType; name_field: string | null };
  native_entity: { type: NativeEntityType; name_field: string } | null;
  series_split: string[];
  series_key: string[];
  combine: Combine;
  /** Every dimension the field's series carry. */
  dimensions: string[];
  /** Mapping type per dimension, when known. */
  dimension_types: Record<string, string>;
  /** True when the mapping marks this a time series metric, so `TS` can read it. */
  time_series: boolean;
  /** Checks that can only flag, never change a decision. */
  flags: string[];
}

const HISTOGRAM_MAPPING_TYPES = new Set(['histogram', 'exponential_histogram', 'tdigest']);
const SUMMARY_MAPPING_TYPES = new Set(['aggregate_metric_double']);
const NUMERIC_MAPPING_TYPES = new Set([
  'long',
  'integer',
  'short',
  'byte',
  'double',
  'float',
  'half_float',
  'scaled_float',
  'unsigned_long',
]);

/** Dimension names that identify an entity, in priority order, as canonical names. */
const SERVICE_FIELDS = ['service_name'];
const DEPENDENCY_FIELDS = [
  'db_system_name',
  'db_system',
  'messaging_system',
  'span_destination_service_resource',
];
const NATIVE_ENTITY_FIELDS: ReadonlyArray<readonly [NativeEntityType, readonly string[]]> = [
  [
    'container',
    ['container_name', 'container_id', 'kubernetes_container_name', 'k8s_container_name'],
  ],
  ['pod', ['kubernetes_pod_name', 'k8s_pod_name', 'kubernetes_pod_uid', 'k8s_pod_uid']],
  ['node', ['kubernetes_node_name', 'k8s_node_name']],
  ['volume', ['kubernetes_volume_name', 'k8s_volume_name']],
  ['host', ['host_name', 'host_hostname', 'host_id']],
];
/** Generic operation dimensions that stay apart as series per entity (OTel semantic conventions). */
const SERIES_KEY_FIELDS = [
  'http_route',
  'url_template',
  'rpc_method',
  'span_name',
  'db_operation_name',
  'messaging_destination_name',
];
/** Bookkeeping dimensions that never split a series in a meaningful way. */
const BOOKKEEPING_DIMENSIONS = new Set([
  '_metric_names_hash',
  'scope_name',
  'scope_version',
  'data_stream_dataset',
  'data_stream_namespace',
  'data_stream_type',
  'agent_id',
  'agent_ephemeral_id',
  'unit',
]);

// A process or scrape target is its own series even while only one runs (OTel instance id, Prometheus instance label).
const INSTANCE_FIELDS = ['service_instance_id', 'prometheus_labels_instance'];
/** Series identities that always split, even when cardinality is unknown. */
const IDENTITY_FIELDS = [
  'service_instance_id',
  'k8s_pod_uid',
  'kubernetes_pod_uid',
  'container_id',
  'k8s_container_name',
  'kubernetes_container_name',
];

/**
 * Resource identities, most specific first within each kind. Resource attributes describe the producer;
 * among them only identities split a series, and one per kind (a pod name says what its uid and ip say).
 */
const RESOURCE_IDENTITY_KINDS: ReadonlyArray<readonly string[]> = [
  ['service_instance_id'],
  ['k8s_container_name', 'container_name', 'container_id'],
  ['k8s_pod_name', 'k8s_pod_uid'],
  ['k8s_node_name', 'host_name', 'host_id'],
];

const narrowResourceSplit = (dimensions: string[], entityField: string | null): string[] => {
  const kept = dimensions.filter((dimension) => !dimension.startsWith('resource.attributes.'));
  const resource = dimensions.filter((dimension) => dimension.startsWith('resource.attributes.'));
  const entityCanonical = entityField ? canonicalName(entityField) : undefined;
  for (const kind of RESOURCE_IDENTITY_KINDS) {
    if (entityCanonical && kind.includes(entityCanonical)) continue;
    const pick = kind
      .map((name) => resource.find((dimension) => canonicalName(dimension) === name))
      .find(Boolean);
    if (pick) kept.push(pick);
  }
  return dimensions.filter((dimension) => kept.includes(dimension));
};

/** Unit suffixes on a canonical field name, most specific first. */
const UNIT_SUFFIXES: ReadonlyArray<readonly [RegExp, Unit]> = [
  [/(_|^)(milliseconds|millis|ms)(_total|_sum|_max|_min)?$/, 'ms'],
  [/(_|^)(microseconds|micros|us)(_total|_sum|_max|_min)?$/, 'us'],
  [/(_|^)(nanoseconds|nanos|ns)(_total|_sum|_max|_min)?$/, 'ns'],
  [/(_|^)(seconds|sec)(_total|_sum|_max|_min)?$/, 's'],
  [/(_|^)duration(_total|_sum)?$/, 'other'],
  [/(_|^)(bytes|by)(_total)?$/, 'bytes'],
  [/(_|^)(ratio|utilization|pct)$/, 'ratio'],
  [/(_|^)(percent|percentage)$/, 'percent'],
  [/(_|^)(celsius)$/, 'celsius'],
  [/_total$/, 'count'],
  [/(_|^)(count|errors|requests|calls|restarts|failures)$/, 'count'],
];

/** UCUM and Elastic mapping unit strings to the canonical unit. */
const DECLARED_UNITS: Readonly<Record<string, Unit>> = {
  ns: 'ns',
  nanos: 'ns',
  us: 'us',
  micros: 'us',
  ms: 'ms',
  millis: 'ms',
  s: 's',
  By: 'bytes',
  byte: 'bytes',
  bytes: 'bytes',
  '1': 'ratio',
  percent: 'percent',
  '%': 'percent',
  Cel: 'celsius',
};

/**
 * OpenTelemetry semantic convention names carry no unit suffix; their last segments name the
 * quantity, and the conventions fix its unit (durations and CPU time in seconds, IO and memory in
 * bytes, utilization as a ratio). Applied to dotted names only, after the suffix rules.
 */
const SEMCONV_SEGMENT_UNITS: ReadonlyArray<readonly [RegExp, Unit]> = [
  [/(^|\.)cpu\.time$/, 's'],
  [/(^|\.)(duration|uptime)$/, 's'],
  [
    /(^|\.)(memory|filesystem|fs|volume)\.(usage|available|capacity|rss|working_set|limit|request|used|free)$/,
    'bytes',
  ],
  [/(^|\.)memory\.(page_faults|major_page_faults)$/, 'count'],
  [/(^|\.)(network|disk)\.io$/, 'bytes'],
  [/(^|\.)(utilization|limit_utilization|request_utilization)$/, 'ratio'],
  [/(^|\.)(errors|dropped|restarts|count|operations|packets)$/, 'count'],
];

const semconvUnit = (field: string): Unit | undefined => {
  const name = field.replace(/^(metrics\.)/, '');
  if (!name.includes('.') || /_/.test(name.split('.').pop() ?? '')) return undefined;
  return SEMCONV_SEGMENT_UNITS.find(([pattern]) => pattern.test(name))?.[1];
};

const canonicalDeclaredUnit = (unit: string): Unit | undefined => {
  if (DECLARED_UNITS[unit]) return DECLARED_UNITS[unit];
  // UCUM annotations such as `{request}` or `{restart}` are counts.
  if (/^\{[^}]+\}$/.test(unit)) return 'count';
  return undefined;
};

const unitClassOf = (unit: Unit): UnitClass => {
  switch (unit) {
    case 'ns':
    case 'us':
    case 'ms':
    case 's':
      return 'latency';
    case 'count':
    case 'count_per_s':
      return 'count';
    case 'ratio':
    case 'percent':
      return 'ratio';
    case 'bytes':
    case 'bytes_per_s':
      return 'bytes';
    default:
      return 'other';
  }
};

const decideMetricType = (evidence: FieldEvidence): { metricType: MetricType; basis: Basis } => {
  const { timeSeriesMetric, mappingType, field } = evidence;
  if (mappingType === 'exponential_histogram') {
    return { metricType: 'exponential_histogram', basis: 'mapping' };
  }
  // Metricbeat's Prometheus rate_counters store the increase since the last scrape in `<name>.rate`,
  // mapped as a gauge: a delta counter by the integration's convention.
  if (/^prometheus\..+\.rate$/.test(field)) return { metricType: 'counter', basis: 'convention' };
  if (timeSeriesMetric === 'counter' || timeSeriesMetric === 'gauge') {
    return { metricType: timeSeriesMetric, basis: 'mapping' };
  }
  if (timeSeriesMetric === 'histogram' || HISTOGRAM_MAPPING_TYPES.has(mappingType)) {
    return { metricType: 'histogram', basis: 'mapping' };
  }
  if (timeSeriesMetric === 'summary' || SUMMARY_MAPPING_TYPES.has(mappingType)) {
    return { metricType: 'summary', basis: 'mapping' };
  }
  if (!NUMERIC_MAPPING_TYPES.has(mappingType)) return { metricType: 'other', basis: 'mapping' };
  const name = canonicalName(field);
  if (/(_total|_count)$/.test(name)) return { metricType: 'counter', basis: 'name' };
  return { metricType: 'gauge', basis: 'default' };
};

/**
 * An Elasticsearch `counter` is cumulative by definition. Series metadata can only turn that into
 * delta, when `start_timestamp` moves with every point in most series.
 */
const decideKind = (
  evidence: FieldEvidence,
  defaultKind: CounterKind,
  defaultBasis: Basis
): { kind: CounterKind; basis: Basis } => {
  const sample = evidence.startTimestamp;
  if (sample && sample.series > 0) {
    if (sample.moving > sample.series / 2) return { kind: 'delta', basis: 'source_docs' };
    if (sample.fixed > sample.series / 2) return { kind: 'cumulative', basis: 'source_docs' };
  }
  return { kind: defaultKind, basis: defaultBasis };
};

const decideUnit = (
  evidence: FieldEvidence,
  metricType: MetricType,
  hint?: CatalogUnitHint
): { unit: Unit; source: UnitSource; basis: Basis; flags: string[] } => {
  const flags: string[] = [];
  const fromMapping = evidence.mappingUnit
    ? canonicalDeclaredUnit(evidence.mappingUnit)
    : undefined;
  if (fromMapping) return { unit: fromMapping, source: 'mapping', basis: 'mapping', flags };
  const fromCatalog = hint ? canonicalDeclaredUnit(hint.unit) : undefined;
  let unit: Unit | undefined = fromCatalog;
  let source: UnitSource = fromCatalog ? 'catalog' : 'inferred';
  let basis: Basis = fromCatalog ? 'convention' : 'name';
  if (!unit) {
    const name = canonicalName(evidence.field);
    const dotted = semconvUnit(evidence.field);
    // A dotted semconv name decides first: its suffix words are quantities, not unit suffixes.
    unit = dotted ?? UNIT_SUFFIXES.find(([pattern]) => pattern.test(name))?.[1];
    if (dotted) basis = 'convention';
  }
  if (!unit && metricType === 'counter') unit = 'count';
  if (!unit) return { unit: 'other', source: 'none', basis: 'default', flags };
  const range = evidence.valueRange;
  if (unit === 'ratio' && range && range.max > 1.0001) {
    flags.push('ratio_above_one');
    if (range.max <= 100.0001) {
      unit = 'percent';
      basis = 'values';
      source = 'inferred';
    } else {
      unit = 'other';
      basis = 'values';
      source = 'inferred';
    }
  }
  if (unit === 'percent' && range && range.max <= 1.0001 && range.max > 0) {
    flags.push('percent_at_most_one');
  }
  return { unit, source, basis, flags };
};

const findDimension = (
  dimensions: readonly string[],
  canonicalCandidates: readonly string[]
): string | undefined => {
  for (const candidate of canonicalCandidates) {
    const match = dimensions.find((dimension) => canonicalName(dimension) === candidate);
    if (match) return match;
  }
  return undefined;
};

/** Metric name namespaces of OTel collector receivers for datastores, queues and proxies. */
const DEPENDENCY_METRIC_NAMESPACES = [
  'redis',
  'postgresql',
  'mysql',
  'mongodb',
  'memcached',
  'elasticsearch',
  'kafka',
  'rabbitmq',
  'nginx',
  'apache',
  'haproxy',
  'httpcheck',
  'sqlserver',
  'oracledb',
  'zookeeper',
];
/** Dimensions that name a dependency instance, as canonical names. Host names are not identities here. */
const DEPENDENCY_IDENTITY_FIELDS = [
  'service_name',
  'server_address',
  'service_instance_id',
  'http_url',
  'url_full',
  'net_peer_name',
];
const WORKLOAD_FIELDS = ['kubernetes_deployment_name', 'k8s_deployment_name', 'container_name'];

const metricNamespace = (field: string): string => canonicalName(field).split('_')[0];

const decideEntity = (
  field: string,
  dimensions: readonly string[]
): Pick<FieldFacts, 'entity' | 'native_entity'> => {
  let nativeEntity: FieldFacts['native_entity'] = null;
  for (const [type, candidates] of NATIVE_ENTITY_FIELDS) {
    const found = findDimension(dimensions, candidates);
    if (found) {
      nativeEntity = { type, name_field: found };
      break;
    }
  }
  const namespace = metricNamespace(field);
  const service = findDimension(dimensions, SERVICE_FIELDS);
  const host = findDimension(dimensions, ['host_name', 'host_hostname']);
  // Collector self telemetry describes the pipeline; system metrics describe the host.
  if (namespace === 'otelcol') {
    return { entity: { type: 'source', name_field: service ?? null }, native_entity: nativeEntity };
  }
  if (namespace === 'system') {
    return {
      entity: { type: 'source', name_field: host ?? nativeEntity?.name_field ?? null },
      native_entity: host ? { type: 'host', name_field: host } : nativeEntity,
    };
  }
  // A named service wins: client metrics of a queue or datastore live inside that service.
  if (!service && DEPENDENCY_METRIC_NAMESPACES.includes(namespace)) {
    return {
      entity: {
        type: 'dependency',
        name_field: findDimension(dimensions, DEPENDENCY_IDENTITY_FIELDS) ?? null,
      },
      native_entity: nativeEntity,
    };
  }
  if (service)
    return { entity: { type: 'service', name_field: service }, native_entity: nativeEntity };
  const dependency = findDimension(dimensions, DEPENDENCY_FIELDS);
  if (dependency) {
    return { entity: { type: 'dependency', name_field: dependency }, native_entity: nativeEntity };
  }
  const workload = findDimension(dimensions, WORKLOAD_FIELDS);
  if (workload)
    return { entity: { type: 'service', name_field: workload }, native_entity: nativeEntity };
  return {
    entity: { type: 'source', name_field: nativeEntity?.name_field ?? null },
    native_entity: nativeEntity,
  };
};

const decideCombine = (metricType: MetricType, unit: Unit, bounded: boolean): Combine => {
  switch (metricType) {
    case 'histogram':
    case 'exponential_histogram':
      return 'merge_distribution';
    case 'counter':
      return 'sum';
    case 'summary':
      return 'avg';
    case 'gauge':
      // Worst series first: averaging across series hides one container near its limit.
      if (unit === 'bytes' || unit === 'count') return bounded ? 'max' : 'sum';
      return 'max';
    default:
      return 'none';
  }
};

/** Returns the deterministic facts for one metric field from what the gatherer read. */
export const describeField = (evidence: FieldEvidence, hint?: CatalogUnitHint): FieldFacts => {
  const { metricType, basis: metricTypeBasis } = decideMetricType(evidence);
  const flags: string[] = [...(evidence.evidenceErrors ?? [])];

  let counterKind: CounterKind | null = null;
  let counterKindBasis: Basis | null = null;
  let temporality: CounterKind | null = null;
  let temporalityBasis: Basis | null = null;
  if (metricType === 'counter' && metricTypeBasis === 'convention') {
    counterKind = 'delta';
    counterKindBasis = 'convention';
  } else if (metricType === 'counter') {
    const decided = decideKind(
      evidence,
      'cumulative',
      metricTypeBasis === 'mapping' ? 'mapping' : 'name'
    );
    counterKind = decided.kind;
    counterKindBasis = decided.basis;
  }
  if (metricType === 'histogram' || metricType === 'exponential_histogram') {
    // Elasticsearch stores OTel histograms as per-document distributions (delta) unless metadata says otherwise.
    const decided = decideKind(evidence, 'delta', 'convention');
    temporality = decided.kind;
    temporalityBasis = decided.basis;
    if (temporality === 'cumulative') flags.push('cumulative_histogram');
  }

  const readRecipe: ReadRecipe =
    metricType === 'counter'
      ? counterKind === 'delta'
        ? 'delta_sum'
        : 'rate'
      : metricType === 'histogram' || metricType === 'exponential_histogram'
        ? 'histogram_percentile'
        : metricType === 'gauge' || metricType === 'summary'
          ? 'gauge'
          : 'not_readable';

  const decidedUnit = decideUnit(evidence, metricType, hint);
  flags.push(...decidedUnit.flags);
  const bounded = decidedUnit.unit === 'ratio' || decidedUnit.unit === 'percent';

  const { entity, native_entity: nativeEntity } = decideEntity(evidence.field, evidence.dimensions);
  const varying = new Set(evidence.varyingDimensions ?? []);
  const seriesKey = evidence.dimensions.filter((dimension) =>
    SERIES_KEY_FIELDS.includes(canonicalName(dimension))
  );
  const candidateSplit = evidence.dimensions.filter(
    (dimension) =>
      dimension !== entity.name_field &&
      !seriesKey.includes(dimension) &&
      !BOOKKEEPING_DIMENSIONS.has(canonicalName(dimension)) &&
      ((evidence.varyingDimensions === undefined &&
        IDENTITY_FIELDS.includes(canonicalName(dimension))) ||
        varying.has(dimension) ||
        // A process instance is its own series even while only one instance runs.
        INSTANCE_FIELDS.includes(canonicalName(dimension)))
  );
  const seriesSplit = narrowResourceSplit(candidateSplit, entity.name_field);

  return {
    field: evidence.field,
    data_stream: evidence.dataStream,
    mapping_type: evidence.mappingType,
    metric_type: metricType,
    metric_type_basis: metricTypeBasis,
    counter_kind: counterKind,
    counter_kind_basis: counterKindBasis,
    temporality,
    temporality_basis: temporalityBasis,
    read_recipe: readRecipe,
    unit: decidedUnit.unit,
    unit_source: decidedUnit.source,
    unit_basis: decidedUnit.basis,
    unit_class: unitClassOf(decidedUnit.unit),
    scale: 1,
    bounded,
    entity,
    native_entity: nativeEntity,
    series_split: seriesSplit,
    series_key: seriesKey,
    combine: decideCombine(metricType, decidedUnit.unit, bounded),
    dimensions: [...evidence.dimensions],
    dimension_types: { ...(evidence.dimensionTypes ?? {}) },
    time_series: evidence.timeSeriesMetric !== undefined,
    flags,
  };
};
