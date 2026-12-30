/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { EntityDefinitionsClient, RegisteredEntityDefinition } from '@kbn/entity-store/server';
import type {
  AlertCounts,
  AlertCountsDiagnostic,
  AlertCountsError,
  AttributeValuesResponse,
  CombinedAlertCounts,
  DetailsResponse,
  GetTypesResponse,
  InventoryRow,
  InventoryType,
  InventoryTypeColumn,
  ListProbeDiagnostic,
  ListQueryDiagnostic,
  ListResponse,
  PlanResponse,
  QueryExecutionStats,
  SourceError,
  UnavailableColumn,
  UnsupportedMetric,
} from '../../common';
import { InventoryRequestError } from '../inventory/errors/inventory_request_error';
import { InventoryTypeDefinitionError } from '../inventory/errors/inventory_type_definition_error';
import { InventoryTypeNotFoundError } from '../inventory/errors/inventory_type_not_found_error';
import {
  alignEntityEvents,
  applyLimit,
  applyValueLabels,
  executeEsql,
  fillColumns,
  interpretPlanResult,
  isVerificationError,
  mergeMetricSeries,
  mergeRows,
  orderRows,
  planRowLimit,
  probeSources,
  summarizeResults,
  toEsqlRequestBody,
  toErrorDetail,
} from '../inventory/executor';
import type { EsqlQueryResult, EsqlStats, PlanResult, ProbeResult } from '../inventory/executor';
import {
  buildColumns,
  buildEntityEventsPlan,
  buildEntityEventsQuery,
  DETAILS_ROW_LIMIT,
  ENTITY_ID_COLUMN,
  generateDetailsQueries,
  generateListQueries,
  getDynamicBlock,
  hasComputableMetrics,
  planSources,
  resolveIdentityPlan,
} from '../inventory/generator';
import type { GeneratedQuery, IdentityPlan, OutputColumn, QueryPlan } from '../inventory/generator';
import { listSkippedMetricsOnPlan } from '../inventory/generator/metrics/utils';
import type { ListAttributeValuesRequest, ListRequest } from '../inventory/types';
import type { DetailsRequest } from '../inventory/types';
import {
  alertCountLimitReason,
  partialAlertCountsReason,
  ruleLimitReason,
} from '../inventory/reasons';
import {
  ALERT_COUNT_COLUMN,
  IN_MAINTENANCE_COUNT_COLUMN,
  buildAlertingV2AlertCountQuery,
  buildClassicAlertCountQuery,
  CLASSIC_ALERT_INDICES,
  combineAlertCounts,
  MAX_ALERT_COUNT_ROWS,
  MAX_V2_ALERT_COUNT_ROWS,
  MAX_V2_RULE_IDS,
  selectRulesForIdentity,
  V2_ALERT_COUNT_COLUMN,
  V2_ALERT_INDEX,
  V2_ALERT_LOOKBACK_MS,
} from '../inventory/alerts';
import type { V2AlertRule } from '../inventory/alerts';
import { AlertCountSourceError } from './alert_count_source_error';
import { listAttributeValues } from './list_attribute_values';
import { toTypeColumns } from './type_columns';

/** One alert system whose active alerts are counted per entity. */
interface AlertCountSource {
  indexPattern: string;
  countColumn: string;
  maxRows: number;
  /**
   * Returns null when there is nothing to count. Throws `InventoryDefinitionError` when the identity
   * cannot be read from this system's alerts.
   */
  buildQuery: () => Promise<GeneratedQuery | null>;
}

/** The alerting v2 alert rules of the request's space, as far as one lookup returned them. */
export interface AlertingV2RulesPage {
  rules: V2AlertRule[];
  /** How many alert rules exist; more than `rules.length` when the lookup was cut short. */
  total: number;
}

/** Looks up the alerting v2 alert rules of the request's space, as the requesting user. */
export type ListAlertingV2Rules = () => Promise<AlertingV2RulesPage>;

/** The HTTP status of a Boom error, which keeps it in `output.statusCode`; null for any other error. */
const boomStatus = (error: unknown): number | null =>
  typeof error === 'object' &&
  error !== null &&
  'output' in error &&
  typeof error.output === 'object' &&
  error.output !== null &&
  'statusCode' in error.output &&
  typeof error.output.statusCode === 'number'
    ? error.output.statusCode
    : null;

