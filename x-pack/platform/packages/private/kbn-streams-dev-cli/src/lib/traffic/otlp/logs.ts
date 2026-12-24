/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OtlpKeyValue, OtlpResource } from './values';

/** The OTLP/HTTP JSON encoding of a logs export request (only the parts this CLI sets). */
export interface OtlpLogsRequest {
  resourceLogs: OtlpResourceLogs[];
}

export interface OtlpResourceLogs {
  resource: OtlpResource;
  scopeLogs: Array<{ scope: { name: string }; logRecords: OtlpLogRecord[] }>;
}

export interface OtlpLogRecord {
  timeUnixNano: string;
  observedTimeUnixNano: string;
  severityNumber: number;
  severityText: string;
  body: { stringValue: string };
  attributes: OtlpKeyValue[];
  /** The span the record was written in, when the logging library knows it. */
  traceId?: string;
  spanId?: string;
}

/** A record ready to be grouped into a request: which emitter it came from, and its content. */
export interface MappedLog {
  /** Stable identity of the emitting resource, used to group records per request. */
  resourceKey: string;
  resourceAttributes: OtlpKeyValue[];
  scopeName: string;
  record: OtlpLogRecord;
}

/** OpenTelemetry severity numbers: the lowest of each level's range of four. */
const SEVERITY_NUMBERS: Readonly<Record<string, number>> = {
  trace: 1,
  debug: 5,
  info: 9,
  warn: 13,
  warning: 13,
  error: 17,
  fatal: 21,
  critical: 21,
};
const DEFAULT_SEVERITY = 'info';

/** The severity fields of a log record for a level such as `warn`. */
export const toSeverity = (
  level: string
): Pick<OtlpLogRecord, 'severityNumber' | 'severityText'> => {
  const normalized = level.toLowerCase();
  return {
    severityNumber: SEVERITY_NUMBERS[normalized] ?? SEVERITY_NUMBERS[DEFAULT_SEVERITY],
    severityText: normalized.toUpperCase(),
  };
};

/** Groups records by emitting resource into one export request, as a collector's batcher would. */
export const buildOtlpLogsRequest = (logs: MappedLog[]): OtlpLogsRequest => {
  const byResource = new Map<string, OtlpResourceLogs>();
  for (const { resourceKey, resourceAttributes, scopeName, record } of logs) {
    let resourceLogs = byResource.get(resourceKey);
    if (!resourceLogs) {
      resourceLogs = {
        resource: { attributes: resourceAttributes },
        scopeLogs: [{ scope: { name: scopeName }, logRecords: [] }],
      };
      byResource.set(resourceKey, resourceLogs);
    }
    resourceLogs.scopeLogs[0].logRecords.push(record);
  }
  return { resourceLogs: [...byResource.values()] };
};
