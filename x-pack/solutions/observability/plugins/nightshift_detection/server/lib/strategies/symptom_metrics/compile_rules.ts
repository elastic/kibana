/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_ESQL_QUERY_LENGTH } from '@kbn/alerting-v2-schemas';
import { withAllProjectsRouting } from '@kbn/cps-server-utils';
import type { MetricDefinition } from '@kbn/significant-events-schema';
import { conditionToESQL } from '@kbn/streamlang';
import type { AlertingRuleResource } from '../types';
import { SYMPTOM_METRICS_SETTINGS } from './constants';

export const MINUTE_COLUMN = 'minute';
export const ENTITY_COLUMN = 'entity';

export interface StoredDefinition {
  id: string;
  definition: MetricDefinition;
}

/** One compiled rule: its data, and which output column carries which definition. */
export interface CompiledRule {
  data: AlertingRuleResource['data'];
  /** Output column name to definition id. */
  columns: Record<string, string>;
  entityField: string | null;
  seriesKey: string[];
  queryMode: MetricDefinition['read']['query_mode'];
}

export interface CompileResult {
  rules: CompiledRule[];
  /** Definitions left out, with why. */
  skipped: Array<{ id: string; reason: string }>;
}

const quote = (field: string): string =>
  field
    .split('.')
    .map((part) =>
      /^[A-Za-z_@][A-Za-z0-9_@]*$/.test(part) ? part : `\`${part.replace(/`/g, '``')}\``
    )
    .join('.');

const SOURCE_COMMAND = /^\s*(FROM|TS)\s+([^|]+?)\s*(\|.*)?$/is;

/** Splits a source query into its index targets and its own pipeline (filters the admin set). */
export const splitSourceQuery = (
  esql: string
): { targets: string; pipeline: string } | undefined => {
  const match = SOURCE_COMMAND.exec(esql.trim());
  if (!match) return undefined;
  const [, , targets, pipeline] = match;
  // Only filters may follow the source command; anything else changes what the rule reads.
  const rest = (pipeline ?? '').trim();
  if (rest && !/^(\|\s*WHERE\s[^|]+\s*)+$/is.test(rest)) return undefined;
  return { targets: targets.replace(/\s+METADATA\s+.*$/is, '').trim(), pipeline: rest };
};

const outerFn = (combine: MetricDefinition['combine_series']): string =>
  ({ sum: 'SUM', avg: 'AVG', min: 'MIN', max: 'MAX', merge_distribution: 'MAX', none: 'MAX' })[
    combine
  ];

/** STATS parts and the EVAL that turns them into the definition's value column, before scale. */
const aggregate = (
  definition: MetricDefinition,
  column: string
): { stats: string[]; value: string } => {
  const field = quote(definition.field);
  const { read } = definition;
  const where = definition.filters ? ` WHERE ${conditionToESQL(definition.filters)}` : '';
  const histogram = read.histogram_conversion ? `TO_EXPONENTIAL_HISTOGRAM(${field})` : field;
  const outer = outerFn(definition.combine_series);
  switch (read.recipe) {
    case 'percentile':
      return {
        stats: [`${column} = PERCENTILE(${histogram}, ${read.percentile ?? 95})${where}`],
        value: column,
      };
    case 'histogram_count_rate':
      return {
        stats: [
          `${column}_s = SUM(${histogram})${where}`,
          `${column}_a = AVG(${histogram})${where}`,
        ],
        value: `${column}_s / ${column}_a / 60`,
      };
    case 'histogram_sum_rate':
      return { stats: [`${column}_s = SUM(${histogram})${where}`], value: `${column}_s / 60` };
    case 'rate':
      return { stats: [`${column} = ${outer}(RATE(${field}))${where}`], value: column };
    case 'increase':
      return { stats: [`${column} = ${outer}(RATE(${field}))${where}`], value: `${column} * 60` };
    case 'delta_sum':
      return { stats: [`${column} = SUM(${field})${where}`], value: column };
    case 'state_match': {
      const values = (read.state_values ?? [])
        .map((item) => `"${item.replace(/"/g, '\\"')}"`)
        .join(', ');
      return {
        stats: [`${column} = MAX(CASE(${field} IN (${values}), 1, 0))${where}`],
        value: column,
      };
    }
    case 'inverse_success_ratio':
      return {
        stats: [`${column}_ok = SUM(${field})${where}`, `${column}_n = COUNT(${field})${where}`],
        value: `1 - ${column}_ok / ${column}_n`,
      };
    case 'gauge':
    default: {
      if (definition.ratio_denominator_field) {
        const denominator = quote(definition.ratio_denominator_field);
        return {
          stats: [
            `${column}_num = AVG(${field})${where}`,
            `${column}_den = AVG(${denominator})${where}`,
          ],
          value: `${column}_num / ${column}_den`,
        };
      }
      const inner =
        read.query_mode === 'TS'
          ? `${(read.gauge_agg ?? 'avg').toUpperCase()}_OVER_TIME(${field})`
          : field;
      return { stats: [`${column} = ${outer}(${inner})${where}`], value: column };
    }
  }
};