/** Everything the list queries are generated from. */
interface ListPlan {
  /** The probe of each distinct source pattern, in source order. */
  probes: Map<string, ProbeResult>;
  /** The plans to run; a source whose probe failed has none here or in `queries`. */
  plans: QueryPlan[];
  identity: IdentityPlan;
  columns: OutputColumn[];
  queries: GeneratedQuery[];
  /** Wall time of the concurrent probes, in fractional milliseconds. */
  probesMs: number;
}

/** One details query and the plan it was generated from. */
interface PlannedDetailsQuery {
  plan: QueryPlan;
  query: GeneratedQuery;
}

/** Everything the details queries are generated from. */
interface DetailsPlan {
  /** The probe of each distinct source pattern, in source order. */
  probes: Map<string, ProbeResult>;
  /** Every plan of a source whose probe did not fail, in plan order. */
  probedPlans: QueryPlan[];
  /** The queries to run, in plan order: one per probed plan with a computable metric. */
  plannedQueries: PlannedDetailsQuery[];
  columns: OutputColumn[];
  /** Wall time of the concurrent probes, in fractional milliseconds. */
  probesMs: number;
}

/** How many time buckets each details query asks `TBUCKET` for across the window. */
const DETAILS_BUCKET_COUNT = 100;

type ExecutionStats = Omit<QueryExecutionStats, 'isPartial'>;

const NO_EXECUTION_STATS: ExecutionStats = {
  took: null,
  documentsFound: null,
  valuesLoaded: null,
  rowsEmitted: null,
  cpuNanos: null,
  driverNanos: null,
  bytesRead: null,
  shards: null,
};

const toExecutionStats = (stats: EsqlStats | null): ExecutionStats => {
  if (stats === null) {
    return NO_EXECUTION_STATS;
  }
  const {
    took,
    documentsFound,
    valuesLoaded,
    rowsEmitted,
    cpuNanos,
    driverNanos,
    bytesRead,
    shards,
  } = stats;
  return {
    took,
    documentsFound,
    valuesLoaded,
    rowsEmitted,
    cpuNanos,
    driverNanos,
    bytesRead,
    shards,
  };
};

const toQueryDiagnostic = (
  { indexPattern, engine }: Pick<QueryPlan, 'indexPattern' | 'engine'>,
  { esql, params }: GeneratedQuery,
  outcome: PromiseSettledResult<EsqlQueryResult>,
  error: SourceError | null
): ListQueryDiagnostic => {
  const base = { indexPattern, engine, esql, params, error };
  if (outcome.status === 'rejected') {
    return { ...base, ...NO_EXECUTION_STATS, rowCount: 0, isPartial: null };
  }
  const { stats, isPartial } = outcome.value;
  return { ...base, ...toExecutionStats(stats), rowCount: stats.rowCount, isPartial };
};

const toProbeOutcome = (probe: ProbeResult): ListProbeDiagnostic['outcome'] => {
  if (probe.failed) {
    return 'failed';
  }
  return probe.hasTimeSeries ? 'time_series' : 'no_time_series';
};

const toProbeError = (probe: ProbeResult): SourceError | null =>
  probe.failed ? { kind: 'failed', status: probe.status, reason: probe.reason } : null;

const toProbeDiagnostic = (indexPattern: string, probe: ProbeResult): ListProbeDiagnostic => {
  const {
    query: { esql, params },
    execution: { stats, isPartial },
  } = probe;
  return {
    indexPattern,
    esql,
    params,
    outcome: toProbeOutcome(probe),
    ...toExecutionStats(stats),
    isPartial,
    error: toProbeError(probe),
  };
};

const toResponseColumns = (columns: OutputColumn[]): InventoryTypeColumn[] =>
  columns.map(({ name, kind, agg, unit }) => ({
    name,
    kind,
    ...(agg !== undefined ? { agg } : {}),
    ...(unit !== undefined ? { unit } : {}),
  }));

