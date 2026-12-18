/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MappedLog } from '../otlp/logs';
import type { Random } from '../random';
import type { ServiceRuntime, TrafficScenario } from '../scenarios';
import type { LogLine } from './log_formats';
import { toLogRecord } from './request_logs';
import type { ServiceResource } from './service_resources';

type RuntimeLine = (random: Random) => Pick<LogLine, 'level' | 'message' | 'fields'>;

const between = (min: number, max: number, random: Random): number =>
  Math.floor(min + random() * (max - min + 1));

/**
 * What a process logs whether or not anybody is using it: health checks, garbage collection,
 * connection pools. Each runtime has its own, and none belongs to a request.
 */
const RUNTIME_LINES: Readonly<Record<ServiceRuntime, readonly RuntimeLine[]>> = {
  node: [
    () => ({ level: 'debug', message: 'GET /healthz 200' }),
    (random) => ({
      level: 'debug',
      message: 'Event loop lag measured',
      fields: { lag_ms: between(1, 12, random) },
    }),
    (random) => ({
      level: 'info',
      message: 'Heap usage',
      fields: { heap_used_mb: between(120, 380, random), heap_limit_mb: 512 },
    }),
  ],
  go: [
    () => ({ level: 'debug', message: 'health check ok' }),
    (random) => ({
      level: 'debug',
      message: 'gc cycle completed',
      fields: { pause_ms: between(1, 6, random), heap_mb: between(40, 160, random) },
    }),
    (random) => ({
      level: 'info',
      message: 'connection pool stats',
      fields: { open: between(4, 20, random), idle: between(0, 8, random) },
    }),
  ],
  java: [
    () => ({ level: 'debug', message: 'GET /actuator/health 200' }),
    (random) => ({
      level: 'debug',
      message: `G1 Young Generation pause ${between(4, 40, random)}ms`,
    }),
    (random) => ({
      level: 'info',
      message: `HikariPool-1 - Pool stats (total=10, active=${between(0, 6, random)}, idle=${between(
        2,
        8,
        random
      )}, waiting=0)`,
    }),
  ],
  python: [
    () => ({ level: 'debug', message: 'GET /healthz 200' }),
    (random) => ({
      level: 'debug',
      message: `gc: collected ${between(20, 900, random)} objects in generation 2`,
    }),
    (random) => ({
      level: 'info',
      message: 'worker heartbeat ok',
      fields: { workers: between(2, 8, random) },
    }),
  ],
};

/** How likely each of a runtime's lines is to appear in one interval. */
const LINE_SHARE = 0.5;

export interface RuntimeLoggerOptions {
  scenario: TrafficScenario;
  /** Who reports the logs of each service. */
  getResource: (service: string) => ServiceResource;
  intervalMs: number;
  random: Random;
}

/**
 * Creates the function that writes the background chatter of every service for one interval.
 * These lines are logged outside any request, so they carry no trace context.
 */
export const createRuntimeLogger =
  ({ scenario, getResource, intervalMs, random }: RuntimeLoggerOptions) =>
  (windowStart: number): MappedLog[] =>
    scenario.serviceGraph.services.flatMap((service) =>
      RUNTIME_LINES[service.runtime]
        .filter(() => random() < LINE_SHARE)
        .map((write) =>
          toLogRecord(service, getResource(service.name), {
            ...write(random),
            timeMs: windowStart + Math.floor(random() * intervalMs),
          })
        )
    );
