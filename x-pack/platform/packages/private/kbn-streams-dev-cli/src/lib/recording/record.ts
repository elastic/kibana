/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { join } from 'path';
import { parse } from 'yaml';
import type { StreamsUnit } from '@kbn/streams-schema';
import { RECORDINGS_DIR } from '@kbn/streams-plugin/test/fixtures_support/distributor/load_recording';
import { redactRecording } from '@kbn/streams-plugin/test/fixtures_support/distributor/recording';
import type { DistributorRecording } from '@kbn/streams-plugin/test/fixtures_support/distributor/recording';
import { UNIT_METRICS_STREAM } from '@kbn/streams-plugin/test/fixtures_support/metrics/load_recorded_metrics';
import { componentsWithAllIncludes } from '@kbn/streams-plugin/test/fixtures_support/stats_requests';
import { UNIT_ID } from '../../config/constants';

/** Metrics arrive every 10 seconds, so a window aligned to 10 seconds holds whole intervals. */
const METRIC_INTERVAL_MS = 10_000;

export const DEFAULT_FLUSH_SECONDS = 45;

export interface RecordFlags {
  name: string;
  /** Shell command that publishes the unit and sends traffic while the proxy records. */
  run?: string;
  flushSeconds?: number;
  force?: boolean;
  /** One sentence for the manifest that says what state the recording holds. */
  description?: string;
}

export interface RecordOptions {
  name: string;
  run: string;
  unitId: string;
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

  return {
    name,
    run,
    unitId: UNIT_ID,
    flushSeconds: flags.flushSeconds ?? DEFAULT_FLUSH_SECONDS,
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