const unsupportedMetricsForPlans = (plans: QueryPlan[]): UnsupportedMetric[] =>
  plans.flatMap((plan) => listSkippedMetricsOnPlan(plan));

/** Throws `InventoryRequestError` when the entities cannot be turned into a details query. */
const assertDetailsEntities = (
  type: string,
  identity: IdentityPlan,
  entities: DetailsRequest['entities']
): void => {
  const { groupingFields, compositions, rawIdentityColumns } = identity;
  if (entities.length === 0) {
    throw new InventoryRequestError(
      `At least one entity is required to get the details of type "${type}"`
    );
  }
  if (rawIdentityColumns.size > 0) {
    throw new InventoryRequestError(
      `Details are not available for type "${type}": its identity is the computed entity.id, so a list row carries no raw identity value`
    );
  }
  const identityFields = new Set(groupingFields);
  entities.forEach((entity, position) => {
    const unknownField = Object.keys(entity).find((field) => !identityFields.has(field));
    if (unknownField !== undefined) {
      throw new InventoryRequestError(
        `"${unknownField}" is not an identity field of type "${type}"`
      );
    }
    // An entity missing a field of every composition contradicts the presence filter and matches nothing.
    const fillsComposition = compositions.some((fields) =>
      fields.every((field) => Object.hasOwn(entity, field) && entity[field] !== null)
    );
    if (!fillsComposition) {
      throw new InventoryRequestError(
        `The entity at position ${position} does not have a non-null value for every field of any identity of type "${type}"`
      );
    }
  });
};

// Keeps the entries of `byEntityId` whose entity id is the `entity.id` of one of the returned rows.
const restrictToRows = <T>(
  byEntityId: Record<string, T>,
  rows: InventoryRow[]
): Record<string, T> =>
  Object.fromEntries(
    rows.flatMap((row) => {
      const entityId = row[ENTITY_ID_COLUMN];
      return typeof entityId === 'string' && entityId in byEntityId
        ? [[entityId, byEntityId[entityId]]]
        : [];
    })
  );

// Both maps are cut to the returned rows. `inMaintenanceByEntityId` stays a subset of
// `byEntityId`: its entries are the alerts of the same entities that are in a maintenance window.
const restrictAlertCountsToRows = (
  { byEntityId, inMaintenanceByEntityId, errors }: AlertCounts,
  rows: InventoryRow[]
): CombinedAlertCounts => ({
  byEntityId: restrictToRows(byEntityId, rows),
  inMaintenanceByEntityId: restrictToRows(inMaintenanceByEntityId, rows),
  errors,
});

const toAlertCountsDiagnostic = ({ query, errors }: AlertCounts): AlertCountsDiagnostic => ({
  query,
  errors,
});

// The counts of each system cut to the returned rows and added into the one count of the response,
// beside the query and errors of each system.
const toAlertCountsFields = (
  classic: AlertCounts,
  v2: AlertCounts | undefined,
  rows: InventoryRow[]
): Pick<ListResponse, 'alertCounts' | 'alertCountsBySystem'> => ({
  alertCounts: combineAlertCounts(
    restrictAlertCountsToRows(classic, rows),
    v2 ? restrictAlertCountsToRows(v2, rows) : undefined
  ),
  alertCountsBySystem: {
    classic: toAlertCountsDiagnostic(classic),
    ...(v2 ? { v2: toAlertCountsDiagnostic(v2) } : {}),
  },
});

export class InventoryService {
  constructor(
    private readonly definitionsClient: Pick<EntityDefinitionsClient, 'get' | 'list'>,
    private readonly esClient: ElasticsearchClient,
    private readonly logger: Logger,
    private readonly spaceId: string,
    /** Absent when alerting v2 is not available; the response then counts the classic alerts only. */
    private readonly listAlertingV2Rules?: ListAlertingV2Rules,
    private readonly features: { entityEventsEnabled?: boolean } = {}
  ) {}

