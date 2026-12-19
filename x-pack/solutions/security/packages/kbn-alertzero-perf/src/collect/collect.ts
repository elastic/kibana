/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { ToolingLog } from '@kbn/tooling-log';
import type { AuthHeaders } from '../auth';
import type { RunManifest } from '../manifest';
import type { MetricQuery, RunWindow } from './queries';
import { METRIC_ROW_KEYS } from './queries';
import { RESULTS_INDEX_TEMPLATE, RESULTS_INDEX_TEMPLATE_NAME } from './results_template';

type CellValue = string | number | boolean | null;

interface EsqlResponse {
  columns: Array<{ name: string; type: string }>;
  values: CellValue[][];
}

export type ResultDoc = Record<string, CellValue | CellValue[]>;

export interface ResultsStore {
  url: string;
  apiKey: string;
  index: string;
}

const runEsql = async (esUrl: string, auth: AuthHeaders, esql: string): Promise<EsqlResponse> => {
  const response = await fetch(`${esUrl.replace(/\/$/, '')}/_query?format=json`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: esql }),
  });
  if (response.ok) return (await response.json()) as EsqlResponse;
  const text = await response.text();
  // Some indices only come into being with their first document, e.g. at the first token usage.
  if (response.status === 400 && text.includes('Unknown index')) return { columns: [], values: [] };
  throw new Error(`${response.status}: ${text.slice(0, 500)}`);
};

/** Labels every row with the run, so runs stay comparable after their projects are deleted. */
export const buildRunLabels = (
  manifest: RunManifest,
  window: RunWindow,
  collectedAt: string
): ResultDoc => ({
  '@timestamp': collectedAt,
  run_id: manifest.runId,
  target_kind: manifest.project.kind,
  project_id: manifest.project.kind === 'cloud' ? manifest.project.id : null,
  region: manifest.project.kind === 'cloud' ? manifest.project.region : null,
  kibana_image: manifest.project.kind === 'cloud' ? (manifest.project.kibanaImage ?? null) : null,
  llm_mode: manifest.llm.mode,
  mock_route: manifest.llm.mockRoute ?? null,
  mock_image: manifest.llm.mockService?.image ?? null,
  mock_latency_p50_ms: manifest.llm.mockService?.latencyP50Ms ?? null,
  mock_latency_p95_ms: manifest.llm.mockService?.latencyP95Ms ?? null,
  mock_seed: manifest.llm.mockService?.seed ?? null,
  runner_commit: manifest.runnerCommit ?? null,
  triggers_per_second: manifest.load?.triggersPerSecond ?? null,
  workers: manifest.workers,
  window_from: window.from,
  window_to: window.to,
});

export const toResultDocs = (
  labels: ResultDoc,
  metric: string,
  { columns, values }: EsqlResponse
): ResultDoc[] =>
  values.map((row) => ({
    ...labels,
    metric,
    ...Object.fromEntries(columns.map(({ name }, i) => [name, row[i] ?? null])),
  }));

/**
 * Stable document id for a result row: the run, the window, the metric and the row's grouping
 * columns. Measurements are left out, so collecting the same window again overwrites rows whose
 * counts grew instead of adding to them. Expanding `window_to` on a long run still creates new ids.
 */
export const resultDocumentId = (doc: ResultDoc): string => {
  const rowKeys = typeof doc.metric === 'string' ? METRIC_ROW_KEYS.get(doc.metric) : undefined;
  const {
    '@timestamp': _collectedAt,
    price_catalog_fetched_at: _catalogFetchedAt,
    ...stable
  } = doc;
  const identity = rowKeys
    ? Object.fromEntries(
        ['run_id', 'window_from', 'window_to', 'metric', ...rowKeys].map((key) => [
          key,
          doc[key] ?? null,
        ])
      )
    : stable;
  const payload = JSON.stringify(identity, Object.keys(identity).sort());
  return createHash('sha256').update(payload).digest('hex');
};

