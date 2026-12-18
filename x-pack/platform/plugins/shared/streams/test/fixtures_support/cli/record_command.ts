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
import { parse } from 'yaml';
import { CA_CERT_PATH } from '@kbn/dev-utils';
import type { StreamsUnit } from '@kbn/streams-schema';
import { RECORDINGS_DIR } from '../distributor/load_recording';
import { componentsWithAllIncludes } from '../stats_requests';
import { redactRecording } from '../distributor/recording';
import type { DistributorRecording } from '../distributor/recording';
import {
  RECORD_START_PATH,
  RECORD_STOP_PATH,
  RECORD_UNIT_PARAM,
} from '../distributor/recording_proxy';
import { saveArchive } from '../metrics/save_archive';
import { UNIT_METRICS_STREAM } from '../metrics/load_recorded_metrics';
import { DEFAULT_PROXY_PORT } from './proxy_command';

/** Metrics arrive every 10 seconds, so a window aligned to 10 seconds holds whole intervals. */
const METRIC_INTERVAL_MS = 10_000;

export interface RecordFlags {
  name: string;
  /** Shell command that publishes the unit and sends traffic while the proxy records. */
  run?: string;
  unitId?: string;
  proxyUrl?: string;
  kibanaUrl?: string;
  esUrl?: string;
  esCa?: string;
  /** `user:password` for Kibana and Elasticsearch. */
  auth?: string;
  flushSeconds?: number;
  force?: boolean;
  /** One sentence for the manifest that says what state the recording holds. */
  description?: string;
}

export interface RecordOptions {
  name: string;
  run: string;
  unitId: string;
  proxyUrl: string;
  kibanaUrl: string;
  esUrl: string;
  esCa: string;
  username: string;
  password: string;
  flushSeconds: number;
  force: boolean;
  description?: string;
  directory: string;
}

export const resolveRecordOptions = (flags: RecordFlags): RecordOptions => {
  const { name, run } = flags;
  if (!/^[a-z0-9_]+$/.test(name)) {
    throw new Error('The recording name uses lowercase letters, digits and underscores.');
  }
  if (run === undefined || run.trim() === '') {
    throw new Error('Pass --run with the command that publishes the unit and sends traffic.');
  }

  const [username, ...passwordParts] = (flags.auth ?? 'elastic_serverless:changeme').split(':');

  return {
    name,
    run,
    unitId: flags.unitId ?? 'default',
    proxyUrl: flags.proxyUrl ?? `http://localhost:${DEFAULT_PROXY_PORT}`,
    kibanaUrl: flags.kibanaUrl ?? 'http://localhost:5601',
    esUrl: flags.esUrl ?? 'https://localhost:9200',
    esCa: flags.esCa ?? CA_CERT_PATH,
    username,
    password: passwordParts.join(':'),
    flushSeconds: flags.flushSeconds ?? 45,
    force: flags.force ?? false,
    description: flags.description,
    directory: join(RECORDINGS_DIR, name),
  };
};

export interface TimeWindow {
  start: string;
  end: string;
}