  /**
   * Returns one entry per registered definition that has a `dynamic` block, in registry order.
   * Skips a definition that throws `InventoryDefinitionError` after logging a warning, and rethrows any other error.
   */
  listTypes = async (): Promise<GetTypesResponse> => {
    const definitions = await this.definitionsClient.list();
    const types = definitions.flatMap((definition) => {
      if (!this.hasDynamicDefinition(definition)) {
        return [];
      }
      try {
        return [this.buildType(definition)];
      } catch (error) {
        if (error.name !== 'InventoryDefinitionError') {
          throw error;
        }
        this.logger.warn(`Entity inventory skipped type "${definition.type}": ${error.message}`);
        return [];
      }
    });
    return { types };
  };

  /**
   * Lists the entities of a type seen in the window: probes every source pattern, then runs one
   * query per plan concurrently (a `TS` plan beside the `FROM` plan of a source that has a
   * time-series index) and merges the rows by `entity.id`, newest `last_seen` first.
   * Throws `InventoryTypeNotFoundError` when no `dynamic` definition is registered for the type and `InventoryTypeDefinitionError` when the definition cannot be turned into queries. A
   * source whose probe failed runs no plan, and a query that fails or reads nothing usable loses its
   * rows; each is reported in the `error` of its probe or query and never fails the request. A
   * partial result keeps its rows. `truncated` is true only when the row limit left rows out.
   * `queries[]` lists every plan query sent and `probes[]` every probe, each with the stats
   * Elasticsearch returned; `provenance` covers the returned rows only, and `timings` gives the wall time
   * of the whole call (`totalMs`) and of each phase, measured with `performance.now()`.
   */
  list = async ({
    type,
    window,
    limit,
    includeAlertCounts,
    signal,
  }: ListRequest): Promise<ListResponse> => {
    const startedAtMs = performance.now();
    const definition = await this.getDynamicDefinition(type);
    const definedAtMs = performance.now();
    const { probes, plans, identity, columns, queries, probesMs } = await this.planList(
      definition,
      window,
      limit,
      signal
    );
    const plannedAtMs = performance.now();

    // Settled, not raced: one failing source must not hide the rows of the others. The alert count
    // queries run beside the list queries, and a failure is reported in the `errors` of the counts.
    const { listAlertingV2Rules } = this;
    const [outcomes, alerts, alertsV2] = await Promise.all([
      Promise.allSettled(queries.map((query) => executeEsql(this.esClient, query, { signal }))),
      includeAlertCounts
        ? this.countAlerts(
            definition,
            {
              indexPattern: CLASSIC_ALERT_INDICES,
              countColumn: ALERT_COUNT_COLUMN,
              maxRows: MAX_ALERT_COUNT_ROWS,
              buildQuery: async () => buildClassicAlertCountQuery(definition, this.spaceId),
            },
            signal
          )
        : undefined,
      includeAlertCounts && listAlertingV2Rules
        ? this.countAlerts(
            definition,
            {
              indexPattern: V2_ALERT_INDEX,
              countColumn: V2_ALERT_COUNT_COLUMN,
              maxRows: MAX_V2_ALERT_COUNT_ROWS,
              buildQuery: () => this.buildAlertingV2Query(definition, listAlertingV2Rules),
            },
            signal
          )
        : undefined,
    ]);
    const queriedAtMs = performance.now();

    // One per plan: why its rows were lost, null when they were kept.
    const queryErrors: Array<SourceError | null> = plans.map(() => null);
    const unavailableColumns: UnavailableColumn[] = [];
    const results = outcomes.flatMap((outcome, planIndex): PlanResult[] => {
      const plan = plans[planIndex];
      if (outcome.status === 'rejected') {
        // Logs that are not shaped like entity events fail verification; they hold no entities.
        if (!plan.entityEvents || !isVerificationError(outcome.reason)) {
          queryErrors[planIndex] = { kind: 'failed', ...toErrorDetail(outcome.reason) };
        }
        return [];
      }
      const { columns: resultColumns, rows } = outcome.value;
      const result: PlanResult = { plan, columns: resultColumns, rows };
      // Entity events are an extra source: having none is not a problem to report.
      if (plan.entityEvents) {
        return [result];
      }
      const {
        usable,
        reason,
        unavailableColumns: planUnavailableColumns,
      } = interpretPlanResult(result, identity, columns);
      if (!usable) {
        queryErrors[planIndex] = { kind: 'unusable', status: null, reason: reason ?? 'unusable' };
        return [];
      }
      unavailableColumns.push(...planUnavailableColumns);
      return [{ ...result, rows: applyValueLabels(rows, plan) }];
    });

    const merged = mergeRows(alignEntityEvents(results, `${type}.uid`), columns);
    const ordered = orderRows(merged.rows);
    const { truncated } = summarizeResults(results, limit, ordered.length);
    const rows = fillColumns(applyLimit(ordered, limit), columns);
    const processedAtMs = performance.now();

    return {
      columns: toResponseColumns(columns),
      rows,
      provenance: restrictToRows(merged.provenance, rows),
      truncated,
      queries: outcomes.map((outcome, planIndex) =>
        toQueryDiagnostic(plans[planIndex], queries[planIndex], outcome, queryErrors[planIndex])
      ),
      probes: [...probes].map(([indexPattern, probe]) => toProbeDiagnostic(indexPattern, probe)),
      timings: {
        definitionMs: definedAtMs - startedAtMs,
        planningMs: plannedAtMs - definedAtMs,
        probesMs,
        queriesMs: queriedAtMs - plannedAtMs,
        processingMs: processedAtMs - queriedAtMs,
        totalMs: processedAtMs - startedAtMs,
      },
      unavailableColumns,
      unsupportedMetrics: unsupportedMetricsForPlans(plans),
      ...(alerts ? toAlertCountsFields(alerts, alertsV2, rows) : {}),
    };
  };

