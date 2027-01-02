/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type {
  DefinitionCategory,
  DynamicMetricAgg,
  DynamicMetricUnit,
} from '@kbn/entity-store/common';

export type { DefinitionCategory, DynamicMetricAgg, DynamicMetricUnit };

/** Lists entities from OpenTelemetry entity events, beside the sources of each definition. */
export const ENTITY_EVENTS_ENABLED_FLAG = 'observability.entityEventsEnabled';

/** The most rows one list request may ask for, and the route's default `limit`. */
export const MAX_LIST_LIMIT = 9_999;

/** The longest text the values route accepts as a filter value, and so the longest it offers. */
export const MAX_FILTER_VALUE_LENGTH = 256;

export const MAX_FILTER_VALUES = 100;

/** One ES|QL cell: a scalar, or an array when the column is multi-valued. */
export type ESQLValue = estypes.FieldValue | estypes.FieldValue[];

/** One row keyed by column name; a column the row does not carry is absent. */
export type InventoryRow = Record<string, ESQLValue>;

/** Entity id to attribute or metric column to the index pattern of the source that supplied the value. */
export type Provenance = Record<string, Record<string, string>>;

/**
 * Why a probe or query's rows were lost, safe to return to the caller; never a stack.
 * - `failed`: Elasticsearch answered with an error or did not answer.
 * - `unusable`: the response was read and judged unusable; its rows are dropped.
 */
export interface SourceError {
  kind: 'failed' | 'unusable';
  /** The HTTP status of a `failed` request; null when there was no response, and for `unusable`. */
  status: number | null;
  reason: string;
}

/**
 * A source of the filter values route whose values were lost or may be incomplete, safe to return
 * to the caller; never a stack.
 */
export interface AttributeValuesSourceError {
  indexPattern: string;
  /**
   * - `failed`: the probe or the values query failed, so values may be missing.
   * - `partial`: some shards or clusters did not answer, so values may be missing.
   * - `noReadableIndex`: nothing the user may read matches the pattern. This is routine when a
   *   definition declares several sources and the deployment has data for only some of them.
   */
  kind: 'failed' | 'partial' | 'noReadableIndex';
  /** The HTTP status Elasticsearch answered with, null when there was no response. */
  status: number | null;
  reason: string;
}

/**
 * What an output column holds.
 * - `id`: `entity.id`, the key of the entity as a whole. It is always the first column.
 * - `identity`: a field of the definition's identity fields, such as `host.id` or `host.name`.
 *   Several can be null on one row, as an entity may be reported under one naming convention.
 * - `attribute`: any other field of the definition.
 * - `metric`: a window aggregate declared on a `dynamic` source (`agg` / optional `unit` on the column).
 * - `last_seen`: when the entity was last reported.
 */
export type OutputColumnKind = 'id' | 'identity' | 'attribute' | 'metric' | 'last_seen';

/** The ES|QL source command a plan runs under. */
export type QueryEngine = 'TS' | 'FROM';

/** Named ES|QL parameters in the request-body shape. */
export type NamedParams = Array<Record<string, string | number | boolean>>;

export interface InventoryTypeColumn {
  name: string;
  kind: OutputColumnKind;
  /** The definition's display label for this column, when it declared one. */
  label?: string;
  /** Present when `kind` is `metric`. */
  agg?: DynamicMetricAgg;
  /** Present when `kind` is `metric` and the definition declared a unit. */
  unit?: DynamicMetricUnit;
}

export interface InventoryTypeSource {
  indexPattern: string;
  filter?: string;
}

export interface InventoryType {
  type: string;
  name: string;
  description?: string;
  /** The identity plan's grouping fields. */
  identityFields: string[];
  columns: InventoryTypeColumn[];
  /** The definition's `dynamic.suggestedFilters`, in display order; empty when it suggests none. */
  suggestedFilters: string[];
  /** The definition's `dynamic.sources`, in source order. */
  sources: InventoryTypeSource[];
  /**
   * Columns visible by default, in display order; absent shows every column. The first one leads
   * the row and names the entity, and the app falls back to the first non-null identity field when
   * it is empty.
   */
  defaultColumns?: string[];
  /** The definition's `dynamic.category`, the family the type is grouped under; absent when it declares none. */
  category?: DefinitionCategory;
}

export interface GetTypesResponse {
  types: InventoryType[];
}

/**
 * An attribute or metric column one source cannot fill because no index behind its pattern maps the
 * field. One entry per column; a metric the engine cannot compute is an `UnsupportedMetric` instead.
 */
export interface UnavailableColumn {
  column: string;
  indexPattern: string;
  field: string;
}

/**
 * A metric the generator skipped for a plan because the engine cannot compute it (rates under
 * `FROM`). Same shape as the generator's skipped-metrics helper.
 */
export interface UnsupportedMetric {
  indexPattern: string;
  engine: QueryEngine;
  /** Output column name (= metric `name`). */
  column: string;
  field: string;
  agg: DynamicMetricAgg;
}

