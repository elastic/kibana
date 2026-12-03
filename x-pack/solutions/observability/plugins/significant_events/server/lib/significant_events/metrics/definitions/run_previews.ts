/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MetricDefinition } from '@kbn/significant-events-schema';
import type { EsqlRunner } from '../field_facts/gather_field_evidence';
import { definitionId } from '../bindings/build_bindings';
import { ENTITY_COLUMN, MINUTE_COLUMN, renderPreview, VALUE_COLUMN } from './render_preview';

export interface PreviewOutcome {
  definition: MetricDefinition;
  error?: string;
}

const UNIT_RANGE: Partial<Record<MetricDefinition['unit'], [number, number]>> = {
  ratio: [-0.0001, 1.0001],
  percent: [-0.01, 100.01],
};

/** Runs each definition's preview over the last `minutes` of the window and records its checks. */
export const runPreviews = async ({
  definitions,
  index,
  to,
  minutes = 60,
  runEsql,
}: {
  definitions: MetricDefinition[];
  index: string;
  to: string;
  minutes?: number;
  runEsql: EsqlRunner;
}): Promise<PreviewOutcome[]> => {
  const from = new Date(Date.parse(to) - minutes * 60_000).toISOString();
  const outcomes: PreviewOutcome[] = [];
  for (const definition of definitions) {
    const checks: MetricDefinition['checks'] = {};
    let error: string | undefined;
    let rows: Array<Record<string, unknown>> = [];
    try {
      // The definition's own streams: one field can map differently across the source's other streams.
      rows = await runEsql(
        renderPreview(definition, definition.data_stream ?? index, { from, to })
      );
    } catch (caught) {
      error = caught instanceof Error ? caught.message.slice(0, 300) : 'preview failed';
    }
    const valued = rows.filter(
      (row) => typeof row[VALUE_COLUMN] === 'number' && Number.isFinite(row[VALUE_COLUMN])
    );
    // A filtered error series is often empty while healthy; its request pair proves the field reads.
    const emptyIsHealthy =
      definition.zero_fill && definition.filters !== null && definition.ratio_of !== null;
    checks.preview = !error && (valued.length > 0 || emptyIsHealthy) ? 'pass' : 'fail';
    checks.entity_resolves =
      !definition.entity.name_field || (emptyIsHealthy && valued.length === 0)
        ? 'skipped'
        : valued.some((row) => row[ENTITY_COLUMN] !== null && row[ENTITY_COLUMN] !== undefined)
          ? 'pass'
          : 'fail';
    const range = UNIT_RANGE[definition.unit];
    checks.unit_sanity =
      !range || valued.length === 0
        ? 'skipped'
        : valued.every(
              (row) =>
                (row[VALUE_COLUMN] as number) >= range[0] &&
                (row[VALUE_COLUMN] as number) <= range[1]
            )
          ? 'pass'
          : 'fail';
    const minutesWithValue = new Set(valued.map((row) => String(row[MINUTE_COLUMN]))).size;
    const entities = new Set(valued.map((row) => String(row[ENTITY_COLUMN] ?? ''))).size;
    outcomes.push({
      definition: {
        ...definition,
        checks: { ...definition.checks, ...checks },
        preview_record: {
          from,
          to,
          entities,
          minutes_with_value: Math.min(1, minutesWithValue / minutes),
          passed:
            checks.preview === 'pass' &&
            checks.unit_sanity !== 'fail' &&
            checks.entity_resolves !== 'fail',
        },
      },
      ...(error ? { error } : {}),
    });
  }
  // An error definition whose request pair failed cannot stand alone.
  const passedIds = new Set(
    outcomes
      .filter(({ definition }) => definition.preview_record?.passed)
      .map(({ definition }) => definitionId(definition))
  );
  return outcomes.map((outcome) => {
    const { definition } = outcome;
    if (!definition.ratio_of || !definition.preview_record?.passed) return outcome;
    const pairOk = passedIds.has(definition.ratio_of);
    return pairOk
      ? outcome
      : {
          ...outcome,
          definition: {
            ...definition,
            checks: { ...definition.checks, ratio_pair: 'fail' },
            preview_record: { ...definition.preview_record, passed: false },
          },
        };
  });
};