  /** Returns the metric series of the requested entities, merged across the type's sources. */
  details = async ({
    type,
    window,
    entities,
    signal,
  }: DetailsRequest): Promise<DetailsResponse> => {
    const startedAtMs = performance.now();
    const definition = await this.getDynamicDefinition(type);
    const definedAtMs = performance.now();
    const { probes, probedPlans, plannedQueries, columns, probesMs } = await this.planDetails(
      definition,
      window,
      entities,
      signal
    );
    const plannedAtMs = performance.now();

    const outcomes = await Promise.allSettled(
      plannedQueries.map(({ query }) => executeEsql(this.esClient, query, { signal }))
    );
    const queriedAtMs = performance.now();

    const results = outcomes.flatMap((outcome, position): PlanResult[] => {
      if (outcome.status === 'rejected') {
        return [];
      }
      const { columns: resultColumns, rows } = outcome.value;
      return [{ plan: plannedQueries[position].plan, columns: resultColumns, rows }];
    });
    const { timeseries } = mergeMetricSeries(results, columns);
    const truncated = outcomes.some(
      (outcome) =>
        outcome.status === 'fulfilled' && outcome.value.stats.rowCount >= DETAILS_ROW_LIMIT
    );
    const processedAtMs = performance.now();

    return {
      timeseries,
      truncated,
      queries: outcomes.map((outcome, position) => {
        const { plan, query } = plannedQueries[position];
        const error: SourceError | null =
          outcome.status === 'rejected'
            ? { kind: 'failed', ...toErrorDetail(outcome.reason) }
            : null;
        return toQueryDiagnostic(plan, query, outcome, error);
      }),
      probes: [...probes].map(([indexPattern, probe]) => toProbeDiagnostic(indexPattern, probe)),
      timings: {
        definitionMs: definedAtMs - startedAtMs,
        planningMs: plannedAtMs - definedAtMs,
        probesMs,
        queriesMs: queriedAtMs - plannedAtMs,
        processingMs: processedAtMs - queriedAtMs,
        totalMs: processedAtMs - startedAtMs,
      },
      unsupportedMetrics: unsupportedMetricsForPlans(probedPlans),
    };
  };

