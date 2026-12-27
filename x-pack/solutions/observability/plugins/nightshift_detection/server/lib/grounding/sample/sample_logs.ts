/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import {
  readColumnNames,
  runGrounding,
  toRecords,
  toUnknownField,
} from '../queries/run_esql_query';
import type { EsqlCell } from '../queries/run_esql_query';
import { composeSample } from '../queries/compose_queries';
import type { SampleOrder } from '../queries/compose_queries';
import { fitSampleToBudget } from '../fit_grounding_result';
import { GROUNDING_BOUNDS } from '../grounding_limits';
import { createEvidenceRowReference } from '../evidence_row_reference';
import type {
  GroundingOutcome,
  ResolvedScope,
  SampledCell,
  SampledRow,
  SampledRows,
} from '../types';

/** Render multi-value and object cells as text. */
const toCell = (cell: EsqlCell): SampledCell => {
  if (typeof cell === 'string' || typeof cell === 'number' || typeof cell === 'boolean')
    return cell;
  return JSON.stringify(cell);
};

/** Read named columns or preview populated fields when the agent does not know their names. */
export const sampleLogs = async ({
  scope,
  fields: requestedFields,
  order,
  esClient,
  logger,
  abortSignal,
}: {
  scope: ResolvedScope;
  fields?: string[];
  order: SampleOrder;
  esClient: ElasticsearchClient;
  logger: Logger;
  abortSignal?: AbortSignal;
}): Promise<GroundingOutcome<SampledRows>> => {
  const wildcard = requestedFields?.find((field) => field.includes('*'));
  if (wildcard !== undefined) {
    return {
      status: 'error',
      reason: `fields takes exact column names, not wildcards: ${wildcard}`,
    };
  }
  const fields = requestedFields?.length ? requestedFields : undefined;
  const read = (withTimestamp: boolean) =>
    runGrounding({
      esClient,
      logger,
      toQuery: () => composeSample(scope, { fields, order, withTimestamp }),
      label: 'sample',
      abortSignal,
    });

  let run = await read(true);
  if (fields && run.result === 'error' && run.errorType === 'verification_exception') {
    const columns = await readColumnNames({ scope, esClient, logger, abortSignal });
    // A partial list may lack a skipped cluster's fields, so it cannot say a name is unknown.
    if (!('result' in columns) && !columns.partial) {
      const missing = fields.find((field) => !columns.names.includes(field));
      if (missing !== undefined) return toUnknownField(missing, columns.names);
      // The indicator's projection hides the time: the rows come without it.
      if (!columns.names.includes('@timestamp')) run = await read(false);
    }
  }
  if (run.result === 'error') return { status: 'error', reason: run.message };

  const partial = run.partial ? { partial: true as const } : {};
  const records = toRecords(run.table);
  if (records.length === 0) return { status: 'empty', ...partial };

  // Repeated metadata can crowd out the only field describing a failure on a sparse row.
  const names = Object.keys(records[0]);
  if (!fields) {
    // The filtered column is not always the message: it can be one such as `log.level`.
    const leading = new Set(['@timestamp', 'message', scope.textFilterField]);
    const varying = new Set(
      names.filter((name) => records.some((row) => toCell(row[name]) !== toCell(records[0][name])))
    );
    const rank = (name: string): number => {
      if (leading.has(name)) return 2;
      return varying.has(name) ? 1 : 0;
    };
    names.sort((a, b) => rank(b) - rank(a));
  }
  let fieldsOmitted = false;
  const rows: SampledRow[] = records.map((record, index) => {
    const populated = names.filter((name) => record[name] !== null);
    const selected = fields ? populated : populated.slice(0, GROUNDING_BOUNDS.max_sample_fields);
    fieldsOmitted ||= selected.length < populated.length;
    return {
      ref: createEvidenceRowReference({ query: run.query, index: index + 1 }),
      row: Object.fromEntries(selected.map((name) => [name, toCell(record[name])])),
    };
  });

  return {
    status: 'found',
    ...partial,
    ...fitSampleToBudget({
      rows,
      truncated: false,
      ...(fieldsOmitted ? { fields_omitted: true } : {}),
      ...(scope.origin.type === 'source' ? { query: run.query } : {}),
    }),
  };
};
