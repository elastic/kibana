/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Random } from '../random';
import type { SimulatedRequest, SimulatedSpan } from './request_simulator';

/** A duration metric of the OpenTelemetry semantic conventions. */
export interface DurationMetric {
  name: string;
  unit: 's' | 'ms';
  description: string;
}

/** The durations of one kind of operation in one service, over one interval. */
export interface OperationMeasurement {
  metric: DurationMetric;
  /** What distinguishes this series: method and route, status code, and so on. */
  attributes: Record<string, string | number | boolean>;
  /** One value per operation, in the metric's unit. */
  durations: number[];
}

/** What one service's instrumentation measured over one interval. */
export interface ServiceMeasurements {
  service: string;
  operations: OperationMeasurement[];
  /** Share of a CPU the process used, 0 to 1. */
  cpuUtilization: number;
  memoryBytes: number;
}

const HTTP_SERVER_DURATION: DurationMetric = {
  name: 'http.server.request.duration',
  unit: 's',
  description: 'Duration of HTTP server requests.',
};
const RPC_SERVER_DURATION: DurationMetric = {
  name: 'rpc.server.duration',
  unit: 'ms',
  description: 'Duration of inbound RPCs.',
};
const MESSAGING_PROCESS_DURATION: DurationMetric = {
  name: 'messaging.process.duration',
  unit: 's',
  description: 'Duration of processing a message.',
};
/** What a service measures of work no instrumentation library knows: its own histogram. */
const OPERATION_DURATION: DurationMetric = {
  name: 'operation.duration',
  unit: 's',
  description: 'Duration of the operations of the service.',
};
const DB_CLIENT_DURATION: DurationMetric = {
  name: 'db.client.operation.duration',
  unit: 's',
  description: 'Duration of database client operations.',
};

/** Attributes that identify a series. Others, like a peer address, would explode cardinality. */
const SERIES_ATTRIBUTES = new Set([
  'http.request.method',
  'http.route',
  'http.response.status_code',
  'rpc.system',
  'rpc.service',
  'rpc.method',
  'rpc.grpc.status_code',
  'messaging.system',
  'messaging.destination.name',
  'db.system.name',
  'db.operation.name',
  'error.type',
]);

/** The metric an instrumentation library records for a span, if any. */
const getDurationMetric = ({ kind, attributes }: SimulatedSpan): DurationMetric | undefined => {
  if (kind === 'server') {
    return 'rpc.system' in attributes ? RPC_SERVER_DURATION : HTTP_SERVER_DURATION;
  }
  if (kind === 'consumer') {
    return MESSAGING_PROCESS_DURATION;
  }
  if (kind === 'internal') {
    return OPERATION_DURATION;
  }
  return 'db.system.name' in attributes ? DB_CLIENT_DURATION : undefined;
};

const MIN_MEMORY_BYTES = 180 * 1024 * 1024;
const MAX_MEMORY_BYTES = 900 * 1024 * 1024;

/** Whether a value can identify a series: a scalar that is set. */
export const isDimensionValue = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/**
 * Creates the function that turns an interval's requests into what each service's metrics
 * instrumentation would report: operation durations, and the process's CPU and memory,
 * which drift from interval to interval rather than jump.
 */
export const createServiceMeasurer = (services: readonly string[], random: Random) => {
  const runtime = new Map(
    services.map((service) => [
      service,
      {
        cpuUtilization: 0.1 + random() * 0.3,
        memoryBytes: MIN_MEMORY_BYTES + random() * 300 * 1024 * 1024,
      },
    ])
  );

  return (requests: ReadonlyArray<Pick<SimulatedRequest, 'spans'>>): ServiceMeasurements[] => {
    const operationsByService = new Map<string, Map<string, OperationMeasurement>>();
    for (const span of requests.flatMap(({ spans }) => spans)) {
      const metric = getDurationMetric(span);
      if (!metric) {
        continue;
      }
      const attributes = {
        ...Object.fromEntries(
          Object.entries(span.attributes).filter(
            (entry): entry is [string, string | number | boolean] =>
              SERIES_ATTRIBUTES.has(entry[0]) && isDimensionValue(entry[1])
          )
        ),
        ...span.dimensions,
      };
      const seriesKey = `${metric.name}|${JSON.stringify(attributes)}`;
      const operations = operationsByService.get(span.service) ?? new Map();
      const operation = operations.get(seriesKey) ?? { metric, attributes, durations: [] };
      operation.durations.push(metric.unit === 's' ? span.durationMs / 1000 : span.durationMs);
      operations.set(seriesKey, operation);
      operationsByService.set(span.service, operations);
    }

    return services.map((service) => {
      const state = runtime.get(service) ?? { cpuUtilization: 0.2, memoryBytes: MIN_MEMORY_BYTES };
      const operations = [...(operationsByService.get(service)?.values() ?? [])];
      const load = operations.reduce((count, { durations }) => count + durations.length, 0);
      // Busier intervals pull CPU up; memory creeps, as heaps do between collections.
      state.cpuUtilization = clamp(
        state.cpuUtilization * 0.7 + (0.08 + load * 0.01) * 0.3 + (random() - 0.5) * 0.05,
        0.02,
        0.95
      );
      state.memoryBytes = clamp(
        state.memoryBytes + (random() - 0.45) * 8 * 1024 * 1024,
        MIN_MEMORY_BYTES,
        MAX_MEMORY_BYTES
      );
      runtime.set(service, state);
      return {
        service,
        operations,
        cpuUtilization: Number(state.cpuUtilization.toFixed(4)),
        memoryBytes: Math.round(state.memoryBytes),
      };
    });
  };
};