  /**
   * Builds the v2 count query over the alerts of the rules that exist now and group by an identity
   * field. Returns null when there is no such rule. A rule lookup that fails, or a space with more
   * rules than the query can be given, is thrown as an `AlertCountSourceError`, because a partial
   * list would undercount without saying so.
   */
  private buildAlertingV2Query = async (
    definition: RegisteredEntityDefinition,
    listRules: ListAlertingV2Rules
  ): Promise<GeneratedQuery | null> => {
    let page: AlertingV2RulesPage;
    try {
      page = await listRules();
    } catch (error) {
      const detail = toErrorDetail(error);
      throw new AlertCountSourceError('failed', {
        ...detail,
        status: detail.status ?? boomStatus(error),
      });
    }
    if (page.total > MAX_V2_RULE_IDS) {
      throw new AlertCountSourceError('limitReached', {
        status: null,
        reason: ruleLimitReason(page.total, MAX_V2_RULE_IDS),
      });
    }
    const rules = selectRulesForIdentity(definition, page.rules);
    if (rules.length === 0) {
      return null;
    }
    return buildAlertingV2AlertCountQuery(definition, {
      spaceId: this.spaceId,
      from: new Date(Date.now() - V2_ALERT_LOOKBACK_MS),
      rules,
    });
  };

  /**
   * Counts the active alerts of one alert system for every entity of the definition's type with
   * one query. A definition whose identity cannot be read from an alert, or a query that fails, is
   * reported in `errors` and leaves the counts empty; nothing here fails the request.
   *
   * `byEntityId` counts every active alert, including the ones in a maintenance window, as the
   * other Kibana alert counts do. `inMaintenanceByEntityId` counts the part of those alerts that is
   * in a maintenance window. It is a subset of `byEntityId`, not a second bucket, so the two must
   * not be added: the active alerts outside a window are
   * `byEntityId[id] - (inMaintenanceByEntityId[id] ?? 0)`. Only the classic query reports the
   * alerts in a maintenance window; the map of the v2 alerts stays empty.
   */
  private countAlerts = async (
    definition: RegisteredEntityDefinition,
    { indexPattern, countColumn, maxRows, buildQuery }: AlertCountSource,
    signal: AbortSignal | undefined
  ): Promise<AlertCounts> => {
    let query: GeneratedQuery | null;
    try {
      query = await buildQuery();
    } catch (error) {
      if (error instanceof AlertCountSourceError) {
        // Expected for a user without access to the rules, so not logged above debug.
        this.logger.debug(
          `Entity inventory could not count the alerts of ${indexPattern}: ${error.message}`
        );
        return {
          byEntityId: {},
          inMaintenanceByEntityId: {},
          query: null,
          errors: [{ indexPattern, kind: error.kind, ...error.detail }],
        };
      }
      if (error.name !== 'InventoryDefinitionError') {
        this.logger.error(
          `Entity inventory could not build the alert count query: ${error.message}`
        );
      }
      return {
        byEntityId: {},
        inMaintenanceByEntityId: {},
        query: null,
        errors: [
          {
            indexPattern,
            kind: 'unusable',
            status: null,
            reason: error.message,
          },
        ],
      };
    }

    if (!query) {
      return { byEntityId: {}, inMaintenanceByEntityId: {}, query: null, errors: [] };
    }

    const [outcome] = await Promise.allSettled([executeEsql(this.esClient, query, { signal })]);
    const queryPlan = { indexPattern, engine: 'FROM' } as const;
    if (outcome.status === 'rejected') {
      const detail = toErrorDetail(outcome.reason);
      return {
        byEntityId: {},
        inMaintenanceByEntityId: {},
        query: toQueryDiagnostic(queryPlan, query, outcome, { kind: 'failed', ...detail }),
        errors: [{ indexPattern, kind: 'failed', ...detail }],
      };
    }

    const { rows, isPartial } = outcome.value;
    const diagnostic = toQueryDiagnostic(queryPlan, query, outcome, null);
    const errors: AlertCountsError[] = [];
    if (isPartial) {
      errors.push({
        indexPattern,
        kind: 'partial',
        status: null,
        reason: partialAlertCountsReason(),
      });
    }
    if (rows.length >= maxRows) {
      errors.push({
        indexPattern,
        kind: 'limitReached',
        status: null,
        reason: alertCountLimitReason(maxRows),
      });
    }
    const byEntityId: Record<string, number> = {};
    const inMaintenanceByEntityId: Record<string, number> = {};
    for (const row of rows) {
      const entityId = row[ENTITY_ID_COLUMN];
      const count = row[countColumn];
      if (typeof entityId !== 'string' || typeof count !== 'number') {
        continue;
      }
      // `count` is every active alert of the entity; `inMaintenance` is how many of those are in a
      // maintenance window. It is part of `count`, never added to it, and an entity with none is
      // left out of the second map.
      byEntityId[entityId] = count;
      // Only the classic query reports the alerts in a maintenance window; the v2 rows have no such
      // column, so its map stays empty.
      const inMaintenance = row[IN_MAINTENANCE_COUNT_COLUMN];
      if (typeof inMaintenance === 'number' && inMaintenance > 0) {
        inMaintenanceByEntityId[entityId] = inMaintenance;
      }
    }
    return { byEntityId, inMaintenanceByEntityId, query: diagnostic, errors };
  };

