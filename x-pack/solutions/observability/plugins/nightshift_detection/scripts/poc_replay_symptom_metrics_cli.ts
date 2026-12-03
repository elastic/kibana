/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync, writeFileSync } from 'fs';
import { parseArgs } from 'util';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import type { Feature, MetricDefinition } from '@kbn/significant-events-schema';
import { metricDefinitionSchema } from '@kbn/significant-events-schema';
import type { RuleRow } from '../server/lib/rules/managed_rule_reader';
import { computeRuleId } from '../server/lib/rules/rule_identity';
import type { DetectionSignalReading, GeneratorContext } from '../server/lib/strategies/types';
import {
  compileRules,
  MINUTE_COLUMN,
} from '../server/lib/strategies/symptom_metrics/compile_rules';
import {
  SYMPTOM_METRICS_SETTINGS as S,
  SYMPTOM_METRICS_STRATEGY_ID,
} from '../server/lib/strategies/symptom_metrics/constants';
import { SymptomMetricsGenerator } from '../server/lib/strategies/symptom_metrics/symptom_metrics_generator';

const MINUTE = 60_000;
const HELP = `Usage: poc_replay_symptom_metrics.js --definitions <file> --esql <source query> --url <es> --from <iso> --to <iso> --out <file>
  [--auth-env ENV] [--window-minutes 5] [--chunk-minutes 30]
The first ${S.normal_minutes + 10} minutes after --from are history only; readings start after them.`;

const main = async () => {
  const { values } = parseArgs({
    options: {
      definitions: { type: 'string' },
      esql: { type: 'string' },
      url: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      out: { type: 'string' },
      'auth-env': { type: 'string' },
      'window-minutes': { type: 'string' },
      'chunk-minutes': { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (
    values.help ||
    !values.definitions ||
    !values.esql ||
    !values.url ||
    !values.from ||
    !values.to ||
    !values.out
  ) {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  const headers = {
    'Content-Type': 'application/json',
    Authorization: process.env[values['auth-env'] ?? ''] ?? '',
  };
  const input = JSON.parse(readFileSync(values.definitions, 'utf8')) as {
    definitions: Array<
      MetricDefinition & { preview_record?: { passed: boolean } | null; preview_error?: string }
    >;
  };
  const stored = input.definitions
    .filter((definition) => definition.preview_record?.passed)
    .map(({ preview_error: _ignored, ...definition }, index) => ({
      id: `md_${String(index).padStart(3, '0')}_def`,
      definition: metricDefinitionSchema.parse(definition),
    }));
  // Ratio pairs point at ids from the onboarding run; map them to the replay ids by signal and field.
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
  const source = {
    id: 'replay',
    title: 'replay',
    esql: values.esql,
    enabled: true,
  } as NightshiftSource;
  const { rules } = compileRules({ source, definitions: stored, cpsEnabled: false });
  const from = Date.parse(values.from);
  const to = Date.parse(values.to);
  const chunk = Number(values['chunk-minutes'] ?? 30) * MINUTE;

  // 1. Minute rows per rule over the whole range, read in chunks so no response passes ES|QL's cap.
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
    for (let at = from; at < to; at += chunk) {
      queries += 1;
      const response = await fetch(`${values.url.replace(/\/$/, '')}/_query`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          query,
          filter: {
            range: {
              '@timestamp': {
                gte: new Date(at).toISOString(),
                lt: new Date(Math.min(to, at + chunk)).toISOString(),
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

  // 2. One synthetic run per minute, carrying the minute that is settled at that run.
  const readRows = async ({
    from: rowsFrom,
    to: rowsTo,
  }: {
    from: number;
    to: number;
  }): Promise<RuleRow[]> => {
    const out: RuleRow[] = [];
    for (let at = Math.ceil(rowsFrom / MINUTE) * MINUTE; at < rowsTo; at += MINUTE) {
      const settled = at - 3 * MINUTE;
      for (const ruleId of ruleIds) {
        for (const data of minuteRows.get(ruleId)?.get(settled) ?? [])
          out.push({ rule_id: ruleId, scheduled_timestamp: at, data } as RuleRow);
      }
    }
    return out;
  };
  const features: Feature[] = stored.map(({ id, definition }) => ({
    id,
    uuid: id,
    source_id: source.id,
    type: 'metric_definition',
    description: definition.signal,
    confidence: 90,
    properties: definition as unknown as Record<string, unknown>,
  }));

  // 3. The real generator, window by window.
  const generator = new SymptomMetricsGenerator();
  const step = Number(values['window-minutes'] ?? 5) * MINUTE;
  const breached: DetectionSignalReading[] = [];
  const statusCounts: Record<string, number> = {};
  let readingCount = 0;
  const notes = new Map<string, number>();
  for (
    let windowFrom = from + (S.normal_minutes + 10) * MINUTE;
    windowFrom + step <= to - 3 * MINUTE;
    windowFrom += step
  ) {
    const result = await generator.generate({
      spaceId: 'default',
      sources: [source],
      window: { from: windowFrom, to: windowFrom + step },
      esClient: {} as GeneratorContext['esClient'],
      history: { readHistory: async () => new Map() },
      knowledge: { listFeatures: async () => features, listQueries: async () => [] },
      rules: {
        listManaged: async () =>
          ruleIds.map((id) => ({
            id,
            name: id,
            enabled: true,
            created_at: new Date(from).toISOString(),
            tags: [],
          })),
        readRows,
      },
      cpsEnabled: false,
      abortSignal: new AbortController().signal,
      logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    } as unknown as GeneratorContext);
    for (const reading of result.readings) {
      readingCount += 1;
      statusCounts[reading.status] = (statusCounts[reading.status] ?? 0) + 1;
      if (reading.status === 'breached') breached.push(reading);
    }
    for (const note of result.notes) notes.set(note, (notes.get(note) ?? 0) + 1);
  }

  writeFileSync(
    values.out,
    JSON.stringify(
      {
        from: values.from,
        to: values.to,
        rules: rules.length,
        definitions: stored.length,
        queries,
        max_chunk_rows: maxChunkRows,
        readings: readingCount,
        status_counts: statusCounts,
        breached,
        notes: Object.fromEntries(notes),
      },
      null,
      1
    )
  );
  process.stdout.write(
    `rules ${rules.length}, definitions ${stored.length}, queries ${queries}, readings ${readingCount}, breached ${breached.length}\n`
  );
};

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});
