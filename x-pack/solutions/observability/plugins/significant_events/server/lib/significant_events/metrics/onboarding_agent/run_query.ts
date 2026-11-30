/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { ESQLSearchResponse } from '@kbn/es-types';
import { timeoutSignal } from '@kbn/std';
import type { MetricsOnboardingBudget } from './run_budget';
import { MetricsOnboardingBudgetError, QUERY_ROW_LIMIT, QUERY_TIMEOUT_MS } from './run_budget';

export type QueryCell = string | number | boolean | null;
export type QueryRow = Record<string, QueryCell | QueryCell[]>;

export interface QueryResult {
  rows: QueryRow[];
  row_count: number;
  took_ms: number;
}

const toCell = (value: unknown): QueryCell | QueryCell[] => {
  if (Array.isArray(value)) {
    return value.map((item) => toCell(item) as QueryCell);
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? value : Number(value.toPrecision(6));
  }
  return typeof value === 'string' || typeof value === 'boolean' ? value : null;
};

/** Runs one read-only ES|QL query inside the run's time budget. */
export const runBudgetedQuery = async ({
  esClient,
  query,
  budget,
  signal,
}: {
  esClient: ElasticsearchClient;
  query: string;
  budget: MetricsOnboardingBudget;
  signal?: AbortSignal;
}): Promise<QueryResult> => {
  const timeoutMs = Math.min(QUERY_TIMEOUT_MS, budget.remainingQueryMs());
  if (timeoutMs <= 0) {
    throw new MetricsOnboardingBudgetError('The query time budget is spent. Submit proposals now.');
  }
  const deadline = timeoutSignal(timeoutMs);
  const startedAt = Date.now();
  try {
    const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const response = (await esClient.esql.query(
      { query },
      { signal: requestSignal }
    )) as ESQLSearchResponse;
    const rows = response.values.slice(0, QUERY_ROW_LIMIT).map((values) =>
      response.columns.reduce<QueryRow>((row, { name }, index) => {
        row[name] = toCell(values[index]);
        return row;
      }, {})
    );
    return { rows, row_count: response.values.length, took_ms: Date.now() - startedAt };
  } finally {
    budget.recordQueryMs(Date.now() - startedAt);
    deadline.dispose();
  }
};
