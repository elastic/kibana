/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { esql } from '@elastic/esql';
import { UI_SETTINGS } from '@kbn/data-plugin/common';
import { TIME_SYSTEM_PARAMS, escapeEsqlColumnName } from '@kbn/esql-language';
import { partition } from 'lodash';
import type { DateRange, IndexPattern, OriginalColumn } from '../types';
import type {
  StaticValueIndexPatternColumn,
  TermsIndexPatternColumn,
} from '../datasources/operations';
import type { FormBasedLayer, GenericIndexPatternColumn } from '../datasources/types';
import {
  getSamplingValue,
  isColumnFormatted,
  isColumnOfType,
} from '../datasources/form_based/helpers';
import { DEFAULT_STATIC_VALUE } from './constants';
import { usesImplicitTimeFilter } from './uses_implicit_time_filter';
import { convertToAbsoluteDateRange } from './date_range';
import type { EsqlConversionFailureReason } from './to_esql_failure_reasons';
import { buildOuterTopNFilter } from './build_outer_top_n_filter';
import {
  buildOtherBucketOutputParts,
  buildOuterTopNOtherRemap,
} from './build_outer_top_n_other_remap';
import { createEsAggsIdMapEntry } from './create_es_aggs_id_map_entry';
import { convertMetric } from './convert_metric';
import type {
  ColumnRoles,
  ConversionContext,
  ConversionState,
  EsqlConversion,
  EsqlConversionResult,
  EsqlQueryFailure,
} from './esql_conversion';
import { getEsqlQueryFailedResult } from './esql_conversion';
import { getTermsConversionFailure } from './get_terms_conversion_failure';
import { resolveBucketExpression } from './resolve_bucket_expression';
import type { UiSettingsReader } from './operations/types';

export type { ColumnRoles } from './esql_conversion';

// esAggs column ID manipulation functions
export const extractAggId = (id: string) => id.split('.')[0].split('-')[2];

const areValidEsqlConversionItems = (
  metrics: EsqlConversion[]
): metrics is EsqlConversionResult[] => metrics.every((m) => typeof m === 'object' && 'esql' in m);

/**
 * Result type for generateEsqlQuery.
 * Either a successful conversion with the ES|QL query,
 * or a failure with a specific reason.
 */
interface EsqlQuerySuccess {
  success: true;
  esql: string;
  partialRows: boolean;
  esAggsIdMap: Record<string, OriginalColumn[]>;
}

export type EsqlQueryResult = EsqlQuerySuccess | EsqlQueryFailure;

/**
 * Type guard to check if the result is a successful ES|QL query.
 */
export const isEsqlQuerySuccess = (result: unknown): result is EsqlQuerySuccess =>
  result !== null && typeof result === 'object' && 'success' in result && result.success === true;

/**
 * Type guard to check if the result is a failed ES|QL query.
 */
export const isEsqlQueryFailure = (result: unknown): result is EsqlQueryFailure =>
  result !== null && typeof result === 'object' && 'success' in result && result.success === false;

/**
 * Keeps the first fragment for each ES|QL output name. Elasticsearch collapses repeated
 * expressions into a single result column, so emitting them twice yields a query whose
 * columns don't match what Lens expects.
 */
function dedupeFragmentsByOutputName(conversions: EsqlConversionResult[]): string[] {
  const seenOutputNames = new Set<string>();
  const fragments: string[] = [];

  for (const { esql: fragment, outputName } of conversions) {
    if (seenOutputNames.has(outputName)) {
      continue;
    }
    seenOutputNames.add(outputName);
    fragments.push(fragment);
  }

  return fragments;
}

/**
 * Format a result column reference for SORT / LIMIT BY.
 * - Field paths (e.g. agent.keyword): per-segment escape — never wrap the whole path.
 * - Expression/agg output names (e.g. COUNT(bytes), BUCKET(timestamp, 1 day)): quote as a
 *   single identifier.
 */
const quoteEsqlColumnRef = (name: string): string => {
  const trimmed = name.trim();
  if (trimmed.includes('(') || trimmed.includes(')')) {
    return escapeEsqlColumnName(trimmed, { asExpression: true });
  }
  return escapeEsqlColumnName(trimmed);
};

interface EsqlSortKey {
  /** SORT expression, already escaped. */
  expr: string;
  direction: string;
}

/**
 * `STATS` needs an aggregation, but an alphabetically ranked outer dimension only needs the
 * grouping keys. `KEEP` drops this column before the values reach the enclosing query.
 */
const OUTER_TOP_N_GROUPING_ONLY_METRIC = 'COUNT(*)';

/** Sorting twice by the same expression is redundant; the first direction wins. */
const formatSortKeys = (keys: EsqlSortKey[]): string => {
  const seenExprs = new Set<string>();
  const clauses: string[] = [];

  for (const { expr, direction } of keys) {
    if (seenExprs.has(expr)) {
      continue;
    }
    seenExprs.add(expr);
    clauses.push(`${expr} ${direction}`);
  }

  return clauses.join(', ');
};

/**
 * Name of the column holding an outer dimension's ranking metric. It must differ from the
 * metric's own output name, which the leaf `STATS` also produces.
 */
