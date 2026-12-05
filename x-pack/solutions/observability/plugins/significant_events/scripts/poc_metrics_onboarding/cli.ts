/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { writeFileSync } from 'fs';
import { parseArgs } from 'util';
import { loadCatalog } from '../../server/lib/significant_events/metrics/catalog/load_catalog';
import { buildBindings } from '../../server/lib/significant_events/metrics/bindings/build_bindings';
import { runPreviews } from '../../server/lib/significant_events/metrics/definitions/run_previews';
import { describeField } from '../../server/lib/significant_events/metrics/field_facts/describe_field';
import type {
  EvidenceRow,
  FieldCapsEntry,
} from '../../server/lib/significant_events/metrics/field_facts/gather_field_evidence';
import { gatherFieldEvidence } from '../../server/lib/significant_events/metrics/field_facts/gather_field_evidence';

const HELP = `Usage: poc_metrics_onboarding.js --url <es url> --index <pattern> --from <iso> --to <iso> --out <file>
  [--auth-env <ENV var holding "ApiKey ..." or "Basic ...">] [--sample-minutes 60] [--max-fields 2000]
Reads only: ES|QL and field caps. Every query carries the window; nothing reads past --to.`;

const main = async () => {
  const { values } = parseArgs({
    options: {
      url: { type: 'string' },
      index: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      out: { type: 'string' },
      'auth-env': { type: 'string' },
      'sample-minutes': { type: 'string' },
      'max-fields': { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help || !values.url || !values.index || !values.from || !values.to || !values.out) {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  const auth = values['auth-env'] ? process.env[values['auth-env']] : undefined;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(auth ? { Authorization: auth } : {}),
  };
  const base = values.url.replace(/\/$/, '');
  let queries = 0;
  const runEsql = async (query: string): Promise<EvidenceRow[]> => {
    queries += 1;
    const response = await fetch(`${base}/_query`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query }),
    });
    const body = (await response.json()) as {
      columns?: Array<{ name: string }>;
      values?: unknown[][];
      error?: { reason?: string };
    };
    if (!response.ok) throw new Error(body.error?.reason ?? `ES|QL failed with ${response.status}`);
    const columns = body.columns ?? [];
    return (body.values ?? []).map((row) =>
      columns.reduce<EvidenceRow>((acc, { name }, i) => {
        acc[name] = row[i] as EvidenceRow[string];
        return acc;
      }, {})
    );
  };
  const readFieldCaps = async (index: string) => {
    const response = await fetch(`${base}/${encodeURIComponent(index)}/_field_caps?fields=*`, {
      headers,
    });
    const body = (await response.json()) as {
      fields?: Record<string, Record<string, FieldCapsEntry>>;
    };
    if (!response.ok) throw new Error(`field caps failed with ${response.status}`);
    return body.fields ?? {};
  };
  const startedAt = Date.now();
  const evidence = await gatherFieldEvidence({
    index: values.index,
    window: { from: values.from, to: values.to },
    runEsql,
    readFieldCaps,
    sampleMinutes: Number(values['sample-minutes'] ?? 60),
    maxFields: Number(values['max-fields'] ?? 2000),
  });
  const facts = evidence.map((item) => describeField(item));
  const { definitions, skipped } = buildBindings(loadCatalog(), facts, {
    code_version: 'poc-round3-cli',
    at: new Date().toISOString(),
  });
  const outcomes = await runPreviews({ definitions, index: values.index, to: values.to, runEsql });
  writeFileSync(
    values.out,
    JSON.stringify(
      {
        index: values.index,
        window: { from: values.from, to: values.to },
        queries,
        took_ms: Date.now() - startedAt,
        fields: facts,
        definitions: outcomes.map(({ definition, error }) => ({
          ...definition,
          ...(error ? { preview_error: error } : {}),
        })),
        skipped,
      },
      null,
      1
    )
  );
  process.stdout.write(
    `fields ${facts.length}, bound ${definitions.length}, passing ${outcomes.filter(({ definition }) => definition.preview_record?.passed).length}, queries ${queries}, ${Math.round((Date.now() - startedAt) / 1000)} s\n`
  );
};

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
