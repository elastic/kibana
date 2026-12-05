/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Feature } from '@kbn/significant-events-schema';
import type { KnowledgeIndicatorReader } from '../../../knowledge_indicators/contract/knowledge_indicator_reader';
import { getFieldInventory } from './field_inventory';
import type { CatalogueContext } from './metric_catalogue';
import { runBudgetedQuery } from './run_query';
import { buildCheckQueries, buildSafeQuery } from './safe_query';

const KI_TYPES = ['entity', 'dependency', 'infrastructure'];
const MAX_CANDIDATES_PER_FIELD = 8;
const MAX_VALUES_PER_QUERY = 200;
const FIELD_NAME = /^[\w.@-]{1,300}$/;

export interface KiFieldValue {
  ki_id: string;
  ki_field: string;
  value: string;
}

/** The `field == value` conditions in a KI filter, through any and/or nesting. */
export const extractEqualities = (filter: unknown): Array<{ field: string; value: string }> => {
  if (typeof filter !== 'object' || filter === null) {
    return [];
  }
  const condition = filter as Record<string, unknown>;
  if (typeof condition.field === 'string' && typeof condition.eq === 'string') {
    return [{ field: condition.field, value: condition.eq }];
  }
  return ['and', 'or'].flatMap((key) =>
    Array.isArray(condition[key]) ? (condition[key] as unknown[]).flatMap(extractEqualities) : []
  );
};

export const toKiFieldValues = (features: readonly Feature[]): KiFieldValue[] =>
  features.flatMap(({ uuid, filter }) =>
    extractEqualities(filter).map(({ field, value }) => ({ ki_id: uuid, ki_field: field, value }))
  );

const lastSegment = (name: string) => name.slice(name.lastIndexOf('.') + 1);

const escape = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

export interface LogEntityMatch {
  metric_field: string;
  ki_field: string;
  shared_count: number;
  ki_values: number;
  shared_values_sample: string[];
  kis: Array<{ ki_id: string; value: string }>;
}

/**
 * Finds which log KI filter values occur in the metrics source's dimension and keyword fields over
 * the last hour. Candidates per KI field: the same field name, then fields with the same last
 * segment (`service.name` and `k8s.deployment.name` both end in `name`).
 */
export const matchLogEntities = async (
  context: CatalogueContext,
  { reader, logSourceIds }: { reader: KnowledgeIndicatorReader; logSourceIds: readonly string[] }
): Promise<{
  matches: LogEntityMatch[];
  ki_fields_without_match: string[];
  kis_read: number;
  note: string;
}> => {
  const features = await reader.listFeatures({ sourceIds: [...logSourceIds], types: KI_TYPES });
  const kiValues = toKiFieldValues(features);
  const { fields } = await getFieldInventory(context);
  const identityFields = fields.filter(
    ({ name, dimension, mapping_types: types }) =>
      FIELD_NAME.test(name) && (dimension || types.includes('keyword'))
  );
  const byKiField = new Map<string, KiFieldValue[]>();
  for (const entry of kiValues) {
    byKiField.set(entry.ki_field, [...(byKiField.get(entry.ki_field) ?? []), entry]);
  }

  const matches: LogEntityMatch[] = [];
  const withoutMatch: string[] = [];
  for (const [kiField, entries] of byKiField) {
    const values = [...new Set(entries.map(({ value }) => value))].slice(0, MAX_VALUES_PER_QUERY);
    const candidates = [
      ...identityFields.filter(({ name }) => name === kiField),
      ...identityFields.filter(
        ({ name }) => name !== kiField && lastSegment(name) === lastSegment(kiField)
      ),
    ].slice(0, MAX_CANDIDATES_PER_FIELD);
    let matched = false;
    for (const { name } of candidates) {
      try {
        const { rows } = await runBudgetedQuery({
          esClient: context.esClient,
          query: buildSafeQuery(
            context.source.esql,
            `WHERE @timestamp > NOW() - 1 hour AND \`${name}\` IN (${values.map(escape).join(', ')})
| STATS n = COUNT(*) BY \`${name}\`
| LIMIT 200`
          ),
          budget: context.budget,
          signal: context.signal,
        });
        const shared = rows.flatMap((row) => {
          const value = row[name];
          return typeof value === 'string' ? [value] : [];
        });
        if (shared.length === 0) {
          continue;
        }
        matched = true;
        const sharedSet = new Set(shared);
        matches.push({
          metric_field: name,
          ki_field: kiField,
          shared_count: sharedSet.size,
          ki_values: values.length,
          shared_values_sample: shared.slice(0, 5),
          kis: entries
            .filter(({ value }) => sharedSet.has(value))
            .slice(0, 10)
            .map(({ ki_id: kiId, value }) => ({ ki_id: kiId, value })),
        });
      } catch {
        // A candidate the source cannot filter on is skipped.
      }
    }
    if (!matched) {
      withoutMatch.push(kiField);
    }
  }
  return {
    matches: matches.sort((left, right) => right.shared_count - left.shared_count),
    ki_fields_without_match: withoutMatch,
    kis_read: features.length,
    note: 'A link can use any entity column of a proposal whose values come from metric_field, including one a known definition derives. Submission verifies it on the check query output.',
  };
};

