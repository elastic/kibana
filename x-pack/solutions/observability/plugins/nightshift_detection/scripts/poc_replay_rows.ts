/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import type { Feature, MetricDefinition } from '@kbn/significant-events-schema';
import { metricDefinitionSchema } from '@kbn/significant-events-schema';
import type { RuleRow } from '../server/lib/rules/managed_rule_reader';
import { computeRuleId } from '../server/lib/rules/rule_identity';
import {
  compileRules,
  MINUTE_COLUMN,
} from '../server/lib/strategies/symptom_metrics/compile_rules';
import { SYMPTOM_METRICS_STRATEGY_ID } from '../server/lib/strategies/symptom_metrics/constants';

const MINUTE = 60_000;

/** A past range replayed for symptom_metrics: definitions as features, compiled rules, and their rows. */
export interface Replay {
  source: NightshiftSource;
  features: Feature[];
  ruleIds: string[];
  rulesCount: number;
  definitionsCount: number;
  queries: number;
  maxChunkRows: number;
  /** One synthetic rule run per minute in `[from, to)`, each carrying the minute settled at that run. */
  readRows: (params: { from: number; to: number }) => Promise<RuleRow[]>;
}

/**
 * Loads passing definitions from an onboarding output file, compiles them, runs each rule query on
 * history in chunks with the range as a request filter (as Alerting passes its lookback) and keeps the
 * minute rows. The rule's 1,000 row cap is lifted per chunk here, so the replay never hits it.
 */
export const loadReplay = async ({
  definitionsFile,
  esql,
  url,
  authorization,
  from,
  to,
  chunkMinutes = 30,
}: {
  definitionsFile: string;
  esql: string;
  url: string;
  authorization: string;
  from: number;
  to: number;
  chunkMinutes?: number;
}): Promise<Replay> => {
  const input = JSON.parse(readFileSync(definitionsFile, 'utf8')) as {
    definitions: Array<
      MetricDefinition & { preview_record?: { passed: boolean } | null; preview_error?: string }
    >;
  };
  const stored = input.definitions
    .filter((definition) => definition.preview_record?.passed)
    .map(({ preview_error: _ignored, ...definition }, index) => ({
      id: `md_${String(index).padStart(3, '0')}_def`,
      // A wildcard stream (round 2's index pattern) would read past the replay's source: use the source.
      definition: metricDefinitionSchema.parse({
        ...definition,
        data_stream: definition.data_stream?.includes('*') ? null : definition.data_stream,
      }),
    }));
  // Ratio pairs point at ids from the onboarding run; re-point them at the replay ids.
  for (const item of stored) {
    if (!item.definition.ratio_of) continue;
    const pairSignal = item.definition.catalog_signal
      ?.replace('error_ratio', 'request_rate')
      .replace('span.request_rate', 'span.call_rate');
    const pair = stored.find(
      ({ definition }) =>
        definition.catalog_signal === pairSignal &&
        definition.field === item.definition.field &&
        definition.entity.name_field === item.definition.entity.name_field
    );
    item.definition = { ...item.definition, ratio_of: pair?.id ?? null };
  }
  const source = { id: 'replay', title: 'replay', esql, enabled: true } as NightshiftSource;
  const { rules } = compileRules({ source, definitions: stored, cpsEnabled: false });
  const minuteRows = new Map<string, Map<number, Array<Record<string, unknown>>>>();
  const ruleIds: string[] = [];
  let queries = 0;
  let maxChunkRows = 0;
  for (const rule of rules) {
    const ruleId = computeRuleId({
      spaceId: 'default',
      strategy: SYMPTOM_METRICS_STRATEGY_ID,
      sourceId: source.id,
      data: rule.data,
    });
    ruleIds.push(ruleId);
    const byMinute = new Map<number, Array<Record<string, unknown>>>();
    minuteRows.set(ruleId, byMinute);
    const query = rule.data.query.base.replace(/\| LIMIT \d+$/, '| LIMIT 10000');
    for (let at = from; at < to; at += chunkMinutes * MINUTE) {
      queries += 1;
      const response = await fetch(`${url.replace(/\/$/, '')}/_query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authorization },
        body: JSON.stringify({
          query,
          filter: {
            range: {
              '@timestamp': {
                gte: new Date(at).toISOString(),
                lt: new Date(Math.min(to, at + chunkMinutes * MINUTE)).toISOString(),
              },
            },
          },
        }),
      });
      const body = (await response.json()) as {
        columns?: Array<{ name: string }>;
        values?: unknown[][];
        error?: { reason?: string };
      };
      if (!response.ok) throw new Error(body.error?.reason ?? `query failed ${response.status}`);
      const columns = (body.columns ?? []).map(({ name }) => name);
      maxChunkRows = Math.max(maxChunkRows, body.values?.length ?? 0);
      for (const row of body.values ?? []) {
        const data = Object.fromEntries(columns.map((name, i) => [name, row[i]]));
        const minute = Date.parse(String(data[MINUTE_COLUMN]));
        byMinute.set(minute, [...(byMinute.get(minute) ?? []), data]);
      }
    }
  }
  const features: Feature[] = stored.map(({ id, definition }) => ({
    id,
    uuid: id,
    source_id: source.id,
    type: 'metric_definition',
    description: definition.signal,
    confidence: 90,
    properties: definition as unknown as Record<string, unknown>,
  }));
  const readRows = async ({
    from: rowsFrom,
    to: rowsTo,
  }: {
    from: number;
    to: number;
  }): Promise<RuleRow[]> => {
    const out: RuleRow[] = [];
    for (let at = Math.ceil(rowsFrom / MINUTE) * MINUTE; at < rowsTo; at += MINUTE) {
      // The generator takes a minute from a run at least two minutes after it (SETTLED_AFTER_MINUTES).
      const settled = at - 2 * MINUTE;
      for (const ruleId of ruleIds) {
        for (const data of minuteRows.get(ruleId)?.get(settled) ?? [])
          out.push({ rule_id: ruleId, scheduled_timestamp: at, data } as RuleRow);
      }
    }
    return out;
  };
  return {
    source,
    features,
    ruleIds,
    rulesCount: rules.length,
    definitionsCount: stored.length,
    queries,
    maxChunkRows,
    readRows,
  };
};