  /** Lists the values a dropdown can offer for an attribute; see `listAttributeValues`. */
  listAttributeValues = (request: ListAttributeValuesRequest): Promise<AttributeValuesResponse> =>
    listAttributeValues(
      {
        getDynamicDefinition: this.getDynamicDefinition,
        esClient: this.esClient,
        logger: this.logger,
      },
      request
    );

  /**
   * Plans the request exactly as `list` does, probes included, and returns the probes and the list
   * queries `list` would send as `POST /_query` bodies, without running the list queries.
   * Throws as `list` does.
   */
  plan = async ({ type, window, limit, signal }: ListRequest): Promise<PlanResponse> => {
    const definition = await this.getDynamicDefinition(type);
    const { probes, plans, queries } = await this.planList(definition, window, limit, signal);
    return {
      probes: [...probes].map(([indexPattern, probe]) => ({
        indexPattern,
        request: toEsqlRequestBody(probe.query),
        hasTimeSeries: probe.failed ? null : probe.hasTimeSeries,
        error: toProbeError(probe),
      })),
      queries: plans.map(({ indexPattern, engine }, position) => ({
        indexPattern,
        engine,
        request: toEsqlRequestBody(queries[position]),
      })),
      unsupportedMetrics: unsupportedMetricsForPlans(plans),
    };
  };

  private hasDynamicDefinition = (definition: RegisteredEntityDefinition): boolean =>
    Boolean(definition.dynamic);

  /**
   * Returns the definition of `type` when it has a `dynamic` block. Throws
   * `InventoryTypeNotFoundError` when the entity store has no definition for the type, or the
   * definition has no `dynamic` block.
   */
  private getDynamicDefinition = async (type: string): Promise<RegisteredEntityDefinition> => {
    const definition = await this.definitionsClient.get(type);
    if (!definition) {
      throw new InventoryTypeNotFoundError(type, 'no entity definition is registered for it');
    }
    if (!this.hasDynamicDefinition(definition)) {
      throw new InventoryTypeNotFoundError(type, 'its entity definition has no dynamic block');
    }
    return definition;
  };

  /**
   * Probes every source pattern, then plans one `FROM` query per source and a `TS` query before it
   * where the probe found a time-series index. The columns and queries come from every plan, so a
   * definition error never depends on a probe; a source whose probe failed keeps its columns but
   * runs no query, and its probe carries the error. Rethrows `InventoryDefinitionError` as
   * `InventoryTypeDefinitionError` after logging it at error level: a registered definition that
   * cannot be queried is a server bug, not a problem with the request.
   */
  private planList = async (
    definition: RegisteredEntityDefinition,
    window: ListRequest['window'],
    limit: number,
    signal: AbortSignal | undefined
  ): Promise<ListPlan> => {
    try {
      const { sources } = getDynamicBlock(definition);
      const probesStartedAtMs = performance.now();
      const probes = await probeSources(
        this.esClient,
        sources.map(({ indexPattern }) => indexPattern),
        { signal }
      );
      const probesMs = performance.now() - probesStartedAtMs;
      const failedPatterns = new Set(
        [...probes].flatMap(([indexPattern, { failed }]) => (failed ? [indexPattern] : []))
      );

      const allPlans = planSources(
        definition,
        sources.map(({ indexPattern }) => {
          const probe = probes.get(indexPattern);
          return { hasTimeSeries: probe !== undefined && !probe.failed && probe.hasTimeSeries };
        })
      );
      const identity = resolveIdentityPlan(definition);
      const columns = buildColumns(definition, allPlans, identity);
      const allQueries = generateListQueries(definition, allPlans, window, planRowLimit(limit));
      const runnable = allPlans.flatMap((plan, position) =>
        failedPatterns.has(plan.indexPattern) ? [] : [{ plan, query: allQueries[position] }]
      );
      const eventsQuery = this.features.entityEventsEnabled
        ? buildEntityEventsQuery(definition, {
            identity,
            columns,
            window,
            limit: planRowLimit(limit),
          })
        : undefined;
      // Last in plan order, so source metrics and identity win. Attributes follow the newest `last_seen`.
      if (eventsQuery) {
        runnable.push({ plan: buildEntityEventsPlan(allPlans.length), query: eventsQuery });
      }
      return {
        probes,
        plans: runnable.map(({ plan }) => plan),
        identity,
        columns,
        queries: runnable.map(({ query }) => query),
        probesMs,
      };
    } catch (error) {
      if (error.name !== 'InventoryDefinitionError') {
        throw error;
      }
      const definitionError = new InventoryTypeDefinitionError(definition.type, error.message);
      this.logger.error(definitionError.message);
      throw definitionError;
    }
  };