/**
 * The given values that appear in an entity column of a proposal's check query over its window.
 * Checking the query's output, not raw fields, lets a column the query derives carry a link.
 */
export const sharedValuesInColumn = async (
  context: CatalogueContext,
  {
    entityColumn,
    values,
    pipeline,
    windowMinutes,
    timeSeries = false,
  }: {
    entityColumn: string;
    values: string[];
    pipeline: string;
    windowMinutes: number;
    timeSeries?: boolean;
  }
): Promise<string[]> => {
  if (!FIELD_NAME.test(entityColumn) || values.length === 0) {
    return [];
  }
  const { runnable } = buildCheckQueries(
    context.source.esql,
    `${pipeline}
| WHERE \`${entityColumn}\` IN (${values.slice(0, MAX_VALUES_PER_QUERY).map(escape).join(', ')})
| STATS n = COUNT(*) BY \`${entityColumn}\`
| LIMIT 200`,
    windowMinutes,
    { timeSeries }
  );
  const { rows } = await runBudgetedQuery({
    esClient: context.esClient,
    query: runnable,
    budget: context.budget,
    signal: context.signal,
  });
  return rows.flatMap((row) => {
    const value = row[entityColumn];
    return typeof value === 'string' ? [value] : [];
  });
};

const MAX_LINKS_PER_PROPOSAL = 20;

/**
 * Links found in code: for each entity column of a proposal, the run's log KIs whose filter value
 * appears in that column of the check query output. One query per entity column.
 */
export const findLinks = async (
  context: CatalogueContext,
  {
    kiValues,
    entityColumns,
    pipeline,
    windowMinutes,
    timeSeries = false,
  }: {
    kiValues: KiFieldValue[];
    entityColumns: string[];
    pipeline: string;
    windowMinutes: number;
    timeSeries?: boolean;
  }
) => {
  const values = [...new Set(kiValues.map(({ value }) => value))];
  const links: Array<{
    metric_field: string;
    ki_id: string;
    ki_field: string;
    shared_values_sample: string[];
    shared_count: number;
    verified_shared_count: number;
    found_by: 'code';
  }> = [];
  for (const entityColumn of entityColumns) {
    let shared: Set<string>;
    try {
      shared = new Set(
        await sharedValuesInColumn(context, {
          entityColumn,
          values,
          pipeline,
          windowMinutes,
          timeSeries,
        })
      );
    } catch {
      // A column the check cannot filter on, or a spent budget, yields no link; it never fails the proposal.
      continue;
    }
    for (const { ki_id: kiId, ki_field: kiField, value } of kiValues) {
      if (shared.has(value) && links.length < MAX_LINKS_PER_PROPOSAL) {
        links.push({
          metric_field: entityColumn,
          ki_id: kiId,
          ki_field: kiField,
          shared_values_sample: [value],
          shared_count: 1,
          verified_shared_count: 1,
          found_by: 'code',
        });
      }
    }
  }
  return links;
};