/** Rounds the start up and the end down to a whole metric interval, so every bucket is complete. */
export const alignWindow = ({
  startMs,
  endMs,
}: {
  startMs: number;
  endMs: number;
}): TimeWindow => ({
  start: new Date(Math.ceil(startMs / METRIC_INTERVAL_MS) * METRIC_INTERVAL_MS).toISOString(),
  end: new Date(Math.floor(endMs / METRIC_INTERVAL_MS) * METRIC_INTERVAL_MS).toISOString(),
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The unit as the distributor received it. The request holds `unit_yaml`, which has no secrets,
 * so the recording needs no second read of the unit from Kibana.
 */
export const unitFromRecording = (recording: DistributorRecording): Record<string, unknown> => {
  const published = recording.exchanges
    .filter(({ method, pathTemplate }) => method === 'PUT' && pathTemplate === '/v1/units/{id}')
    .reverse()
    .map(({ request }) => (isRecord(request) ? request.unit_yaml : undefined))
    .find((yaml): yaml is string => typeof yaml === 'string');

  if (published === undefined) {
    throw new Error(
      'The proxy saw no unit save. Point xpack.streams.distributor.url at the proxy and publish the unit in --run.'
    );
  }

  const unit: unknown = parse(published);
  if (!isRecord(unit)) {
    throw new Error('The recorded unit_yaml is not a unit.');
  }
  return unit;
};

/** Everything `runRecord` does to the outside world, so a test can replace it. */
export interface RecordDeps {
  now: () => number;
  sleep: (milliseconds: number) => Promise<void>;
  runShell: (command: string) => Promise<number>;
  startCapture: (unitId: string) => Promise<void>;
  stopCapture: () => Promise<DistributorRecording>;
  saveMetrics: (args: { window: TimeWindow; directory: string }) => Promise<{ count: number }>;
  /** The stats route's answer for the window. `components` limits the request, as in the route. */
  fetchStats: (args: {
    window: TimeWindow;
    components?: StreamsUnit.StatsComponentRef[];
  }) => Promise<{ components: unknown }>;
  exists: (path: string) => boolean;
  writeJson: (path: string, value: unknown) => void;
  log: (message: string) => void;
}

/** Brackets the run command with proxy capture, then writes every file of a recording. */
export const runRecord = async ({
  options,
  deps,
}: {
  options: RecordOptions;
  deps: RecordDeps;
}): Promise<void> => {
  const { name, run, unitId, flushSeconds, force, description, directory } = options;

  if (deps.exists(directory) && !force) {
    throw new Error(`Recording ${name} exists. Pass --force to replace it.`);
  }

  await deps.startCapture(unitId);
  deps.log(`Recording started. Running: ${run}`);
  const startMs = deps.now();
  const exitCode = await deps.runShell(run);
  if (exitCode !== 0) {
    throw new Error(`The --run command exited with ${exitCode}. Nothing was written.`);
  }
  const endMs = deps.now();

  deps.log(`Waiting ${flushSeconds} s for the last metrics to reach Elasticsearch.`);
  await deps.sleep(flushSeconds * 1000);

  const window = alignWindow({ startMs, endMs });
  const distributor = await deps.stopCapture();
  const unit = unitFromRecording(distributor);

  const { count } = await deps.saveMetrics({ window, directory: join(directory, 'metrics') });
  if (count === 0) {
    throw new Error(`No metrics for unit ${unitId} between ${window.start} and ${window.end}.`);
  }
  const stats = await deps.fetchStats({ window });
  const statsWithIncludes = await deps.fetchStats({
    window,
    components: componentsWithAllIncludes(unit),
  });

  deps.writeJson(join(directory, 'distributor.json'), redactRecording(distributor));
  deps.writeJson(join(directory, 'unit.json'), unit);
  deps.writeJson(join(directory, 'expected_stats.json'), {
    components: stats.components,
  });
  deps.writeJson(join(directory, 'expected_stats_with_includes.json'), {
    components: statsWithIncludes.components,
  });
  deps.writeJson(join(directory, 'manifest.json'), {
    description:
      description ??
      `Recorded from a local Streams stack on ${new Date(endMs).toISOString().slice(0, 10)}.`,
    run,
    window,
    metrics: { stream: UNIT_METRICS_STREAM, unitId, documents: count },
    distributor: { exchanges: distributor.exchanges.length },
    expectedStats: 'The real _stats answer for the window, with no options in the request.',
    expectedStatsWithIncludes:
      'The real _stats answer for the same window, with every component named and every include option set.',
  });
  deps.log(`Wrote ${directory} (${count} metric documents).`);
};

const basicAuth = ({ username, password }: RecordOptions): string =>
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

/** Wires `runRecord` to the real proxy, shell, Elasticsearch and Kibana. */
export const runRecordCommand = async (flags: RecordFlags): Promise<void> => {
  const options = resolveRecordOptions(flags);
  const { proxyUrl, kibanaUrl, esUrl, esCa, unitId } = options;

  const esClient = new Client({
    node: esUrl,
    auth: { username: options.username, password: options.password },
    tls: { ca: readFileSync(esCa) },
  });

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
            `${kibanaUrl}/internal/streams/unit/${encodeURIComponent(unitId)}/_stats`,
            {
              'kbn-xsrf': 'streams-fixtures',
              'x-elastic-internal-origin': 'kibana',
              'elastic-api-version': '1',
              authorization: basicAuth(options),
            },
            { filter: { time_range: window }, ...(components ? { components } : {}) }
          )
        ),
      exists: existsSync,
      writeJson: (path, value) => {
        mkdirSync(join(path, '..'), { recursive: true });
        writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
      },
      log: (message) => {
        process.stdout.write(`${message}\n`);
      },
    },
  });
};