/**
 * The streams a rule reads: those its definitions came from, when every one names them, else the
 * source's targets. Narrower reads, and no clash with a field mapped differently in other streams.
 */
const targetsFor = (members: StoredDefinition[], sourceTargets: string): string => {
  const streams = members.map(({ definition }) => definition.data_stream);
  if (streams.some((stream) => !stream)) return sourceTargets;
  return [...new Set(streams.flatMap((stream) => (stream as string).split(',')))].sort().join(',');
};

const groupKey = ({ definition }: StoredDefinition): string =>
  JSON.stringify([
    definition.read.query_mode,
    definition.entity.name_field,
    [...definition.series_key].sort(),
  ]);

const renderQuery = (
  targets: string,
  pipeline: string,
  members: StoredDefinition[],
  cpsEnabled: boolean
): { query: string; columns: Record<string, string> } => {
  const [{ definition: first }] = members;
  const columns: Record<string, string> = {};
  const stats: string[] = [];
  const evals: string[] = [];
  members.forEach(({ id, definition }, index) => {
    const column = `c${index}`;
    columns[column] = id;
    const part = aggregate(definition, column);
    stats.push(...part.stats);
    const scaled = definition.scale === 1 ? part.value : `(${part.value}) * ${definition.scale}`;
    if (scaled !== column) evals.push(`${column} = ${scaled}`);
  });
  const by = [
    `${MINUTE_COLUMN} = ${first.read.query_mode === 'TS' ? 'TBUCKET(1 minute)' : 'BUCKET(@timestamp, 1 minute)'}`,
    ...(first.entity.name_field ? [`${ENTITY_COLUMN} = ${quote(first.entity.name_field)}`] : []),
    ...[...first.series_key].sort().map(quote),
  ];
  const present = [...new Set(members.map(({ definition }) => quote(definition.field)))]
    .map((field) => `${field} IS NOT NULL`)
    .join(' OR ');
  const keep = [
    MINUTE_COLUMN,
    ...(first.entity.name_field ? [ENTITY_COLUMN] : []),
    ...[...first.series_key].sort().map(quote),
    ...Object.keys(columns),
  ];
  // No time literal: the rule's lookback sets the range, so the query and its rule id stay fixed.
  const lines = [
    `${first.read.query_mode} ${targets}`,
    ...(pipeline ? [pipeline] : []),
    `| WHERE ${present}`,
    `| STATS ${stats.join(', ')} BY ${by.join(', ')}`,
    ...(evals.length > 0 ? [`| EVAL ${evals.join(', ')}`] : []),
    `| KEEP ${keep.join(', ')}`,
    `| LIMIT ${SYMPTOM_METRICS_SETTINGS.max_rows_per_run}`,
  ];
  const query = lines.join('\n');
  return { query: cpsEnabled ? withAllProjectsRouting(query) : query, columns };
};

const ruleData = (
  sourceTitle: string,
  query: string,
  members: StoredDefinition[]
): AlertingRuleResource['data'] => {
  const [{ definition }] = members;
  const { rule_every_minutes: every, rule_window_minutes: window } = SYMPTOM_METRICS_SETTINGS;
  const by = definition.entity.name_field ?? 'source';
  return {
    kind: 'signal',
    metadata: {
      name: `${sourceTitle}: metric symptoms per ${by}`,
      description: `Reads ${members.length} stored metric definitions per ${by} and minute over the last ${window} minutes, every ${every} minute. Nightshift detection judges these rows; the rule raises nothing by itself. Managed by Nightshift detection: change the metric definitions, not this rule.`,
    },
    time_field: '@timestamp',
    // The window, the minute still open when the rule runs, and one more for clock skew.
    schedule: { every: `${every}m`, lookback: `${window + 2}m` },
    query: { base: query },
  };
};

/**
 * Compiles a source's stored metric definitions into the fewest rules: one per query mode, entity
 * field and series key, split further only when a query would pass the column or length limit.
 */