const getOuterRankAlias = (sourceField: string): string =>
  `rank_${sourceField.replace(/[^A-Za-z0-9_]/g, '_')}`;

/** Long 0/1 flag used to sort `"Other"` last under DESC without typing the chart metric. */
const getOtherBucketNamedFlagAlias = (sourceField: string): string =>
  `named_${sourceField.replace(/[^A-Za-z0-9_]/g, '_')}`;

/** Typed group key for Top values + Other: the field value for top-N rows, null for Other. */
const getOtherBucketKeyAlias = (sourceField: string): string =>
  `key_${sourceField.replace(/[^A-Za-z0-9_]/g, '_')}`;

/**
 * Creates an allocator that returns a helper column name, adding the first free numeric suffix
 * when the name is taken by a column the query uses or by a data view field. The Other key
 * column is created before `STATS`, so reusing the name of a field that `STATS` reads would
 * replace that field's values.
 */
const createHelperAliasAllocator = (
  takenNames: Iterable<string>,
  isDataViewField: (name: string) => boolean
) => {
  const taken = new Set(takenNames);
  return (baseName: string): string => {
    let alias = baseName;
    for (let suffix = 1; taken.has(alias) || isDataViewField(alias); suffix++) {
      alias = `${baseName}_${suffix}`;
    }
    taken.add(alias);
    return alias;
  };
};

/** Fails for layer features that have no ES|QL equivalent. */
const validateLayer = (
  layer: FormBasedLayer,
  indexPattern: IndexPattern
): EsqlQueryFailure | undefined => {
  for (const col of Object.values(layer.columns)) {
    if (col.operationType === 'formula') {
      return getEsqlQueryFailedResult('formula_not_supported');
    }
    if (col.timeShift) {
      return getEsqlQueryFailedResult('time_shift_not_supported');
    }
    if ('sourceField' in col && indexPattern.getFieldByName(col.sourceField)?.runtime) {
      return getEsqlQueryFailedResult('runtime_field_not_supported');
    }
  }

  if (getSamplingValue(layer) !== 1) {
    return getEsqlQueryFailedResult('sampling_not_supported');
  }

  return undefined;
};

/**
 * Converts static value columns into `EVAL` assignments and registers each one in
 * `state.esAggsIdMap` so the text-based layer can map the column.
 */
const convertStaticValues = (
  staticValueEntries: Array<readonly [string, GenericIndexPatternColumn]>,
  { layer, indexPattern, uiSettings, dateRange }: ConversionContext,
  state: ConversionState,
  columnRoles?: ColumnRoles
): string[] => {
  const staticValueEvals: string[] = [];
  staticValueEntries.forEach(([colId, col], index) => {
    const staticCol = col as StaticValueIndexPatternColumn;
    const value = staticCol.params?.value ?? `${DEFAULT_STATIC_VALUE}`;

    // Generate a column name for the static value
    // Priority: 1) semantic role name from visualization, 2) 'static_value' for single, 3) 'static_value_N' for multiple
    const roleName = columnRoles?.[colId];
    let esAggsId: string;
    if (roleName) {
      esAggsId = `static_${roleName}`;
    } else if (staticValueEntries.length === 1) {
      esAggsId = 'static_value';
    } else {
      esAggsId = `static_value_${index}`;
    }

    const format = isColumnFormatted(col) ? col.params?.format : undefined;

    // Add to esAggsIdMap so the column can be mapped in text-based layer
    state.esAggsIdMap[esAggsId] = [
      ...(state.esAggsIdMap[esAggsId] ?? []),
      ...createEsAggsIdMapEntry({
        col,
        colId,
        format,
        layer,
        indexPattern,
        uiSettings,
        dateRange,
      }),
    ];

    // Generate EVAL statement using composer literal helpers
    staticValueEvals.push(`${esAggsId} = ${esql.num(Number(value))}`);
  });
  return staticValueEvals;
};

type BucketEntry = readonly [string, GenericIndexPatternColumn];

interface TermsBucket {
  col: TermsIndexPatternColumn;
  index: number;
}

interface BucketTopology {
  termsBuckets: TermsBucket[];
  innerTermsBucket: TermsBucket | undefined;
  leadingBucketEntries: BucketEntry[];
  hasTrailingBuckets: boolean;
  hasUnsupportedDateHistogramNesting: boolean;
  hasBucketBetweenTermsDimensions: boolean;
}

