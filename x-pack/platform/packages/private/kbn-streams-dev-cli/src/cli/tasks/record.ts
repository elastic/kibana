/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { spawn } from 'child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { Client } from '@elastic/elasticsearch';
import { CA_CERT_PATH } from '@kbn/dev-utils';
import { UNIT_METRICS_STREAM } from '@kbn/streams-plugin/test/fixtures_support/metrics/load_recorded_metrics';
import { PORTS } from '../../config/constants';
import type { ServiceCredentials } from '../../config/settings';
import type { DevEnvironment } from '../../lib/environment';
import type { RecordFlags } from '../../lib/recording/record';
import { resolveRecordOptions, runRecord } from '../../lib/recording/record';
import {
  RECORD_START_PATH,
  RECORD_STOP_PATH,
  RECORD_UNIT_PARAM,
} from '../../lib/recording/recording_proxy';
import { saveArchive } from '../../lib/recording/save_archive';

const basicAuth = ({ username, password }: ServiceCredentials): string =>
  `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;

const runShellCommand = (command: string): Promise<number> =>
  new Promise((resolve, reject) => {
    const child = spawn(command, { shell: true, stdio: 'inherit' });
    child.once('error', reject);
    child.once('close', (code) => resolve(code ?? 1));
  });

/** Returns the response text, which is empty for a 204. */
const post = async (
  url: string,
  headers: Record<string, string>,
  body?: unknown
): Promise<string> => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`POST ${url} answered ${response.status}: ${text}`);
  }
  return text;
};

/** Wires `runRecord` to the running proxy, a shell, Elasticsearch and Kibana. */
export const runRecordTask = async (
  { settings, log }: DevEnvironment,
  flags: RecordFlags
): Promise<void> => {
  const options = resolveRecordOptions(flags);
  const { unitId } = options;
  const proxyUrl = `http://localhost:${PORTS.recordingProxy}`;
  const { url: esUrl, username, password } = settings.elasticsearch;

  const esClient = new Client({
    node: esUrl,
    auth: { username, password },
    // Local Elasticsearch serves the certificate of Kibana's development CA.
    ...(esUrl.startsWith('https:') ? { tls: { ca: readFileSync(CA_CERT_PATH) } } : {}),
  });

  try {
    await runRecord({
      options,
      deps: {
        now: () => Date.now(),
        sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
        runShell: runShellCommand,
        startCapture: async (capturedUnitId) => {
          const query = new URLSearchParams({ [RECORD_UNIT_PARAM]: capturedUnitId });
          await post(`${proxyUrl}${RECORD_START_PATH}?${query}`, {});
        },
        stopCapture: async () => JSON.parse(await post(`${proxyUrl}${RECORD_STOP_PATH}`, {})),
        saveMetrics: ({ window, directory }) =>
          saveArchive({
            esClient: {
              search: (request) => esClient.search(request),
              indices: { getMapping: (request) => esClient.indices.getMapping(request) },
            },
            index: UNIT_METRICS_STREAM,
            directory,
            query: {
              bool: {
                filter: [
                  { term: { 'resource.attributes.unit.id': unitId } },
                  { range: { '@timestamp': { gte: window.start, lt: window.end } } },
                ],
              },
            },
          }),
        fetchStats: async ({ window, components }) =>
          JSON.parse(
            await post(
              `${settings.kibana.url}/internal/streams/unit/${encodeURIComponent(unitId)}/_stats`,
              {
                'kbn-xsrf': 'streams-dev',
                'x-elastic-internal-origin': 'kibana',
                'elastic-api-version': '1',
                authorization: basicAuth(settings.kibana),
              },
              { filter: { time_range: window }, ...(components ? { components } : {}) }
            )
          ),
        exists: existsSync,
        writeJson: (path, value) => {
          mkdirSync(join(path, '..'), { recursive: true });
          writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
        },
        log: (message) => log.info(message),
      },
    });
  } finally {
    await esClient.close();
  }
};
