/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { conditionToESQL } from '@kbn/streamlang';
import type { MetricDefinition } from '@kbn/significant-events-schema';

export const PREVIEW_ROW_LIMIT = 1000;
export const ENTITY_COLUMN = 'entity';
export const MINUTE_COLUMN = 'minute';
export const VALUE_COLUMN = 'value';

export interface PreviewRange {
  /** ISO time, inclusive. */
  from: string;
  /** ISO time, exclusive. */
  to: string;
}

/** Quotes each dotted part that is not a plain identifier. */
export const quoteField = (field: string): string =>
  field
    .split('.')
    .map((part) =>
      /^[A-Za-z_@][A-Za-z0-9_@]*$/.test(part) ? part : `\`${part.replace(/`/g, '``')}\``
    )
    .join('.');

const isoLiteral = (value: string): string => {
  if (Number.isNaN(Date.parse(value))) throw new Error(`Invalid time ${value}`);
  return `TO_DATETIME("${new Date(value).toISOString()}")`;
};

const combineFn = (combine: MetricDefinition['combine_series']): string => {
  switch (combine) {
    case 'sum':
      return 'SUM';
    case 'avg':
      return 'AVG';
    case 'min':
      return 'MIN';
    default:
      return 'MAX';
  }
};

/** Returns the STATS aggregation for the definition's value column, before scaling. */
const valueAggregation = (definition: MetricDefinition): { stats: string[]; value: string } => {
  const field = quoteField(definition.field);
  const { read } = definition;
  const outer = combineFn(definition.combine_series);
  const histogram = read.histogram_conversion ? `TO_EXPONENTIAL_HISTOGRAM(${field})` : field;
  switch (read.recipe) {
    case 'percentile':
      return { stats: [`v = PERCENTILE(${histogram}, ${read.percentile ?? 95})`], value: 'v' };
    case 'histogram_count_rate':
      return {
        stats: [`hs = SUM(${histogram})`, `ha = AVG(${histogram})`],
        value: '(hs / ha) / 60',
      };
    case 'histogram_sum_rate':
      return { stats: [`hs = SUM(${histogram})`], value: 'hs / 60' };
    case 'rate':
      return { stats: [`v = ${outer}(RATE(${field}))`], value: 'v' };
    case 'increase':
      return { stats: [`v = ${outer}(RATE(${field})) * 60`], value: 'v' };
    case 'delta_sum':
      return { stats: [`v = SUM(${field})`], value: 'v' };
    case 'state_match': {
      const values = (read.state_values ?? [])
        .map((item) => `"${item.replace(/"/g, '\\"')}"`)
        .join(', ');
      return { stats: [`v = MAX(CASE(${field} IN (${values}), 1, 0))`], value: 'v' };
    }
    case 'inverse_success_ratio':
      return { stats: [`ok = SUM(${field})`, `n = COUNT(${field})`], value: '1 - ok / n' };
    case 'gauge':
    default: {
      if (definition.ratio_denominator_field) {
        const denominator = quoteField(definition.ratio_denominator_field);
        return { stats: [`num = AVG(${field})`, `den = AVG(${denominator})`], value: 'num / den' };
      }
      const inner = `${(read.gauge_agg ?? 'avg').toUpperCase()}_OVER_TIME(${field})`;
      return read.query_mode === 'TS'
        ? { stats: [`v = ${outer}(${inner})`], value: 'v' }
        : { stats: [`v = ${outer}(${field})`], value: 'v' };
    }
  }
};

/**
 * Renders a definition as a per-minute ES|QL query with absolute bounds: one row per entity,
 * series key and minute. Used for previews, checks, evidence and the test harness. It is never
 * stored and never the rule.
 */
export const renderPreview = (
  definition: MetricDefinition,
  index: string,
  range: PreviewRange,
  { limit = PREVIEW_ROW_LIMIT }: { limit?: number } = {}
): string => {
  const { read, entity } = definition;
  const timeSeries = read.query_mode === 'TS';
  const where = [
    `@timestamp >= ${isoLiteral(range.from)}`,
    `@timestamp < ${isoLiteral(range.to)}`,
    `${quoteField(definition.field)} IS NOT NULL`,
  ];
  if (definition.filters) where.push(`(${conditionToESQL(definition.filters)})`);
  const { stats, value } = valueAggregation(definition);
  const minute = timeSeries
    ? `${MINUTE_COLUMN} = TBUCKET(1 minute)`
    : `${MINUTE_COLUMN} = BUCKET(@timestamp, 1 minute)`;
  const by = [minute];
  if (entity.name_field) by.push(`${ENTITY_COLUMN} = ${quoteField(entity.name_field)}`);
  for (const key of definition.series_key) by.push(quoteField(key));
  const scaled = definition.scale === 1 ? value : `(${value}) * ${definition.scale}`;
  const keep = [
    MINUTE_COLUMN,
    ...(entity.name_field ? [ENTITY_COLUMN] : []),
    ...definition.series_key.map(quoteField),
    VALUE_COLUMN,
  ];
  return [
    `${timeSeries ? 'TS' : 'FROM'} ${index}`,
    `| WHERE ${where.join(' AND ')}`,
    `| STATS ${stats.join(', ')} BY ${by.join(', ')}`,
    `| EVAL ${VALUE_COLUMN} = ${scaled}`,
    `| KEEP ${keep.join(', ')}`,
    `| SORT ${MINUTE_COLUMN}`,
    `| LIMIT ${limit}`,
  ].join('\n');
};