/** Describes how the Top values dimensions sit among the layer's buckets. */
const analyzeBucketTopology = (bucketEsAggsEntries: BucketEntry[]): BucketTopology => {
  const termsBuckets = bucketEsAggsEntries.flatMap(([, col], index) =>
    isColumnOfType<TermsIndexPatternColumn>('terms', col) ? [{ col, index }] : []
  );

  // Lens nests buckets in column order: the last Top values dimension is the innermost one,
  // buckets before it are its outer groups (`LIMIT n BY`) and buckets after it, such as a date
  // histogram, split each of its values further.
  const innerTermsBucket = termsBuckets.at(-1);
  const leadingBucketEntries = innerTermsBucket
    ? bucketEsAggsEntries.slice(0, innerTermsBucket.index)
    : [];
  const hasTrailingBuckets = innerTermsBucket
    ? innerTermsBucket.index < bucketEsAggsEntries.length - 1
    : false;
  // An outer Top values dimension is ranked over the whole data set, so a non-terms bucket
  // above it (top N per date bucket) cannot be expressed with the `IN (subquery)` filter.
  const firstLeadingTermsIndex = leadingBucketEntries.findIndex(([, col]) =>
    isColumnOfType<TermsIndexPatternColumn>('terms', col)
  );
  const hasOuterTermsBelowOtherBucket =
    firstLeadingTermsIndex > -1 &&
    leadingBucketEntries
      .slice(0, firstLeadingTermsIndex)
      .some(([, col]) => !isColumnOfType<TermsIndexPatternColumn>('terms', col));

  return {
    termsBuckets,
    innerTermsBucket,
    leadingBucketEntries,
    hasTrailingBuckets,
    // Unsupported when a Top values sits under a non-terms leading bucket, or when both leading
    // and trailing exist (e.g. terms, terms, date_histogram). Trailing buckets alone (Top values
    // above a date histogram) are handled as a global top-N time series.
    hasUnsupportedDateHistogramNesting:
      hasOuterTermsBelowOtherBucket || (hasTrailingBuckets && leadingBucketEntries.length > 0),
    // Other is supported on the first bucket when the inner Top values is that column or sits
    // directly below it: alone, above a date histogram, or the outer of two adjacent Top values.
    // A bucket between two Top values stays gated: the nested path limits by the outer key only.
    // An inner Top values Other (or terms under a date histogram) also stays gated — DSL builds
    // one Other per parent bucket.
    hasBucketBetweenTermsDimensions: leadingBucketEntries.length > 1,
  };
};

// Only single-field Top values on one field produce the same bucket expression, which
// collapses into one result column that the Other remap would replace with its key,
// dropping the inner group. Multi-field dimensions are gated on their own.
const isSingleFieldTerms = ({ params }: TermsIndexPatternColumn): boolean =>
  (params.secondaryFields?.length ?? 0) === 0;

/** The first reason a Top values dimension cannot be converted, if any. */
const getTermsFailureReason = (
  termsBuckets: TermsBucket[],
  {
    hasUnsupportedDateHistogramNesting,
    hasBucketBetweenTermsDimensions,
  }: Pick<BucketTopology, 'hasUnsupportedDateHistogramNesting' | 'hasBucketBetweenTermsDimensions'>
): EsqlConversionFailureReason | undefined =>
  termsBuckets
    .map(({ col, index }) =>
      getTermsConversionFailure(col, {
        hasUnsupportedDateHistogramNesting,
        termsBucketCount: termsBuckets.length,
        supportsOtherBucket: index === 0 && !hasBucketBetweenTermsDimensions,
        hasDuplicateTermsField:
          isSingleFieldTerms(col) &&
          termsBuckets.some(
            (other) =>
              other.index !== index &&
              other.col.sourceField === col.sourceField &&
              isSingleFieldTerms(other.col)
          ),
      })
    )
    .find((reason): reason is EsqlConversionFailureReason => reason !== undefined);

