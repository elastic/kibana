/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { setTimeout as sleep } from 'timers/promises';
import type { ToolingLog } from '@kbn/tooling-log';
import type { TelemetryApplication } from './application';
import { createScenarioApplication } from './application';
import type { SourceExport, TrafficTarget } from './exports';
import { createExportPlanner } from './exports';
import { UNKNOWN_API_KEY } from './fault_injection';
import { createFieldsEngine } from './fields/engine';
import { createSchemaApplication } from './fields/schema_application';
import type { FieldsSpec } from './fields/spec';
import { NO_RESPONSE_STATUS, isAccepted, postToIngest } from './http_sender';
import { createSeededRandom } from './random';
import type { TrafficScenario } from './scenarios';
import type { TrafficStats } from './traffic_stats';

export interface TrafficOptions {
  targets: TrafficTarget[];
  projectId: string;
  /** The application to simulate; unset generates only what `fields` describes. */
  scenario?: TrafficScenario;
  /** Custom fields: merged into the scenario's telemetry, or the whole schema without one. */
  fields?: FieldsSpec;
  /** Simulated user requests (or, without a scenario, events) per interval in production. */
  requestsPerInterval: number;
  intervalMs: number;
  /** Share of requests (0 to 1) that fail inside the application. */
  errorRate: number;
  /** Share of log records and documents (0 to 1) Elasticsearch cannot index. */
  failureStoreRate: number;
  /** Share of requests to sources (0 to 1) sent with an unknown API key, which ingest refuses. */
  rejectedRate: number;
  /** Most records, spans or documents per request to a source. */
  batchSize: number;
  seed: number;
  /** Send one interval's worth and stop. */
  once: boolean;
  /** Stop after this long; unset keeps traffic flowing until interrupted. */
  durationMs?: number;
  /**
   * Called when a source does not answer at all, to bring back whatever carries requests to
   * it (locally, the port-forward to the ingest collector). The request is then sent again.
   */
  reconnect?: () => Promise<void>;
  /** Aborting stops traffic after the request in flight. */
  signal?: AbortSignal;
  /** Tallied as requests are answered, so a caller can report even when interrupted. */
  stats: TrafficStats;
  log: ToolingLog;
}

const SUMMARY_INTERVAL_MS = 10_000;

/**
 * Runs the application (a scenario's, or the one a fields file describes) interval by
 * interval and sends what it produces to each target in the form that source type receives:
 * logs, traces and metrics over OTLP, metrics as Prometheus remote write, documents through
 * the bulk API. Stops when told to.
 */