export const compileRules = ({
  source,
  definitions,
  cpsEnabled,
}: {
  source: { title: string; esql: string };
  definitions: StoredDefinition[];
  cpsEnabled: boolean;
}): CompileResult => {
  const split = splitSourceQuery(source.esql);
  if (!split) {
    return {
      rules: [],
      skipped: definitions.map(({ id }) => ({
        id,
        reason: 'the source query is not FROM or TS with filters only',
      })),
    };
  }
  const groups = new Map<string, StoredDefinition[]>();
  for (const item of [...definitions].sort((a, b) => a.id.localeCompare(b.id))) {
    groups.set(groupKey(item), [...(groups.get(groupKey(item)) ?? []), item]);
  }
  const rules: CompiledRule[] = [];
  const skipped: CompileResult['skipped'] = [];
  for (const members of groups.values()) {
    let chunk: StoredDefinition[] = [];
    const flush = () => {
      if (chunk.length === 0) return;
      const { query, columns } = renderQuery(
        targetsFor(chunk, split.targets),
        split.pipeline,
        chunk,
        cpsEnabled
      );
      const [{ definition }] = chunk;
      rules.push({
        data: ruleData(source.title, query, chunk),
        columns,
        entityField: definition.entity.name_field,
        seriesKey: [...definition.series_key].sort(),
        queryMode: definition.read.query_mode,
      });
      chunk = [];
    };
    for (const member of members) {
      const candidate = [...chunk, member];
      // The cross-project form is the longest; a query that fits it fits either way.
      const length = renderQuery(
        targetsFor(candidate, split.targets),
        split.pipeline,
        candidate,
        true
      ).query.length;
      if (length > MAX_ESQL_QUERY_LENGTH && chunk.length === 0) {
        skipped.push({
          id: member.id,
          reason: 'one definition alone passes the query length limit',
        });
        continue;
      }
      if (
        length > MAX_ESQL_QUERY_LENGTH ||
        candidate.length > SYMPTOM_METRICS_SETTINGS.max_columns_per_rule
      ) {
        flush();
        chunk = [member];
      } else {
        chunk = candidate;
      }
    }
    flush();
  }
  return { rules, skipped };
};

const isoLiteral = (epochMs: number): string => `TO_DATETIME("${new Date(epochMs).toISOString()}")`;
const stringLiteral = (value: string): string =>
  `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * The query that reproduces one series' per-minute values over `[from, to)`, with absolute bounds and
 * no `NOW()`, built from the definition's fields alone, never from a stored query string.
 */
export const buildEvidenceQuery = ({
  definition,
  sourceEsql,
  from,
  to,
  entity,
  seriesKey,
  cpsEnabled,
}: {
  definition: MetricDefinition;
  sourceEsql: string;
  from: number;
  to: number;
  entity: string | null;
  seriesKey: Record<string, string | null>;
  cpsEnabled: boolean;
}): string | undefined => {
  const split = splitSourceQuery(sourceEsql);
  if (!split) return undefined;
  const targets = definition.data_stream ?? split.targets;
  const { stats, value } = aggregate(definition, 'v');
  const scaled = definition.scale === 1 ? value : `(${value}) * ${definition.scale}`;
  const where = [
    `@timestamp >= ${isoLiteral(from)}`,
    `@timestamp < ${isoLiteral(to)}`,
    `${quote(definition.field)} IS NOT NULL`,
  ];
  if (definition.entity.name_field && entity !== null)
    where.push(`${quote(definition.entity.name_field)} == ${stringLiteral(entity)}`);
  for (const [field, keyValue] of Object.entries(seriesKey)) {
    if (keyValue !== null) where.push(`${quote(field)} == ${stringLiteral(keyValue)}`);
  }
  const query = [
    `${definition.read.query_mode} ${targets}`,
    ...(split.pipeline ? [split.pipeline] : []),
    `| WHERE ${where.join(' AND ')}`,
    `| STATS ${stats.join(', ')} BY ${MINUTE_COLUMN} = ${definition.read.query_mode === 'TS' ? 'TBUCKET(1 minute)' : 'BUCKET(@timestamp, 1 minute)'}`,
    `| EVAL value = ${scaled}`,
    `| KEEP ${MINUTE_COLUMN}, value`,
    `| SORT ${MINUTE_COLUMN}`,
    '| LIMIT 1000',
  ].join('\n');
  return cpsEnabled ? withAllProjectsRouting(query) : query;
};
