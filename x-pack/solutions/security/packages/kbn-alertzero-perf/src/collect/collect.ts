/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import type { ProjectCredentials } from '../cloud_projects';
import type { RunManifest } from '../manifest';
import type { MetricQuery, RunWindow } from './queries';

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

const basicAuth = ({ username, password }: ProjectCredentials): string =>
  `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;

const runEsql = async (
  esUrl: string,
  credentials: ProjectCredentials,
  esql: string
): Promise<EsqlResponse> => {
  const response = await fetch(`${esUrl.replace(/\/$/, '')}/_query?format=json`, {
    method: 'POST',
    headers: { Authorization: basicAuth(credentials), 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: esql }),
  });
  if (!response.ok) {
    throw new Error(`${response.status}: ${(await response.text()).slice(0, 500)}`);
  }
  return (await response.json()) as EsqlResponse;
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

/** Runs every query; one failing query is recorded as an error row instead of ending the run. */
export const collectMetrics = async ({
  esUrl,
  credentials,
  queries,
  labels,
  log,
}: {
  esUrl: string;
  credentials: ProjectCredentials;
  queries: MetricQuery[];
  labels: ResultDoc;
  log: ToolingLog;
}): Promise<ResultDoc[]> => {
  const docs: ResultDoc[] = [];
  for (const { name, esql } of queries) {
    try {
      const response = await runEsql(esUrl, credentials, esql);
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

export const writeToResultsStore = async (
  { url, apiKey, index }: ResultsStore,
  docs: ResultDoc[]
): Promise<void> => {
  const body = toNdjson(docs.flatMap((doc) => [{ create: { _index: index } }, doc]));
  const response = await fetch(`${url.replace(/\/$/, '')}/_bulk`, {
    method: 'POST',
    headers: { Authorization: `ApiKey ${apiKey}`, 'Content-Type': 'application/x-ndjson' },
    body,
  });
  if (!response.ok) {
    throw new Error(`Writing results failed with ${response.status}: ${await response.text()}`);
  }
  const result = (await response.json()) as { errors: boolean };
  if (result.errors) {
    throw new Error('Some result documents were rejected by the results store');
  }
};
