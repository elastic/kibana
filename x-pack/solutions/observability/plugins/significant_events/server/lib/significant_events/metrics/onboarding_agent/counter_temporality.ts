/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pLimit from 'p-limit';
import { getFieldInventory, type InventoryContext } from './field_inventory';
import { MetricsOnboardingBudget } from './run_budget';
import { runBudgetedQuery } from './run_query';
import { buildTsidSourceQuery } from './safe_query';

const CONCURRENCY = 3;
const TEMPORALITY_QUERY_BUDGET_MS = 120_000;
const FIELD_NAME = /^[\w.@-]{1,300}$/;

export type Temporality = 'cumulative' | 'delta' | 'unknown';

export interface CounterTemporality {
  temporality: Temporality;
  /** data: measured. mapping: no series changed, so the counter mapping (cumulative) decides. */
  basis: 'data' | 'mapping';
  /** Series that changed and had samples in both halves of the last 10 minutes. */
  series_checked: number;
  /** Of those, series whose values in the later half were all at or above the earlier half. */
  series_monotonic: number;
}

/**
 * A cumulative counter only grows within a series (a reset is rare), so its later values sit at
 * or above its earlier ones. Delta values go up and down around their interval's amount.
 */
export const classifyTemporality = (
  checked: number,
  monotonic: number
): Pick<CounterTemporality, 'temporality' | 'basis'> => {
  if (checked === 0) {
    // A counter that did not move gives no evidence; the mapping's counter type means cumulative.
    return { temporality: 'cumulative', basis: 'mapping' };
  }
  const share = monotonic / checked;
  return {
    temporality: share >= 0.9 ? 'cumulative' : share <= 0.5 ? 'delta' : 'unknown',
    basis: 'data',
  };
};

export const COUNTER_AGGREGATION: Readonly<Record<Temporality, string>> = {
  cumulative:
    'Increase per series: read as time series (TS) and use SUM(RATE(field)) per second or SUM(INCREASE(field)) over the window, BY the entity fields. MAX minus MIN is wrong.',
  delta:
    'Each document holds the change for its own interval: SUM(TO_DOUBLE(field)) BY the entity fields is the amount in the window. MAX minus MIN is wrong.',
  unknown:
    'Temporality not detected from the data. Convert with TO_DOUBLE before MIN, MAX, AVG or SUM.',
};

const detect = async (
  context: InventoryContext,
  source: string,
  field: string,
  budget: MetricsOnboardingBudget
): Promise<CounterTemporality> => {
  const metric = `\`${field}\``;
  // Filtering on the field keeps the scan to the documents that carry it.
  const query = `${source}
| WHERE @timestamp > NOW() - 10 minutes AND ${metric} IS NOT NULL
| EVAL late = @timestamp > NOW() - 5 minutes, v = TO_DOUBLE(${metric})
| STATS early_max = MAX(v) WHERE NOT late, late_min = MIN(v) WHERE late, lo = MIN(v), hi = MAX(v) BY _tsid
| EVAL monotonic = CASE(hi > lo AND early_max IS NOT NULL AND late_min IS NOT NULL, CASE(late_min >= early_max, 1, 0), NULL)
| STATS checked = COUNT(monotonic), grew = SUM(monotonic)
| LIMIT 1`;
  try {
    const { rows } = await runBudgetedQuery({
      esClient: context.esClient,
      query,
      budget,
      signal: context.signal,
    });
    const checked = Number(rows[0]?.checked ?? 0);
    const monotonic = Number(rows[0]?.grew ?? 0);
    return {
      ...classifyTemporality(checked, monotonic),
      series_checked: checked,
      series_monotonic: monotonic,
    };
  } catch {
    return { temporality: 'unknown', basis: 'data', series_checked: 0, series_monotonic: 0 };
  }
};

/**
 * The temporality of the given counter fields, detected from the last 10 minutes of data and
 * cached per field for the run. Other fields are left out.
 */
export const getCounterTemporality = async (
  context: InventoryContext,
  names: readonly string[]
): Promise<Map<string, CounterTemporality>> => {
  const result = new Map<string, CounterTemporality>();
  const { fields } = await getFieldInventory(context);
  const counters = new Set(
    fields
      .filter(
        ({ metric_type: metricType, name }) => metricType === 'counter' && FIELD_NAME.test(name)
      )
      .map(({ name }) => name)
  );
  const source = buildTsidSourceQuery(context.source.esql);
  const wanted = [...new Set(names)].filter((name) => counters.has(name));
  if (!source || wanted.length === 0) {
    return result;
  }
  const budget = new MetricsOnboardingBudget({
    maxToolCalls: Number.MAX_SAFE_INTEGER,
    maxQueryMs: TEMPORALITY_QUERY_BUDGET_MS,
    maxProposals: 0,
  });
  const limit = pLimit(CONCURRENCY);
  await Promise.all(
    wanted.map((name) =>
      limit(async () => {
        const load = () => detect(context, source, name, budget);
        result.set(
          name,
          context.cached ? await context.cached(`temporality:${name}`, load) : await load()
        );
      })
    )
  );
  return result;
};