export function generateEsqlQuery(
  esAggEntries: Array<readonly [string, GenericIndexPatternColumn]>,
  layer: FormBasedLayer,
  indexPattern: IndexPattern,
  uiSettings: UiSettingsReader,
  dateRange: DateRange,
  nowInstant: Date,
  columnRoles?: ColumnRoles,
  /** ES|QL condition of the chart-scoped panel query, if any. */
  panelQueryCondition?: string
): EsqlQueryResult {
  // esql mode variables
  const partialRows = true;

  const layerFailure = validateLayer(layer, indexPattern);
  if (layerFailure) {
    return layerFailure;
  }

  // indexPattern.title is the actual ES pattern
  // ES|QL Composer API docs: https://github.com/elastic/esql-js/blob/main/src/composer/README.md
  const source = `${esql.src(indexPattern.title)}`;
  // Repeated by every `FROM` of the query, including the Top values subqueries
  const sourceFilters: string[] = [];
  if (panelQueryCondition) {
    sourceFilters.push(`WHERE ${panelQueryCondition}`);
  }

  const omitTimeFilter = usesImplicitTimeFilter({
    indexPattern,
    columns: esAggEntries.map(([, col]) => col),
  });
  if (indexPattern.timeFieldName && !omitTimeFilter) {
    const [ESQL_TIME_RANGE_START, ESQL_TIME_RANGE_END] = TIME_SYSTEM_PARAMS;
    const timeField = `${esql.col(indexPattern.timeFieldName)}`;
    sourceFilters.push(
      `WHERE ${timeField} >= ${ESQL_TIME_RANGE_START} AND ${timeField} <= ${ESQL_TIME_RANGE_END}`
    );
  }
  const queryParts: string[] = [`FROM ${source}`, ...sourceFilters];

  const histogramBarsTarget = uiSettings.get<number>(UI_SETTINGS.HISTOGRAM_BAR_TARGET);
  const absDateRange = convertToAbsoluteDateRange(dateRange, nowInstant);

  const hasDateHistogram = esAggEntries.some(([, col]) => col.operationType === 'date_histogram');

  const context: ConversionContext = {
    layer,
    indexPattern,
    uiSettings,
    dateRange,
    absDateRange,
    histogramBarsTarget,
    hasDateHistogram,
  };

  // Maps each ES|QL output column name to the Lens columns reading from it. Several Lens columns
  // can resolve to the same ES|QL column, so entries are appended rather than replaced, and the
  // expression is emitted only once. Metric maps feed terms orderBy / outer top-N re-aggregation;
  // bucket maps track aliases filled while resolving bucket expressions.
  const state: ConversionState = {
    esAggsIdMap: {},
    metricOutputNamesByColId: new Map(),
    metricExpressionsByColId: new Map(),
    resolvedBucketExprs: new Map(),
    usedBucketAliases: new Set(),
    bucketAliasesByExpression: new Map(),
  };

  const [metricEsAggsEntries, bucketEsAggsEntries] = partition(
    esAggEntries,
    ([_, col]) => !col.isBucketed
  );

  // Separate static_value columns from regular metrics
  const [staticValueEntries, regularMetricEntries] = partition(
    metricEsAggsEntries,
    ([_, col]) => col.operationType === 'static_value'
  );

  // Static values become EVAL statements
  const staticValueEvals = convertStaticValues(staticValueEntries, context, state, columnRoles);

  // Process metrics (excluding static_value which is handled above)
  const metricsResult: EsqlConversion[] = regularMetricEntries.map(([colId, col]) =>
    convertMetric({ colId, col, columnRoles }, context, state)
  );

  // Check for metric conversion errors with a type guard
  if (!areValidEsqlConversionItems(metricsResult)) {
    const metricError = metricsResult.find(isEsqlQueryFailure);
    if (isEsqlQueryFailure(metricError)) {
      return getEsqlQueryFailedResult(
        metricError.reason,
        'operationType' in metricError ? metricError.operationType : undefined
      );
    }
    return getEsqlQueryFailedResult('function_not_supported');
  }

  const { termsBuckets, innerTermsBucket, leadingBucketEntries, hasTrailingBuckets, ...topology } =
    analyzeBucketTopology(bucketEsAggsEntries);

  // Fail fast on terms blockers before building bucket expressions; metric
  // failures above still take precedence.
  const termsFailureReason = getTermsFailureReason(termsBuckets, topology);
  if (termsFailureReason) {
    return getEsqlQueryFailedResult(termsFailureReason);
  }

  const bucketsResult: EsqlConversion[] = bucketEsAggsEntries.map(([colId, col], index) =>
    resolveBucketExpression({ colId, col, index }, context, state)
  );

  // Check for bucket conversion errors with type guard
  if (!areValidEsqlConversionItems(bucketsResult)) {
    const bucketError = bucketsResult.find(isEsqlQueryFailure);
    if (isEsqlQueryFailure(bucketError)) {
      return getEsqlQueryFailedResult(
        bucketError.reason,
        'operationType' in bucketError ? bucketError.operationType : undefined
      );
    }
    return getEsqlQueryFailedResult('function_not_supported');
  }

  // Error checks above narrowed these to successful conversions, so collect their
  // fragments, keeping one per ES|QL output column
  const metricFragments = dedupeFragmentsByOutputName(metricsResult);
  const bucketFragments = dedupeFragmentsByOutputName(bucketsResult);

  const bucketPipelineFailure = buildBucketPipeline(
    {
      queryParts,
      bucketFragments,
      bucketsResult,
      metricFragments,
      innerTermsBucket,
      source,
      sourceFilters,
      hasTrailingBuckets,
      leadingBucketEntries,
      bucketEsAggsEntries,
    },
    context,
    state
  );
  if (bucketPipelineFailure) {
    return bucketPipelineFailure;
  }

  // Add EVAL statements for static values after STATS/SORT
  if (staticValueEvals.length > 0) {
    queryParts.push(`EVAL ${staticValueEvals.join(', ')}`);
  }

  const queryString = queryParts.join(' | ');
  try {
    const query = esql(queryString);
    return {
      success: true,
      esql: query.print('basic'),
      partialRows,
      esAggsIdMap: state.esAggsIdMap,
    };
  } catch (e) {
    return getEsqlQueryFailedResult('unknown');
  }
}

interface BuildBucketPipelineInput {
  queryParts: string[];
  bucketFragments: string[];
  bucketsResult: EsqlConversionResult[];
  metricFragments: string[];
  innerTermsBucket: { col: TermsIndexPatternColumn; index: number } | undefined;
  source: string;
  sourceFilters: string[];
  hasTrailingBuckets: boolean;
  leadingBucketEntries: Array<readonly [string, GenericIndexPatternColumn]>;
  bucketEsAggsEntries: Array<readonly [string, GenericIndexPatternColumn]>;
}