/** Shard counts summed over every cluster of `_clusters.details`. */
export interface QueryShardStats {
  total: number;
  successful: number | null;
  skipped: number | null;
  failed: number | null;
}

/**
 * The execution metadata Elasticsearch returns for one ES|QL query; each field is null when the
 * query failed or the response did not carry it.
 */
export interface QueryExecutionStats {
  /** Elasticsearch cluster time in milliseconds, not wall time. */
  took: number | null;
  /** Documents Elasticsearch visited, not matched. */
  documentsFound: number | null;
  /** Field values Elasticsearch read. */
  valuesLoaded: number | null;
  /** Rows every operator emitted, summed over every driver. */
  rowsEmitted: number | null;
  /** CPU time of every driver, in nanoseconds. */
  cpuNanos: number | null;
  /** Elapsed time of every driver, summed, in nanoseconds. */
  driverNanos: number | null;
  bytesRead: number | null;
  shards: QueryShardStats | null;
  /** Null when the query failed. */
  isPartial: boolean | null;
}

/** One plan query sent to Elasticsearch; a failed query has null stats and `rowCount` 0. */
export interface ListQueryDiagnostic extends QueryExecutionStats {
  indexPattern: string;
  engine: QueryEngine;
  esql: string;
  params: NamedParams;
  rowCount: number;
  /** Why the query's rows were lost; null when they were kept, partial results included. */
  error: SourceError | null;
}

/**
 * Why alert counts are missing or incomplete, safe to return to the caller; never a stack.
 * - `failed`: Elasticsearch answered the count query with an error or did not answer.
 * - `unusable`: no count query could be built, because the type's identity cannot be read from an alert.
 * - `partial`: some shards or clusters did not answer, so counts may be missing.
 * - `limitReached`: the query hit its entity limit, so entities with fewer alerts may show no count.
 */
export interface AlertCountsError {
  indexPattern: string;
  kind: 'failed' | 'unusable' | 'partial' | 'limitReached';
  /** The HTTP status Elasticsearch answered with; null when there was no response, and for the other kinds. */
  status: number | null;
  reason: string;
}

/**
 * The active alerts of the entities of a type, of every alert system added into one
 * (`ListResponse.alertCounts`), or of one system (see `AlertCounts`).
 */
export interface CombinedAlertCounts {
  /**
   * Entity id to the number of active alerts (of one system, or of every system when combined) whose
   * grouping fields reproduce the entity's identity. An entity with none is absent, and one whose
   * alerts group by other fields than its identity is undercounted. Classic counts above the
   * `COUNT_DISTINCT` precision threshold (3000) are approximate; alerting v2 counts are exact.
   */
  byEntityId: Record<string, number>;
  /**
   * Entity id to the number of the active alerts of `byEntityId` that are in a maintenance window
   * (`kibana.alert.maintenance_window_ids` has a value). It is a snapshot from the last rule run: an
   * alert is in a window when it was created while the window was active and no rule run since has
   * seen the window end. An entity with none is absent.
   */
  inMaintenanceByEntityId: Record<string, number>;
  /** Why counts are missing or incomplete, kept apart from the `error` of the list queries, which are about rows. */
  errors: AlertCountsError[];
}

/** The count query of one alert system and why its counts are missing or incomplete. */
export interface AlertCountsDiagnostic {
  /**
   * The query sent, or null when none was sent: it could not be built (see `errors` for why), or
   * there was nothing to count, as when an alerting v2 space has no rule that groups by an identity
   * field. Then `errors` is empty.
   */
  query: ListQueryDiagnostic | null;
  /** Why the counts of this system are missing or incomplete. */
  errors: AlertCountsError[];
}

/** The active alerts of the entities of a type, counted by one query over the alert indices of one alert system. */
export type AlertCounts = CombinedAlertCounts & AlertCountsDiagnostic;

/**
 * What the probe of one source pattern decided: `time_series` and `no_time_series` plan queries,
 * `failed` runs none (see the probe's `error`).
 */
export type ProbeOutcomeKind = 'time_series' | 'no_time_series' | 'failed';

/** One probe the planning sent to Elasticsearch; stats are null when it threw, a verification error included. */
export interface ListProbeDiagnostic extends QueryExecutionStats {
  indexPattern: string;
  esql: string;
  params: NamedParams;
  outcome: ProbeOutcomeKind;
  /** Why the probe failed, always of kind `failed`; null unless `outcome` is `failed`. */
  error: SourceError | null;
}

/**
 * Server phases of one `_list` call, in fractional milliseconds of monotonic time. The phases run
 * one after another, so `definitionMs + planningMs + queriesMs + processingMs` is about `totalMs`.
 */