/** Runs every query; one failing query is recorded as an error row instead of ending the run. */
export const collectMetrics = async ({
  esUrl,
  auth,
  queries,
  labels,
  log,
}: {
  esUrl: string;
  auth: AuthHeaders;
  queries: MetricQuery[];
  labels: ResultDoc;
  log: ToolingLog;
}): Promise<ResultDoc[]> => {
  const docs: ResultDoc[] = [];
  for (const { name, esql } of queries) {
    try {
      const response = await runEsql(esUrl, auth, esql);
      log.info(`${name}: ${response.values.length} rows`);
      docs.push(...toResultDocs(labels, name, response));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.warning(`${name} failed: ${message}`);
      docs.push({ ...labels, metric: name, error: message });
    }
  }
  return docs;
};

export const toNdjson = (docs: object[]): string =>
  `${docs.map((doc) => JSON.stringify(doc)).join('\n')}\n`;

const resultsAuthHeaders = (apiKey: string): AuthHeaders => ({
  Authorization: `ApiKey ${apiKey}`,
});

/**
 * Puts the composable index template. The writer key may lack template privileges; callers then
 * apply it once with project admin credentials (see README).
 */
export const ensureResultsIndexTemplate = async ({
  url,
  apiKey,
  log,
}: {
  url: string;
  apiKey: string;
  log?: ToolingLog;
}): Promise<void> => {
  const response = await fetch(
    `${url.replace(/\/$/, '')}/_index_template/${RESULTS_INDEX_TEMPLATE_NAME}`,
    {
      method: 'PUT',
      headers: { ...resultsAuthHeaders(apiKey), 'Content-Type': 'application/json' },
      body: JSON.stringify(RESULTS_INDEX_TEMPLATE),
    }
  );
  if (response.ok) {
    log?.info(`Ensured index template ${RESULTS_INDEX_TEMPLATE_NAME}`);
    return;
  }
  const text = await response.text();
  if (response.status === 403) {
    log?.warning(
      `Could not put index template ${RESULTS_INDEX_TEMPLATE_NAME} (${response.status}). ` +
        'Apply it once with project admin credentials if this is a new results cluster.'
    );
    return;
  }
  throw new Error(
    `Putting index template ${RESULTS_INDEX_TEMPLATE_NAME} failed with ${response.status}: ${text.slice(0, 500)}`
  );
};

/** Indexes with deterministic ids so a re-collect of the same window replaces prior rows. */
export const writeToResultsStore = async (
  { url, apiKey, index }: ResultsStore,
  docs: ResultDoc[],
  log?: ToolingLog
): Promise<void> => {
  await ensureResultsIndexTemplate({ url, apiKey, log });
  const body = toNdjson(
    docs.flatMap((doc) => [{ index: { _index: index, _id: resultDocumentId(doc) } }, doc])
  );
  const response = await fetch(`${url.replace(/\/$/, '')}/_bulk`, {
    method: 'POST',
    headers: { ...resultsAuthHeaders(apiKey), 'Content-Type': 'application/x-ndjson' },
    body,
  });
  if (!response.ok) {
    throw new Error(`Writing results failed with ${response.status}: ${await response.text()}`);
  }
  const result = (await response.json()) as {
    errors: boolean;
    items?: Array<Record<string, { error?: { type?: string; reason?: string }; status?: number }>>;
  };
  if (result.errors) {
    const first = result.items?.find((item) => Object.values(item)[0]?.error);
    const detail = first ? Object.values(first)[0] : undefined;
    const reason = detail?.error?.reason ?? detail?.error?.type ?? 'unknown error';
    throw new Error(
      `Some result documents were rejected by the results store (${detail?.status ?? '?'}: ${reason}). ` +
        'The writer API key needs index/write on alertzero-perf-results* for idempotent overwrites.'
    );
  }
};
