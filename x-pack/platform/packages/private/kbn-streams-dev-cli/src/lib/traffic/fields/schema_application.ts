/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IntervalTelemetry, TelemetryApplication } from '../application';
import { ENVIRONMENTS, spreadOverInterval } from '../application';
import type { BusinessDocument } from '../bulk/business_events';
import type { MappedLog } from '../otlp/logs';
import { toSeverity } from '../otlp/logs';
import { fromKeyValues, toKeyValues, toUnixNano } from '../otlp/values';
import type { Random } from '../random';
import { randomHex } from '../random';
import type { SimulatedSpan } from '../simulation/request_simulator';
import { createServiceMeasurer, isDimensionValue } from '../simulation/service_measurements';
import type { ServiceResource } from '../simulation/service_resources';
import { applyFieldsToResource } from './apply';
import type { FieldsEngine } from './engine';
import type { FieldValue, FieldsSpec, LogLevel } from './spec';

export interface SchemaApplicationOptions {
  spec: FieldsSpec;
  fields: FieldsEngine;
  /** Events per interval in production. */
  eventsPerInterval: number;
  intervalMs: number;
  random: Random;
}

const DEFAULT_SERVICE = {
  name: 'custom-app',
  version: '1.0.0',
  operation: 'process event',
  index: 'logs-custom.events-default',
} as const;
const DEFAULT_LEVEL: LogLevel = 'info';
/** Levels at which the event counts as a failed operation. */
const FAILURE_LEVELS: readonly LogLevel[] = ['error', 'fatal'];

/** The message of an event nobody wrote one for: its fields as `key=value` pairs. */
export const formatLogfmt = (fields: Readonly<Record<string, FieldValue>>): string =>
  Object.entries(fields)
    .map(([name, value]) => {
      const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
      return `${name}=${/[\s"=]/.test(text) ? JSON.stringify(text) : text}`;
    })
    .join(' ');

/**
 * Creates the application a standalone fields file describes: one service that handles
 * events, and for each of them writes a log record, ends a span, measures the duration and
 * indexes a document. All four carry the event's custom fields and nothing else beyond what
 * identifies the service, so what arrives in a stream is what the file says.
 */
export const createSchemaApplication = ({
  spec,
  fields,
  eventsPerInterval,
  intervalMs,
  random,
}: SchemaApplicationOptions): TelemetryApplication => {
  const { name: service, version, operation, index } = { ...DEFAULT_SERVICE, ...spec.service };

  const environments = ENVIRONMENTS.map(({ name: environment, share }) => {
    const resource: ServiceResource = applyFieldsToResource(fields, {
      key: `${environment}/${service}`,
      attributes: toKeyValues({
        'service.name': service,
        'service.version': version,
        'deployment.environment.name': environment,
      }),
    });
    return {
      environment,
      resource,
      eventsPerTick: Math.max(1, Math.round(eventsPerInterval * share)),
      measure: createServiceMeasurer([service], random),
    };
  });

  const runEnvironment = (
    { environment, resource, eventsPerTick, measure }: (typeof environments)[number],
    windowStart: number
  ): IntervalTelemetry => {
    const resourceFields = fromKeyValues(resource.attributes);
    const logs: MappedLog[] = [];
    const documents: BusinessDocument[] = [];

    const requests = spreadOverInterval(eventsPerTick, windowStart, intervalMs, random).map(
      (startMs) => {
        const roll = fields.roll(startMs);
        const resolve = (signal: 'logs' | 'traces' | 'metrics' | 'docs') =>
          fields.resolve(roll, resourceFields, signal);
        const traceId = randomHex(16, random);
        const spanId = randomHex(8, random);
        const durationMs = Number((5 + random() * 195).toFixed(3));
        const endMs = startMs + durationMs;

        const traced = resolve('traces');
        const span: SimulatedSpan = fields.tag(
          {
            spanId,
            service,
            name: operation,
            kind: 'internal',
            startMs,
            durationMs,
            failed: FAILURE_LEVELS.includes(traced.level ?? DEFAULT_LEVEL),
            attributes: traced.attributes,
            dimensions: Object.fromEntries(
              Object.entries(resolve('metrics').attributes).filter(
                (entry): entry is [string, string | number | boolean] => isDimensionValue(entry[1])
              )
            ),
          },
          traced.caseName
        );

        const logged = resolve('logs');
        logs.push(
          fields.tag(
            {
              resourceKey: resource.key,
              resourceAttributes: resource.attributes,
              scopeName: service,
              record: {
                timeUnixNano: toUnixNano(endMs),
                observedTimeUnixNano: toUnixNano(endMs),
                ...toSeverity(logged.level ?? DEFAULT_LEVEL),
                body: { stringValue: logged.body ?? formatLogfmt(logged.attributes) },
                attributes: toKeyValues(logged.attributes),
                traceId,
                spanId,
              },
            },
            logged.caseName
          )
        );

        const written = resolve('docs');
        documents.push(
          fields.tag(
            {
              '@timestamp': new Date(endMs).toISOString(),
              message: written.body ?? formatLogfmt(written.attributes),
              'log.level': written.level ?? DEFAULT_LEVEL,
              'service.name': service,
              'service.version': version,
              'service.environment': environment,
              'trace.id': traceId,
              ...fields.resourceValues(resource.key),
              ...written.attributes,
            },
            written.caseName
          )
        );

        return { traceId, spans: [span] };
      }
    );

    return {
      logs,
      requests,
      measurements: measure(requests),
      documents,
      resources: { get: () => resource },
    };
  };

  return {
    entryService: service,
    bulkIndex: index,
    runInterval: (windowStart) =>
      environments.map((environment) => runEnvironment(environment, windowStart)),
  };
};