  /** Returns the probes, the plans of every source whose probe did not fail and their details queries. */
  private planDetails = async (
    definition: RegisteredEntityDefinition,
    window: DetailsRequest['window'],
    entities: DetailsRequest['entities'],
    signal: AbortSignal | undefined
  ): Promise<DetailsPlan> => {
    try {
      const { sources } = getDynamicBlock(definition);
      const identity = resolveIdentityPlan(definition);
      assertDetailsEntities(definition.type, identity, entities);

      const probesStartedAtMs = performance.now();
      const probes = await probeSources(
        this.esClient,
        sources.map(({ indexPattern }) => indexPattern),
        { signal }
      );
      const probesMs = performance.now() - probesStartedAtMs;
      const failedPatterns = new Set(
        [...probes].flatMap(([indexPattern, { failed }]) => (failed ? [indexPattern] : []))
      );

      const allPlans = planSources(
        definition,
        sources.map(({ indexPattern }) => {
          const probe = probes.get(indexPattern);
          return { hasTimeSeries: probe !== undefined && !probe.failed && probe.hasTimeSeries };
        })
      );
      const columns = buildColumns(definition, allPlans, identity);
      const computablePlans = allPlans.filter(hasComputableMetrics);
      // Every plan passed has a computable metric, so `computableQueries[position]` is `computablePlans[position]`'s query.
      const computableQueries = generateDetailsQueries(
        definition,
        computablePlans,
        window,
        entities,
        DETAILS_BUCKET_COUNT
      );
      const plannedQueries = computablePlans.flatMap((plan, position) =>
        failedPatterns.has(plan.indexPattern) ? [] : [{ plan, query: computableQueries[position] }]
      );
      return {
        probes,
        probedPlans: allPlans.filter(({ indexPattern }) => !failedPatterns.has(indexPattern)),
        plannedQueries,
        columns,
        probesMs,
      };
    } catch (error) {
      if (error.name !== 'InventoryDefinitionError') {
        throw error;
      }
      const definitionError = new InventoryTypeDefinitionError(definition.type, error.message);
      this.logger.error(definitionError.message);
      throw definitionError;
    }
  };

  private buildType = (definition: RegisteredEntityDefinition): InventoryType => {
    const { type, name, description } = definition;
    const {
      sources,
      displayLabels,
      suggestedFilters = [],
      defaultColumns,
      category,
    } = getDynamicBlock(definition);
    const identityPlan = resolveIdentityPlan(definition);
    const columns = buildColumns(
      definition,
      sources.map(({ attributes, metrics }, index) => ({
        index,
        attributes: attributes ?? [],
        metrics: metrics ?? [],
      })),
      identityPlan
    );
    return {
      type,
      name,
      description,
      identityFields: identityPlan.groupingFields,
      columns: toTypeColumns(columns, displayLabels),
      suggestedFilters,
      sources: sources.map(({ indexPattern, filter }) => ({ indexPattern, filter })),
      // Returned as declared, so the app sees a type without metadata and applies its fallbacks.
      defaultColumns,
      category,
    };
  };
}