export interface ListTimings {
  /** Looking up the type's definition. */
  definitionMs: number;
  /** Probes and query generation. */
  planningMs: number;
  /** The concurrent probes alone; part of `planningMs`. */
  probesMs: number;
  /** The concurrent plan queries, from the first sent to the last settled, including converting each response to rows. */
  queriesMs: number;
  /** Interpreting, merging, ordering, limiting and filling the rows. */
  processingMs: number;
  totalMs: number;
}

/** One row per entity seen in the window, merged across the type's sources. */
export interface ListResponse {
  columns: InventoryTypeColumn[];
  /** Every row carries every column, null where no source produced a value. */
  rows: InventoryRow[];
  /** For each returned row's `entity.id`, the index pattern that supplied each attribute and metric value. */
  provenance: Provenance;
  /** True only when the row limit left rows out; a failed or partial query does not set it. */
  truncated: boolean;
  /** One entry per plan query sent, in plan order, each with its own `error`; probes are in `probes`. */
  queries: ListQueryDiagnostic[];
  /** One entry per distinct source pattern probed, in source order; a failed probe runs no query. */
  probes: ListProbeDiagnostic[];
  timings: ListTimings;
  unavailableColumns: UnavailableColumn[];
  /** Metrics omitted from a plan's STATS because the engine cannot compute them (e.g. rates on `FROM`). */
  unsupportedMetrics: UnsupportedMetric[];
  /**
   * Present only when the request set `includeAlertCounts`; covers the returned rows only. The
   * active alerts of every alert system as one count per entity, with one set of `errors`. See
   * `alertCountsBySystem` for each system's own query and errors.
   */
  alertCounts?: CombinedAlertCounts;
  /**
   * Present with `alertCounts`, for diagnostics: the count query and errors of each alert system
   * whose counts were added into `alertCounts`. `v2` is present when the stack has alerting v2.
   * The systems are counted apart because they fail and change independently, and an alert id is
   * only unique within its own system.
   */
  alertCountsBySystem?: AlertCountsBySystem;
}

/** The count query and errors of each alert system whose counts `ListResponse.alertCounts` adds into one. */
export interface AlertCountsBySystem {
  classic: AlertCountsDiagnostic;
  v2?: AlertCountsDiagnostic;
}

/** The body the inventory sends to Elasticsearch's `POST /_query` for one query. */
export interface EsqlRequestBody {
  query: string;
  params: NamedParams;
  include_execution_metadata: true;
  /** Query DSL that narrows the documents the query runs on; absent when nothing narrows them. */
  filter?: estypes.QueryDslQueryContainer;
}

/** One probe the planning ran, and what it decided. */
export interface PlanProbe {
  indexPattern: string;
  request: EsqlRequestBody;
  /** Whether the probe found a readable time-series index; null when the probe failed. */
  hasTimeSeries: boolean | null;
  /** Why the probe failed, always of kind `failed`; null when it did not. */
  error: SourceError | null;
}

/** One list query `_list` would send for the same request. */
export interface PlanQuery {
  indexPattern: string;
  engine: QueryEngine;
  request: EsqlRequestBody;
}

/** The probes the planning ran and the list queries `_list` would send; only the probes are executed. */
export interface PlanResponse {
  /** One entry per distinct source pattern, in source order; a failed probe runs no query. */
  probes: PlanProbe[];
  /** One entry per plan query `_list` would send, in plan order; a source whose probe failed has none. */
  queries: PlanQuery[];
  /** Metrics that would be omitted from those plan queries (e.g. rates on `FROM`). */
  unsupportedMetrics: UnsupportedMetric[];
}

/** The values a dropdown can offer, merged across the sources of the types in scope. */
export interface AttributeValuesResponse {
  /** The distinct values as the list shows them, sorted, at most the limit. */
  values: string[];
  /** The selected values that are not among the values offered; empty when the request has a search. */
  invalidSelections: string[];
  /** True only when the limit left values out; a failed source is reported in `errors`. */
  truncated: boolean;
  errors: AttributeValuesSourceError[];
  /** Server phases of the call, as in `_list`; the probes are the longest of the types in scope. */
  timings: ListTimings;
}

/** One point of a metric series: `x` is the bucket start as an ISO timestamp, `y` the metric value in that bucket. */
export interface MetricSeriesPoint {
  x: string;
  y: number;
}

/** Metric series keyed by `entity.id`, then by metric column name; an entity or metric without a value is absent. */
export type MetricSeriesByEntityId = Record<string, Record<string, MetricSeriesPoint[]>>;

/** The most entities one `_details` request may name. */
export const MAX_DETAILS_ENTITIES = 100;

/** The metric series of the requested entities, merged across the type's sources, with the diagnostics of every probe and details query. */
export interface DetailsResponse {
  timeseries: MetricSeriesByEntityId;
  /** True when a details query returned `DETAILS_ROW_LIMIT` (10000) rows, its `LIMIT`, so rows past it may be missing. */
  truncated: boolean;
  queries: ListQueryDiagnostic[];
  probes: ListProbeDiagnostic[];
  timings: ListTimings;
  unsupportedMetrics: UnsupportedMetric[];
}
