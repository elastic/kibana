/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MappedLog } from '../otlp/logs';
import { toSeverity } from '../otlp/logs';
import { toKeyValues, toUnixNano } from '../otlp/values';
import type { Random } from '../random';
import { pickOne } from '../random';
import type { ServiceNode, TrafficScenario } from '../scenarios';
import type { LogLine, LogLineFields } from './log_formats';
import { describeError, formatLogLine } from './log_formats';
import type { SimulatedRequest, SimulatedSpan } from './request_simulator';
import type { ServiceResource } from './service_resources';

/** A request slower than this is worth a warning to the service that handled it. */
const SLOW_REQUEST_MS = 60;
/** Share of database calls a service logs; the rest pass without a line, as with sampling. */
const DATABASE_LOG_SHARE = 0.5;

/**
 * Turns a line a service logged into the record its OpenTelemetry log bridge exports: the
 * formatted line as the body, the structured fields as attributes, and the active span.
 */
export const toLogRecord = (
  service: ServiceNode,
  { key, attributes }: ServiceResource,
  line: LogLine
): MappedLog => {
  const { timeMs, level, fields, traceId, spanId, error } = line;
  const timeUnixNano = toUnixNano(timeMs);
  return {
    resourceKey: key,
    resourceAttributes: attributes,
    scopeName: service.name,
    record: {
      timeUnixNano,
      observedTimeUnixNano: timeUnixNano,
      ...toSeverity(level),
      body: { stringValue: formatLogLine(service, line) },
      attributes: toKeyValues({
        ...fields,
        ...(error
          ? {
              'exception.type': error.type,
              'exception.message': error.message,
              ...(error.stacktrace ? { 'exception.stacktrace': error.stacktrace } : {}),
            }
          : {}),
      }),
      ...(traceId && spanId ? { traceId, spanId } : {}),
    },
  };
};

/** The attributes of a span that are plain values, which is what a log line can carry. */
const toLineFields = ({ attributes, durationMs }: SimulatedSpan): LogLineFields => ({
  ...Object.fromEntries(
    Object.entries(attributes).filter(
      (entry): entry is [string, string | number | boolean] => typeof entry[1] !== 'object'
    )
  ),
  duration_ms: durationMs,
});

export interface RequestLoggerOptions {
  scenario: TrafficScenario;
  /** Who reports the logs of each service. */
  getResource: (service: string) => ServiceResource;
  random: Random;
}

export type RequestLogger = (request: Pick<SimulatedRequest, 'traceId' | 'spans'>) => MappedLog[];

/**
 * Creates the function that writes what the services log while they answer one request. The
 * lines are written from the request's own spans, so each one names the span it was logged
 * in: a service reports the request it handled (or why it could not), warns about a slow
 * request and a failed call, and mentions some of its database and queue operations.
 */
export const createRequestLogger = ({
  scenario,
  getResource,
  random,
}: RequestLoggerOptions): RequestLogger => {
  const servicesByName = new Map(
    scenario.serviceGraph.services.map((service) => [service.name, service])
  );

  /** What one span makes its service log, as lines of that service. */
  const describeSpan = (
    service: ServiceNode,
    span: SimulatedSpan,
    failedDownstream: boolean
  ): Array<Omit<LogLine, 'traceId' | 'spanId'>> => {
    const { kind, name, startMs, durationMs, failed, attributes } = span;
    const endMs = startMs + durationMs;
    const fields = toLineFields(span);

    if (kind === 'server' || kind === 'consumer') {
      if (failed) {
        const message = pickOne(service.messages.error, random);
        return [
          {
            timeMs: endMs,
            level: 'error',
            message,
            fields,
            // Only the service where it went wrong has an exception to show; its callers
            // report that the call failed.
            ...(failedDownstream ? {} : { error: describeError(service, message) }),
          },
        ];
      }
      return [
        ...(durationMs > SLOW_REQUEST_MS
          ? [
              {
                timeMs: endMs,
                level: 'warn' as const,
                message: `Slow request: ${name} took ${Math.round(durationMs)}ms`,
                fields,
              },
            ]
          : []),
        {
          timeMs: endMs,
          level: 'info',
          message: pickOne(service.messages.success, random),
          fields,
        },
      ];
    }

    if (kind === 'producer') {
      return [
        {
          timeMs: endMs,
          level: 'debug',
          message: `Published message to ${attributes['messaging.destination.name']}`,
          fields,
        },
      ];
    }

    if (attributes['db.system.name'] !== undefined) {
      return random() < DATABASE_LOG_SHARE
        ? [
            {
              timeMs: endMs,
              level: 'debug',
              message: `${attributes['db.operation.name']} on ${attributes['db.system.name']} completed`,
              fields,
            },
          ]
        : [];
    }

    return failed
      ? [
          {
            timeMs: endMs,
            level: 'warn',
            message: `Call to ${attributes['server.address']} failed: ${
              attributes['rpc.system'] === undefined ? 'HTTP 500' : 'rpc error: code = Internal'
            }`,
            fields,
          },
        ]
      : [];
  };

  return ({ traceId, spans }) => {
    const parentsOfFailures = new Set(
      spans.filter(({ failed }) => failed).map(({ parentSpanId }) => parentSpanId)
    );
    return spans
      .flatMap((span) => {
        const service = servicesByName.get(span.service);
        if (!service) {
          return [];
        }
        const resource = getResource(service.name);
        return describeSpan(service, span, parentsOfFailures.has(span.spanId)).map((line) =>
          toLogRecord(service, resource, { ...line, traceId, spanId: span.spanId })
        );
      })
      .sort((a, b) => (BigInt(a.record.timeUnixNano) < BigInt(b.record.timeUnixNano) ? -1 : 1));
  };
};
