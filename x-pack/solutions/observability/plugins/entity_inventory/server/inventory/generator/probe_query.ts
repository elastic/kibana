/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityDefinitionWithoutId } from '@kbn/entity-store/common';
import { INDEX_MODE } from './constants';
import { getDynamicBlock } from './dynamic';
import { assertSafeIndexPattern, quoteIdentifier } from './esql_syntax';
import { resolveIdentityPlan } from './identity';
import { assertParses } from './parse_guard';
import type { GeneratedQuery } from './types';

const TIMESTAMP_FIELD = '@timestamp';

// Columns the probe keeps on its own, so a definition field of the same name is not kept twice.
const PROBE_COLUMNS: ReadonlySet<string> = new Set(['_fork', '_index_mode', TIMESTAMP_FIELD]);

/**
 * The definition fields the probe of each distinct pattern keeps, patterns in source order of first
 * appearance: the identity grouping fields, then the `field` of every attribute and metric of every
 * source that names the pattern, each once and never `@timestamp`, `_fork` or `_index_mode`.
 */
export const probeFieldsByPattern = (
  definition: EntityDefinitionWithoutId
): Map<string, string[]> => {
  const { sources } = getDynamicBlock(definition);
  const { groupingFields } = resolveIdentityPlan(definition);
  const fieldsByPattern = new Map<string, Set<string>>();
  sources.forEach(({ indexPattern, attributes = [], metrics = [] }) => {
    const fields = fieldsByPattern.get(indexPattern) ?? new Set(groupingFields);
    [...attributes, ...metrics].forEach(({ field }) => fields.add(field));
    fieldsByPattern.set(indexPattern, fields);
  });
  return new Map(
    [...fieldsByPattern].map(([indexPattern, fields]): [string, string[]] => [
      indexPattern,
      [...fields].filter((field) => !PROBE_COLUMNS.has(field)),
    ])
  );
};

/** The fields a probe keeps after `_fork` and `_index_mode`, in `KEEP` order. */
export const probeKeptFields = (fields: readonly string[]): string[] => [
  TIMESTAMP_FIELD,
  ...fields,
];

/**
 * Builds the probe that decides which list queries a pattern gets. The executor runs it as the
 * user, once per distinct pattern, and reads at most one row per half of the `FORK`: a row whose
 * `_index_mode` is `time_series` gives the `TS` plan, a row of any other mode gives the `FROM` plan
 * when `@timestamp` is not typed `null`, and no row gives no plan (see source_probe.ts).
 *
 * The column types describe the whole pattern, not the half a row came from, so the kept
 * definition fields say which of them no readable index maps (typed `null`).
 * `SET unmapped_fields="nullify"` is required: without it an unmapped field is "Unknown column"
 * instead of a `null` column. `METADATA` takes `_index_mode` bare: Elasticsearch rejects a quoted
 * one there.
 */
export const buildProbeQuery = (
  indexPattern: string,
  fields: readonly string[]
): GeneratedQuery => {
  assertSafeIndexPattern(indexPattern);
  const kept = ['_fork', '_index_mode', ...probeKeptFields(fields).map(quoteIdentifier)];
  const esql = [
    'SET unmapped_fields="nullify";',
    `FROM ${indexPattern} METADATA _index_mode`,
    `| FORK (WHERE ${INDEX_MODE} == "time_series" | LIMIT 1)`,
    `       (WHERE ${INDEX_MODE} != "time_series" | LIMIT 1)`,
    `| KEEP ${kept.join(', ')}`,
  ].join('\n');

  assertParses(esql);
  return { esql, params: [] };
};
