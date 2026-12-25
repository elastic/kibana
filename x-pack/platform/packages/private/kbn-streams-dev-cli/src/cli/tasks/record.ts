/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import Path from 'path';
import { createInterface } from 'readline';
import { parse } from 'yaml';
import { Client } from '@elastic/elasticsearch';
import { createFailError } from '@kbn/dev-cli-errors';
import type { CleanupTask } from '@kbn/dev-cli-runner';
import { CA_CERT_PATH } from '@kbn/dev-utils';
import { UNIT_METRICS_STREAM } from '@kbn/streams-recordings';
import { DISTRIBUTOR_URL, PORTS } from '../../config/constants';
import { getKibanaDevConfigPath } from '../../config/kibana_dev_config';
import type { ServiceCredentials } from '../../config/settings';
import type { DevEnvironment } from '../../lib/environment';
import { KibanaRequestError } from '../../lib/clients/kibana_request_error';
import {
  findClientCertificateProblem,
  probeRecordingProxy,
  readDistributorSslPaths,
} from '../../lib/recording/proxy_setup';
import type { RecordFlags } from '../../lib/recording/record';
import { resolveRecordOptions, runRecord } from '../../lib/recording/record';
import { RECORD_STOP_PATH, startRecordingProxy } from '../../lib/recording/recording_proxy';
import { saveArchive } from '../../lib/recording/save_archive';
import { validateUnitThroughKibana } from '../../lib/units/publish_unit';
import type { TrafficFlags } from '../traffic_flags';
import type { UnitToPublish } from './publish';
import { runPublish } from './publish';
import { runTrafficTask } from './traffic';

const basicAuth = ({ username, password }: ServiceCredentials): string =>
  `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;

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

const readIfSet = (path: string | undefined): string | undefined =>
  path === undefined ? undefined : readFileSync(path, 'utf8');

/**
 * Aborts `stop` when the person presses Enter. Line mode keeps Ctrl-C as the interrupt it is,
 * and a terminal that is not interactive has nobody to ask.
 */
const abortOnEnter = (stop: AbortController): (() => void) => {
  if (!process.stdin.isTTY) {
    return () => undefined;
  }
  const lines = createInterface({ input: process.stdin, terminal: false });
  lines.once('line', () => stop.abort());
  return () => lines.close();
};

/** Says what a failed validation means: Kibana is down, refused the user, or cannot reach the proxy. */
const explainValidationFailure = (error: unknown, kibanaUrl: string): Error => {
  if (error instanceof KibanaRequestError) {
    return createFailError(
      `Kibana could not validate the unit, so the recording proxy was not checked. ${error.message}\n` +
        'A 502 or 503 here usually means Kibana reaches the proxy but the proxy cannot reach the ' +
        'distributor. Run `status` to see what is missing.'
    );
  }
  return createFailError(
    `Kibana does not answer on ${kibanaUrl}, so the recording proxy was not checked. ` +
      'Run `status` to see what to start.'
  );
};

export interface RecordTaskInput extends Omit<RecordFlags, 'run'> {
  unitToPublish: UnitToPublish;
  trafficFlags: TrafficFlags;
}

/**
 * Starts the recording proxy, publishes the unit and sends traffic through the same paths
 * as `up`, then writes the recording. The run ends after `--duration`, or when someone asks:
 * Enter in this terminal, or `POST /_record/stop` on the proxy.
 */
export const runRecordTask = async (
  environment: DevEnvironment,
  { unitToPublish, trafficFlags, ...flags }: RecordTaskInput,
  addCleanupTask: (task: CleanupTask) => void
): Promise<void> => {
  const { settings, log } = environment;
  const { durationMs, scenario } = trafficFlags;

  const devConfigPath = getKibanaDevConfigPath(settings);
  const devConfig: unknown = existsSync(devConfigPath)
    ? parse(readFileSync(devConfigPath, 'utf8'))
    : {};
  const certificateProblem = findClientCertificateProblem(devConfig);
  if (certificateProblem) {
    throw createFailError(certificateProblem);
  }

  const options = resolveRecordOptions({
    ...flags,
    run: {
      template: Path.basename(unitToPublish.path, Path.extname(unitToPublish.path)),
      scenario: scenario?.id ?? 'none',
      duration_seconds: durationMs === undefined ? null : durationMs / 1000,
      requests_per_interval: trafficFlags.requestsPerInterval,
      interval_seconds: trafficFlags.intervalMs / 1000,
      error_rate: trafficFlags.errorRate,
      failure_store_rate: trafficFlags.failureStoreRate,
      rejected_rate: trafficFlags.rejectedRate,
      seed: trafficFlags.seed,
    },
  });
  const { unitId } = options;
  const stop = new AbortController();

  const tls = readDistributorSslPaths(devConfig);
  const proxy = await startRecordingProxy({
    targetUrl: DISTRIBUTOR_URL,
    port: PORTS.recordingProxy,
    unitId,
    tls: {
      certificate: readIfSet(tls.certificate),
      key: readIfSet(tls.key),
      certificateAuthorities: readIfSet(tls.certificateAuthorities),
    },
    onStopRequested: () => stop.abort(),
  });
  let isProxyOpen = true;
  const closeProxy = async (): Promise<void> => {
    if (isProxyOpen) {
      isProxyOpen = false;
      await proxy.close();
    }
  };
  // Ctrl-C ends the process from the runner's exit hook, which runs this.
  addCleanupTask(closeProxy);
  log.info(`Recording proxy: http://localhost:${proxy.port} -> ${DISTRIBUTOR_URL}`);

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
        run: async () => {
          const proxyProblem = await probeRecordingProxy({
            validate: () =>
              validateUnitThroughKibana(unitToPublish.unit, environment).catch((error) => {
                throw explainValidationFailure(error, settings.kibana.url);
              }),
            getRecording: () => proxy.getRecording(),
          });
          if (proxyProblem) {
            throw createFailError(proxyProblem);
          }

          await runPublish(environment, unitToPublish);
          if (stop.signal.aborted) {
            throw createFailError('Stopped before traffic started. Nothing was recorded.');
          }

          if (durationMs === undefined) {
            log.info(
              'Recording until you stop it. Press Enter, or run: ' +
                `curl -X POST http://localhost:${proxy.port}${RECORD_STOP_PATH}`
            );
          }
          const stopListening = abortOnEnter(stop);
          try {
            await runTrafficTask(environment, trafficFlags, addCleanupTask, stop.signal);
          } finally {
            stopListening();
          }
        },
        getRecording: () => proxy.getRecording(),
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
          mkdirSync(Path.dirname(path), { recursive: true });
          writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
        },
        log: (message) => log.info(message),
      },
    });
  } finally {
    await closeProxy();
    await esClient.close();
  }
};