const buildBucketPipeline = (
  {
    queryParts,
    bucketFragments,
    bucketsResult,
    metricFragments,
    innerTermsBucket,
    source,
    sourceFilters,
    hasTrailingBuckets,
    leadingBucketEntries,
    bucketEsAggsEntries,
  }: BuildBucketPipelineInput,
  context: ConversionContext,
  state: ConversionState
): EsqlQueryFailure | undefined => {
  const { layer, indexPattern } = context;
  const { resolvedBucketExprs, metricOutputNamesByColId, metricExpressionsByColId } = state;
  if (bucketFragments.length > 0) {
    // Alias bucket expressions that use named params so column names are stable.
    // `esql.col()` escapes alias names that are not valid bare identifiers
    // (e.g. `my-field` -> `` `my-field` ``), matching the raw column name in results.
    const uniqueBucketsByOutputName = new Map<string, string>();
    bucketsResult.forEach(({ outputName, esql: expression }) => {
      if (!uniqueBucketsByOutputName.has(outputName)) {
        uniqueBucketsByOutputName.set(outputName, expression);
      }
    });
    const toStatsGroup = (outputName: string, expression: string): string =>
      outputName !== expression ? `${esql.col(outputName)} = ${expression}` : expression;
    // With a key override, Other groups by its typed key in place of the field; the label EVAL
    // restores the field afterwards.
    const buildStatsGroups = (
      leadingGroups: string[],
      keyOverride?: { groupExpr: string; keyAlias: string }
    ): string =>
      [
        ...leadingGroups,
        ...Array.from(uniqueBucketsByOutputName, ([outputName, expression]) =>
          outputName === keyOverride?.groupExpr
            ? keyOverride.keyAlias
            : toStatsGroup(outputName, expression)
        ),
      ].join(', ');
    const buildStatsClause = (leadingGroups: string[] = []): string | undefined =>
      metricFragments.length > 0
        ? `STATS ${metricFragments.join(', ')} BY ${buildStatsGroups(leadingGroups)}`
        : undefined;
    // Unlike the plain clause, Other always needs the STATS so the key collapses into one group.
    const buildOtherBucketStatsClause = (
      leadingGroups: string[],
      keyOverride: { groupExpr: string; keyAlias: string }
    ): string =>
      `STATS ${
        metricFragments.length > 0 ? `${metricFragments.join(', ')} ` : ''
      }BY ${buildStatsGroups(leadingGroups, keyOverride)}`;

    if (innerTermsBucket) {
      // DSL terms break metric ties by the term key in ascending order.
      const keyTieBreak = (bucketExpr: string): EsqlSortKey => ({
        expr: quoteEsqlColumnRef(bucketExpr),
        direction: 'ASC',
      });

      // "Rank by" resolves either to the bucket's own field (alphabetical) or to the
      // STATS output name of the metric it ranks by, followed by the key tie-break.
      const resolveTermsSortKeys = (
        col: TermsIndexPatternColumn,
        bucketIndex: number
      ): EsqlSortKey[] | undefined => {
        const { orderBy, orderDirection } = col.params;
        const bucketExpr = resolvedBucketExprs.get(bucketIndex);
        if (bucketExpr === undefined) {
          return undefined;
        }
        const direction = orderDirection.toUpperCase();

        if (orderBy.type === 'alphabetical') {
          return [{ expr: quoteEsqlColumnRef(bucketExpr), direction }];
        }
        if (orderBy.type === 'column') {
          const metricExpr = metricOutputNamesByColId.get(orderBy.columnId);
          return metricExpr
            ? [{ expr: quoteEsqlColumnRef(metricExpr), direction }, keyTieBreak(bucketExpr)]
            : undefined;
        }
        return undefined;
      };

      const allocateHelperAlias = createHelperAliasAllocator(
        [
          ...Object.values(layer.columns).flatMap((col) =>
            'sourceField' in col ? [col.sourceField] : []
          ),
          ...metricOutputNamesByColId.values(),
          ...resolvedBucketExprs.values(),
        ],
        (name) => Boolean(indexPattern.getFieldByName(name))
      );

      // DSL's Other request requires the field to exist, so documents without it stay out of
      // every bucket instead of falling into "Other". The subquery also sorts by the field so ties
      // match DSL terms key order.
      const buildOtherBucketKeyParts = ({
        groupExpr,
        scoreFragment,
        subquerySortKey,
        size: topSize,
        keyAlias,
      }: {
        groupExpr: string;
        scoreFragment: string;
        subquerySortKey: EsqlSortKey;
        size: number;
        keyAlias: string;
      }): string[] => [
        `WHERE ${groupExpr} IS NOT NULL`,
        buildOuterTopNOtherRemap({
          source,
          sourceFilters,
          groupExpr,
          scoreFragment,
          sortClause: formatSortKeys([
            subquerySortKey,
            { expr: quoteEsqlColumnRef(groupExpr), direction: 'ASC' },
          ]),
          size: topSize,
          keyAlias,
        }),
      ];

      // Other ranks by its typed key, because the field column only exists again after the label
      // `EVAL`. Alphabetical ranking sorts the key; metric ranking breaks ties by it, like DSL
      // terms do by key.
      const getOtherBucketRankSortKeys = (
        keyAlias: string,
        direction: string,
        metricSortKey?: EsqlSortKey
      ): EsqlSortKey[] =>
        metricSortKey
          ? [metricSortKey, { expr: keyAlias, direction: 'ASC' }]
          : [{ expr: keyAlias, direction }];

      const { size, orderBy, orderDirection } = innerTermsBucket.col.params;
      const innerSortKeys = resolveTermsSortKeys(innerTermsBucket.col, innerTermsBucket.index);

      if (!innerSortKeys) {
        return getEsqlQueryFailedResult('terms_rank_metric_not_supported');
      }
      // The ranking key alone, without the tie-break, for paths that add their own.
      const [innerRankKey] = innerSortKeys;

      const fieldExpr = resolvedBucketExprs.get(innerTermsBucket.index);
      if (fieldExpr === undefined) {
        return getEsqlQueryFailedResult('function_not_supported');
      }

      // Top values above a date histogram: pick the global top N, then plot those series over
      // time. Reuses the outer-terms `IN (subquery)` filter; no `LIMIT n` / `LIMIT n BY` (the
      // date histogram multiplies rows after the series set is fixed).
      const isGlobalTopNTimeSeries = hasTrailingBuckets && leadingBucketEntries.length === 0;

      if (isGlobalTopNTimeSeries) {
        const trailingSortKeys: EsqlSortKey[] = [...resolvedBucketExprs.entries()]
          .filter(([index]) => index > innerTermsBucket.index)
          .sort(([a], [b]) => a - b)
          .map(([, expr]) => ({
            expr: quoteEsqlColumnRef(expr),
            direction: 'ASC',
          }));

        let scoreFragment: string;
        let seriesSortKey: EsqlSortKey;
        let rankAlias: string | undefined;

        if (orderBy.type === 'column') {
          const metricExpression = metricExpressionsByColId.get(orderBy.columnId);
          if (!metricExpression) {
            return getEsqlQueryFailedResult('terms_rank_metric_not_supported');
          }
          rankAlias = allocateHelperAlias(getOuterRankAlias(innerTermsBucket.col.sourceField));
          scoreFragment = `${rankAlias} = ${metricExpression}`;
          seriesSortKey = { expr: rankAlias, direction: orderDirection.toUpperCase() };
        } else {
          // Alphabetical: COUNT(*) is only a placeholder so the subquery can LIMIT; series
          // order follows the field.
          scoreFragment = OUTER_TOP_N_GROUPING_ONLY_METRIC;
          seriesSortKey = {
            expr: quoteEsqlColumnRef(fieldExpr),
            direction: orderDirection.toUpperCase(),
          };
        }

        if (innerTermsBucket.col.params.otherBucket === true) {
          const { sourceField } = innerTermsBucket.col;
          const keyAlias = allocateHelperAlias(getOtherBucketKeyAlias(sourceField));
          const flagAlias = allocateHelperAlias(getOtherBucketNamedFlagAlias(sourceField));

          queryParts.push(
            ...buildOtherBucketKeyParts({
              groupExpr: fieldExpr,
              scoreFragment,
              subquerySortKey: seriesSortKey,
              size,
              keyAlias,
            })
          );
          // Ranking by the key gives every Other row the same rank, so Other stays one series.
          if (rankAlias) {
            queryParts.push(`INLINE STATS ${scoreFragment} BY ${keyAlias}`);
          }
          queryParts.push(
            buildOtherBucketStatsClause(rankAlias ? [rankAlias] : [], {
              groupExpr: fieldExpr,
              keyAlias,
            }),
            ...buildOtherBucketOutputParts({
              groupExpr: fieldExpr,
              keyAlias,
              flagAlias,
              sortClause: formatSortKeys([
                ...getOtherBucketRankSortKeys(
                  keyAlias,
                  orderDirection.toUpperCase(),
                  rankAlias ? seriesSortKey : undefined
                ),
                ...trailingSortKeys,
              ]),
              dropAliases: rankAlias ? [rankAlias] : [],
            })
          );
        } else {
          // Alphabetical ranking already sorts by the field, so the tie-break dedupes away.
          const seriesSortKeys = [seriesSortKey, keyTieBreak(fieldExpr)];
          queryParts.push(
            buildOuterTopNFilter({
              source,
              sourceFilters,
              groupExpr: fieldExpr,
              scoreFragment,
              sortClause: formatSortKeys(seriesSortKeys),
              size,
            })
          );

          if (rankAlias) {
            queryParts.push(`INLINE STATS ${scoreFragment} BY ${fieldExpr}`);
          }

          const statsClause = buildStatsClause(rankAlias ? [rankAlias] : []);
          if (statsClause) {
            queryParts.push(statsClause);
          }

          queryParts.push(`SORT ${formatSortKeys([...seriesSortKeys, ...trailingSortKeys])}`);

          if (rankAlias) {
            queryParts.push(`DROP ${rankAlias}`);
          }
        }
      } else {
        // Only buckets above the inner Top values group its `LIMIT n BY`.
        const outerBuckets = [...resolvedBucketExprs.entries()]
          .filter(([index]) => index < innerTermsBucket.index)
          .sort(([a], [b]) => a - b);

        const outerSortKeys: EsqlSortKey[] = [];
        const outerTopNFilters: string[] = [];
        // The leaf STATS holds the ranking metric per (outer, inner) pair, but a metric-ranked
        // outer dimension is ordered by that metric per outer value, so INLINE STATS computes it
        // beforehand as a rank column.
        const outerRankStats: string[] = [];
        const outerRankAliases: string[] = [];

        for (const [index, bucketExpr] of outerBuckets) {
          const [, col] = bucketEsAggsEntries[index];

          if (!isColumnOfType<TermsIndexPatternColumn>('terms', col)) {
            outerSortKeys.push({ expr: quoteEsqlColumnRef(bucketExpr), direction: 'ASC' });
            continue;
          }

          const {
            orderBy: outerOrderBy,
            orderDirection: outerDirection,
            size: outerSize,
          } = col.params;
          let outerBucketSortKeys: EsqlSortKey[] | undefined;
          let scoreFragment: string | undefined;

          if (outerOrderBy.type === 'column') {
            const metricExpression = metricExpressionsByColId.get(outerOrderBy.columnId);
            if (metricExpression) {
              const rankAlias = getOuterRankAlias(col.sourceField);
              scoreFragment = `${rankAlias} = ${metricExpression}`;
              outerBucketSortKeys = [
                { expr: rankAlias, direction: outerDirection.toUpperCase() },
                keyTieBreak(bucketExpr),
              ];
              outerRankStats.push(`INLINE STATS ${scoreFragment} BY ${bucketExpr}`);
              outerRankAliases.push(rankAlias);
            }
          } else {
            outerBucketSortKeys = resolveTermsSortKeys(col, index);
            scoreFragment = OUTER_TOP_N_GROUPING_ONLY_METRIC;
          }

          if (!outerBucketSortKeys || !scoreFragment) {
            return getEsqlQueryFailedResult('terms_rank_metric_not_supported');
          }
          outerSortKeys.push(...outerBucketSortKeys);

          outerTopNFilters.push(
            buildOuterTopNFilter({
              source,
              sourceFilters,
              groupExpr: bucketExpr,
              scoreFragment,
              sortClause: formatSortKeys(outerBucketSortKeys),
              size: outerSize,
            })
          );
        }

        if (outerBuckets.length === 0 && innerTermsBucket.col.params.otherBucket === true) {
          // Single Top values + Other: remap non-top keys to a typed null key, then keep size + 1.
          const { sourceField } = innerTermsBucket.col;
          const orderDirectionUpper = orderDirection.toUpperCase();
          let scoreFragment: string;
          let subquerySortKey: EsqlSortKey;

          if (orderBy.type === 'column') {
            const metricExpression = metricExpressionsByColId.get(orderBy.columnId);
            if (!metricExpression) {
              return getEsqlQueryFailedResult('terms_rank_metric_not_supported');
            }
            const rankAlias = allocateHelperAlias(getOuterRankAlias(sourceField));
            scoreFragment = `${rankAlias} = ${metricExpression}`;
            subquerySortKey = { expr: rankAlias, direction: orderDirectionUpper };
          } else {
            scoreFragment = OUTER_TOP_N_GROUPING_ONLY_METRIC;
            subquerySortKey = {
              expr: quoteEsqlColumnRef(fieldExpr),
              direction: orderDirectionUpper,
            };
          }

          const keyAlias = allocateHelperAlias(getOtherBucketKeyAlias(sourceField));
          const flagAlias = allocateHelperAlias(getOtherBucketNamedFlagAlias(sourceField));
          queryParts.push(
            ...buildOtherBucketKeyParts({
              groupExpr: fieldExpr,
              scoreFragment,
              subquerySortKey,
              size,
              keyAlias,
            }),
            buildOtherBucketStatsClause([], { groupExpr: fieldExpr, keyAlias }),
            ...buildOtherBucketOutputParts({
              groupExpr: fieldExpr,
              keyAlias,
              flagAlias,
              // With one dimension, the leaf STATS metric is the rank itself.
              sortClause: formatSortKeys(
                getOtherBucketRankSortKeys(
                  keyAlias,
                  orderDirectionUpper,
                  orderBy.type === 'column' ? innerRankKey : undefined
                )
              ),
              limit: size + 1,
            })
          );
        } else {
          // Nested Top values: Other on the outer (first) dimension remaps via a typed key;
          // Other on an inner dimension is gated above, as is any bucket between the two Top
          // values, so when set this is the only outer bucket and `LIMIT n BY` groups by its
          // key alone.
          const outerOtherBucket = outerBuckets
            .map(([index, bucketExpr]) => {
              const [, col] = bucketEsAggsEntries[index];
              return { index, bucketExpr, col };
            })
            .find(
              ({ col }) =>
                isColumnOfType<TermsIndexPatternColumn>('terms', col) &&
                col.params.otherBucket === true
            );

          if (
            outerOtherBucket &&
            isColumnOfType<TermsIndexPatternColumn>('terms', outerOtherBucket.col)
          ) {
            const outerCol = outerOtherBucket.col;
            const outerExpr = outerOtherBucket.bucketExpr;
            const {
              orderBy: outerOrderBy,
              orderDirection: outerDirection,
              size: outerSize,
            } = outerCol.params;
            const orderDirectionUpper = outerDirection.toUpperCase();
            let scoreFragment: string;
            let subquerySortKey: EsqlSortKey;
            let rankAlias: string | undefined;
            let metricSortKey: EsqlSortKey | undefined;

            if (outerOrderBy.type === 'column') {
              const metricExpression = metricExpressionsByColId.get(outerOrderBy.columnId);
              if (!metricExpression) {
                return getEsqlQueryFailedResult('terms_rank_metric_not_supported');
              }
              rankAlias = allocateHelperAlias(getOuterRankAlias(outerCol.sourceField));
              scoreFragment = `${rankAlias} = ${metricExpression}`;
              subquerySortKey = { expr: rankAlias, direction: orderDirectionUpper };
              metricSortKey = subquerySortKey;
            } else {
              scoreFragment = OUTER_TOP_N_GROUPING_ONLY_METRIC;
              subquerySortKey = {
                expr: quoteEsqlColumnRef(outerExpr),
                direction: orderDirectionUpper,
              };
            }

            const keyAlias = allocateHelperAlias(getOtherBucketKeyAlias(outerCol.sourceField));
            const flagAlias = allocateHelperAlias(
              getOtherBucketNamedFlagAlias(outerCol.sourceField)
            );

            queryParts.push(
              ...buildOtherBucketKeyParts({
                groupExpr: outerExpr,
                scoreFragment,
                subquerySortKey,
                size: outerSize,
                keyAlias,
              })
            );
            if (rankAlias) {
              queryParts.push(`INLINE STATS ${scoreFragment} BY ${keyAlias}`);
            }
            // DSL inner terms skip documents without the field; filtering after the outer rank
            // keeps those documents in the outer ranking, as DSL does.
            queryParts.push(
              `WHERE ${fieldExpr} IS NOT NULL`,
              buildOtherBucketStatsClause(rankAlias ? [rankAlias] : [], {
                groupExpr: outerExpr,
                keyAlias,
              })
            );
            // Inner ranking picks which rows survive LIMIT BY per outer key (incl. Other).
            queryParts.push(`SORT ${formatSortKeys(innerSortKeys)}`);
            queryParts.push(`LIMIT ${size} BY ${keyAlias}`);
            queryParts.push(
              ...buildOtherBucketOutputParts({
                groupExpr: outerExpr,
                keyAlias,
                flagAlias,
                sortClause: formatSortKeys([
                  ...getOtherBucketRankSortKeys(keyAlias, orderDirectionUpper, metricSortKey),
                  ...innerSortKeys,
                ]),
                dropAliases: rankAlias ? [rankAlias] : [],
              })
            );
          } else {
            // Filters run before STATS so the aggregation only sees the kept outer values.
            // Outer values are already non-null through `IN`; the inner field is filtered after
            // the outer rank so documents without it still count towards that rank, as in DSL,
            // and a null group cannot take a top-N slot that DSL terms never rank.
            queryParts.push(
              ...outerTopNFilters,
              ...outerRankStats,
              `WHERE ${fieldExpr} IS NOT NULL`
            );
            // Rank columns are constant per outer value, so grouping by them keeps the same groups
            // and only carries them through STATS.
            const statsClause = buildStatsClause(outerRankAliases);
            if (statsClause) {
              queryParts.push(statsClause);
            }

            // This SORT decides which rows survive LIMIT BY, so it carries the inner ranking only.
            queryParts.push(`SORT ${formatSortKeys(innerSortKeys)}`);

            if (outerBuckets.length === 0) {
              queryParts.push(`LIMIT ${size}`);
            } else {
              // LIMIT BY groups by result column name, so expression names such as BUCKET(...) are quoted.
              queryParts.push(
                `LIMIT ${size} BY ${outerBuckets
                  .map(([, expr]) => quoteEsqlColumnRef(expr))
                  .join(', ')}`
              );
              // The ranking above is consumed by LIMIT BY, so outer dimensions are ordered
              // afterwards; the inner key trails it to keep each group internally ranked.
              queryParts.push(`SORT ${formatSortKeys([...outerSortKeys, ...innerSortKeys])}`);

              // No Lens column reads the rank columns, so the result keeps the chart's columns only.
              if (outerRankAliases.length > 0) {
                queryParts.push(`DROP ${outerRankAliases.join(', ')}`);
              }
            }
          }
        }
      }
    } else {
      const statsClause = buildStatsClause();
      if (statsClause) {
        queryParts.push(statsClause);
      }

      // Build sort fields, excluding date fields (date_histogram columns).
      // Buckets that resolved to the same expression are a single ES|QL column, so sort once.
      const sortExprs: string[] = [];
      bucketEsAggsEntries.forEach(([, col], index) => {
        if (col.dataType === 'date') {
          return;
        }
        const bucketExpr = resolvedBucketExprs.get(index);
        if (bucketExpr === undefined || sortExprs.includes(bucketExpr)) {
          return;
        }
        sortExprs.push(bucketExpr);
      });
      const sortFields = sortExprs.map((bucketExpr) => `${quoteEsqlColumnRef(bucketExpr)} ASC`);

      // Only add SORT clause if there are non-date fields to sort by
      if (sortFields.length > 0) {
        queryParts.push(`SORT ${sortFields.join(', ')}`);
      }
    }
  } else {
    if (metricFragments.length > 0) {
      const statsBody = metricFragments.join(', ');
      queryParts.push(`STATS ${statsBody}`);
    }
  }

  return undefined;
};