export const runTraffic = async ({
  targets,
  projectId,
  scenario,
  fields: fieldsSpec,
  requestsPerInterval,
  intervalMs,
  errorRate,
  failureStoreRate,
  rejectedRate,
  batchSize,
  seed,
  once,
  durationMs,
  reconnect,
  signal,
  stats,
  log,
}: TrafficOptions): Promise<void> => {
  const random = createSeededRandom(seed);
  const fields = fieldsSpec ? createFieldsEngine(fieldsSpec, random) : undefined;

  let application: TelemetryApplication;
  if (scenario) {
    application = createScenarioApplication({
      scenario,
      fields,
      requestsPerInterval,
      intervalMs,
      errorRate,
      seed,
      random,
    });
  } else if (fieldsSpec && fields) {
    application = createSchemaApplication({
      spec: fieldsSpec,
      fields,
      eventsPerInterval: requestsPerInterval,
      intervalMs,
      random,
    });
  } else {
    throw new Error('Traffic needs a scenario or a fields file to generate from.');
  }

  const planExports = createExportPlanner({
    targets,
    entryService: application.entryService,
    bulkIndex: application.bulkIndex,
    batchSize,
    failureStoreRate,
    random,
    resourceLabels: fields?.resourceFieldNames,
    caseOf: fields?.caseOf,
  });

  /** Sources that did not answer in the current interval, with why; tried again in the next. */
  const silent = new Map<TrafficTarget, string | undefined>();

  /** Sources Kibana gave no new key for in the current interval; asked again in the next. */
  const unrenewed = new Set<TrafficTarget>();

  // Sources send in parallel and lose the connection together; they share one attempt.
  let reconnecting: Promise<void> | undefined;
  const reconnectOnce = (): Promise<void> => {
    reconnecting ??= (async () => {
      log.warning('The sources do not answer; reconnecting…');
      try {
        await reconnect?.();
      } catch (error) {
        log.warning(`Could not reconnect yet: ${(error as Error).message}`);
      }
    })().finally(() => {
      reconnecting = undefined;
    });
    return reconnecting;
  };

  const sendExport = async (
    target: TrafficTarget,
    { signal: telemetry, request, items, unindexable, cases, readRejections }: SourceExport
  ): Promise<void> => {
    const { id } = target.source;
    const send = (apiKey: string, attempts?: number) =>
      postToIngest(request, { apiKey, projectId, signal, attempts });

    if (silent.has(target)) {
      // The source answered nothing a moment ago; waiting out every request would stall the run.
      stats.record(id, telemetry, NO_RESPONSE_STATUS, items, silent.get(target));
      return;
    }

    if (random() < rejectedRate) {
      const { status, error } = await send(UNKNOWN_API_KEY);
      stats.record(id, telemetry, status, items, error);
      return;
    }

    let response = await send(target.apiKey);
    if (response.status === NO_RESPONSE_STATUS && reconnect && !signal?.aborted) {
      // Nothing answered, even after the sender's retries: the way to the source is gone.
      await reconnectOnce();
      // Once is enough to tell whether reconnecting helped.
      response = await send(target.apiKey, 1);
    }
    if (response.status === NO_RESPONSE_STATUS) {
      silent.set(target, response.error);
    }
    if (response.status === 401 && target.renewApiKey && !unrenewed.has(target)) {
      // The key was revoked, for example by a reset from the UI. Mint another.
      log.warning(`The API key for ${id} was refused; asking Kibana for a new one.`);
      let minted = false;
      try {
        target.apiKey = await target.renewApiKey();
        minted = true;
      } catch (error) {
        // Kibana may only be away for a moment, so the next interval asks again.
        unrenewed.add(target);
        log.warning(`Kibana gave no new key for ${id}: ${(error as Error).message}`);
      }
      if (minted) {
        response = await send(target.apiKey);
      }
      if (minted && response.status === 401) {
        // A key minted a moment ago is refused too, so asking again will not help.
        target.renewApiKey = undefined;
        log.warning(
          `${id} accepts no key any more. The sources are read once, when traffic starts: ` +
            'if a unit with other sources was published since, restart `traffic`.'
        );
      }
    }
    if (!isAccepted(response.status)) {
      stats.record(id, telemetry, response.status, items, response.error);
      return;
    }

    // An accepted request can still carry items the collector refused one by one.
    const rejected = readRejections(response.body);
    stats.record(id, telemetry, response.status, items - rejected.count);
    stats.record(id, telemetry, rejected.status, rejected.count, rejected.reason);
    stats.recordUnindexable(id, telemetry, unindexable);
    stats.recordCases(id, telemetry, cases);
  };

  const startedAt = Date.now();
  let lastSummaryAt = startedAt;
  // Each interval covers the time since the previous one, so nothing is dated in the future.
  let windowStart = startedAt - intervalMs;

  for (let tick = 0; !signal?.aborted; tick++) {
    const plan = planExports(application.runInterval(windowStart, tick), {
      startMs: windowStart,
      endMs: windowStart + intervalMs,
    });

    // Sources receive in parallel; one source's requests go in order, as an exporter's do.
    silent.clear();
    unrenewed.clear();
    await Promise.all(
      [...plan.entries()].map(async ([target, exports]) => {
        for (const sourceExport of exports) {
          await sendExport(target, sourceExport);
        }
      })
    );

    const now = Date.now();
    const deadline = durationMs === undefined ? Infinity : startedAt + durationMs;
    if (once || now >= deadline) {
      break;
    }
    if (now - lastSummaryAt >= SUMMARY_INTERVAL_MS) {
      stats.format().forEach((line) => log.info(line));
      lastSummaryAt = now;
    }

    windowStart += intervalMs;
    // The window just generated must be in the past before the next, however long sending took.
    const nextAt = windowStart + intervalMs;
    try {
      await sleep(Math.max(0, Math.min(nextAt, deadline) - Date.now()), undefined, { signal });
    } catch {
      break;
    }
    if (nextAt > deadline) {
      // The run ends before another whole interval has passed, so there is nothing more to send.
      break;
    }
  }
};
