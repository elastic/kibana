/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BusinessDocument } from './bulk/business_events';
import { createBusinessEventWriter } from './bulk/business_events';
import {
  applyFieldsToDocument,
  applyFieldsToLog,
  applyFieldsToRequest,
  applyFieldsToResource,
} from './fields/apply';
import type { FieldRoll, FieldsEngine } from './fields/engine';
import type { MappedLog } from './otlp/logs';
import type { Random } from './random';
import { createSeededRandom } from './random';
import type { TrafficScenario } from './scenarios';
import { createRequestLogger } from './simulation/request_logs';
import type { SimulatedRequest } from './simulation/request_simulator';
import { createRequestSimulator } from './simulation/request_simulator';
import { createRuntimeLogger } from './simulation/runtime_logs';
import type { ServiceMeasurements } from './simulation/service_measurements';
import { createServiceMeasurer } from './simulation/service_measurements';
import type { ServiceResource } from './simulation/service_resources';
import { ServiceResources } from './simulation/service_resources';

/** Everything one deployment of the application produced in one interval. */
export interface IntervalTelemetry {
  logs: MappedLog[];
  requests: Array<Pick<SimulatedRequest, 'traceId' | 'spans'>>;
  measurements: ServiceMeasurements[];
  documents: BusinessDocument[];
  /** Who reports the telemetry of each service. */
  resources: { get: (service: string) => ServiceResource };
}

/** Something that produces telemetry interval by interval: what traffic is generated from. */
export interface TelemetryApplication {
  /** The service whose telemetry goes to the first source of each kind. */
  entryService: string;
  /** The index bulk actions name; the unit decides where documents really go. */
  bulkIndex: string;
  /** What each deployment produced between `windowStart` and one interval later. */
  runInterval: (windowStart: number, tick: number) => IntervalTelemetry[];
}

/**
 * The application runs twice, as real ones do: a busy production deployment and a quiet
 * staging one. The share is of the requests asked for per interval.
 */
export const ENVIRONMENTS = [
  { name: 'production', share: 1 },
  { name: 'staging', share: 0.25 },
] as const;

/** Moments spread over an interval, in order: users arrive at any time, not all at its start. */
export const spreadOverInterval = (
  count: number,
  windowStart: number,
  intervalMs: number,
  random: Random
): number[] =>
  Array.from({ length: count }, () => windowStart + Math.floor(random() * intervalMs)).sort(
    (a, b) => a - b
  );

/** Orders records as they were logged; batches leave an application in that order. */
const byTime = ({ record: a }: MappedLog, { record: b }: MappedLog): number =>
  a.timeUnixNano < b.timeUnixNano ? -1 : a.timeUnixNano > b.timeUnixNano ? 1 : 0;

export interface ScenarioApplicationOptions {
  scenario: TrafficScenario;
  /** Custom fields to merge into what the scenario produces. */
  fields?: FieldsEngine;
  /** Simulated user requests per interval in production. */
  requestsPerInterval: number;
  intervalMs: number;
  /** Share of requests (0 to 1) that fail inside the application. */
  errorRate: number;
  seed: number;
  random: Random;
}

/**
 * Creates a scenario's application: its services answer simulated user requests, log what
 * they did, measure it and write business documents. Custom fields, when given, are merged
 * into all of it.
 */
export const createScenarioApplication = ({
  scenario,
  fields,
  requestsPerInterval,
  intervalMs,
  errorRate,
  seed,
  random,
}: ScenarioApplicationOptions): TelemetryApplication => {
  const { serviceGraph, entryService } = scenario;
  const services = serviceGraph.services.map(({ name }) => name);

  const environments = ENVIRONMENTS.map(({ name, share }, index) => {
    const resources = new ServiceResources({
      serviceGraph,
      environment: name,
      // Its own sequence, so the fleet of a seed stays the same whatever traffic is asked for.
      random: createSeededRandom(seed + index),
      decorate: fields ? (resource) => applyFieldsToResource(fields, resource) : undefined,
    });
    const getResource = (service: string): ServiceResource => resources.get(service);
    return {
      requestsPerTick: Math.max(1, Math.round(requestsPerInterval * share)),
      simulateRequest: createRequestSimulator({ scenario, errorRate, random }),
      logRequest: createRequestLogger({ scenario, getResource, random }),
      logRuntime: createRuntimeLogger({ scenario, getResource, intervalMs, random }),
      measure: createServiceMeasurer(services, random),
      writeBusinessEvents: createBusinessEventWriter(scenario, name, random),
      resources,
    };
  });

  return {
    entryService,
    bulkIndex: scenario.businessEvent.index,
    runInterval: (windowStart) =>
      environments.map((environment) => {
        const { resources } = environment;
        const logs: MappedLog[] = environment
          .logRuntime(windowStart)
          .map((log) => (fields ? applyFieldsToLog(fields, log) : log));

        // Everything a request produced describes one event, so its log records, its spans
        // and its business document share a roll.
        const rolls = new Map<string, FieldRoll>();
        const requests = spreadOverInterval(
          environment.requestsPerTick,
          windowStart,
          intervalMs,
          random
        )
          .map(environment.simulateRequest)
          .map((request) => {
            const requestLogs = environment.logRequest(request);
            if (!fields) {
              logs.push(...requestLogs);
              return request;
            }
            const roll = fields.roll(request.startMs);
            rolls.set(request.traceId, roll);
            logs.push(...requestLogs.map((log) => applyFieldsToLog(fields, log, roll)));
            return applyFieldsToRequest(fields, request, roll, (service) => resources.get(service));
          });

        const documents = environment.writeBusinessEvents(requests).map((document) => {
          const roll = rolls.get(String(document['trace.id']));
          return fields && roll
            ? applyFieldsToDocument(fields, document, roll, resources.get(entryService).key)
            : document;
        });

        return {
          logs: logs.sort(byTime),
          requests,
          measurements: environment.measure(requests),
          documents,
          resources,
        };
      }),
  };
};
