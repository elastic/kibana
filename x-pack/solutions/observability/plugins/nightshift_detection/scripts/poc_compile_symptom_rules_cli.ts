/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync, writeFileSync } from 'fs';
import { MAX_ESQL_QUERY_LENGTH } from '@kbn/alerting-v2-schemas';
import type { MetricDefinition } from '@kbn/significant-events-schema';
import { metricDefinitionSchema } from '@kbn/significant-events-schema';
import { compileRules } from '../server/lib/strategies/symptom_metrics/compile_rules';
import { SYMPTOM_METRICS_SETTINGS } from '../server/lib/strategies/symptom_metrics/constants';

const main = async () => {
  const [file, esql, url, authEnv, end, out] = process.argv.slice(2);
  const input = JSON.parse(readFileSync(file, 'utf8')) as {
    definitions: Array<MetricDefinition & { preview_record?: { passed: boolean } }>;
  };
  const definitions = input.definitions
    .filter((definition) => definition.preview_record?.passed)
    .map((definition, index) => {
      const { preview_error: _ignored, ...rest } = definition as MetricDefinition & {
        preview_error?: string;
      };
      return { id: `d${index}`, definition: metricDefinitionSchema.parse(rest) };
    });
  const { rules, skipped } = compileRules({
    source: { title: 'poc', esql },
    definitions,
    cpsEnabled: false,
  });
  const lookbackMinutes = SYMPTOM_METRICS_SETTINGS.rule_window_minutes + 2;
  const filter = {
    range: {
      '@timestamp': {
        gte: new Date(Date.parse(end) - lookbackMinutes * 60_000).toISOString(),
        lt: end,
      },
    },
  };
  const report = [];
  for (const rule of rules) {
    const query = rule.data.query.base;
    const started = Date.now();
    const response = await fetch(`${url.replace(/\/$/, '')}/_query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: process.env[authEnv] ?? '' },
      body: JSON.stringify({ query, filter }),
    });
    const body = (await response.json()) as {
      values?: unknown[][];
      took?: number;
      error?: { reason?: string };
    };
    report.push({
      entity: rule.entityField,
      series_key: rule.seriesKey,
      mode: rule.queryMode,
      definitions: Object.keys(rule.columns).length,
      chars: query.length,
      chars_limit: MAX_ESQL_QUERY_LENGTH,
      rows: body.values?.length ?? null,
      rows_limit: SYMPTOM_METRICS_SETTINGS.max_rows_per_run,
      took_ms: body.took ?? Date.now() - started,
      error: response.ok ? undefined : body.error?.reason?.slice(0, 300),
    });
  }
  const result = {
    lookback_minutes: lookbackMinutes,
    end,
    rules: report,
    skipped,
    queries: rules.map(({ data }) => data.query.base),
  };
  if (out) writeFileSync(out, JSON.stringify(result, null, 1));
  process.stdout.write(`${JSON.stringify(report, null, 1)}\nskipped ${skipped.length}\n`);
};

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});
