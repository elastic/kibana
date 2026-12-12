/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UnitPreviewRecord, UnitPreviewSignal } from '@kbn/streams-plugin/common';
import type { SampleDocument } from '@kbn/streams-schema';

// Turns a sampled record, or what `simulate` returns for it, into one table row. Either is one
// OTLP JSON item in its own resource and scope. Each column is named by the canonical OTTL path of its field, by the rules of the
// pipeline preview decision (section 4), so the columns are the paths `simulate` reports:
//
// - the underlying OTLP field, not an alias: `log.time_unix_nano`, not `log.time`;
// - a map becomes its leaves: `log.attributes["user"]["name"]`;
// - a dot is part of the key: `log.attributes["http.status"]`;
// - a document keeps its fields in the body map: `log.body["order.status"]`;
// - the events and links of a span are not columns: `span.events` and `span.links` are counts.
//
// The record is only read. It goes back to `simulate` as it came.

/** The signals whose records become rows. Metrics are not shown yet. */
export type FlattenableSignal = Exclude<UnitPreviewSignal, 'metrics'>;

/** One table row: OTTL path to value. */
export type FlatRecord = SampleDocument;

/** The columns that hold the number of events and links of a span. */
export const SPAN_EVENTS_COLUMN = 'span.events';
export const SPAN_LINKS_COLUMN = 'span.links';

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const firstObject = (value: unknown): Record<string, unknown> | undefined =>
  Array.isArray(value) && isObject(value[0]) ? value[0] : undefined;

/** `["key"]`, as OTTL indexes a map. */
const keyed = (path: string, key: string): string =>
  `${path}["${key.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;

// OTLP JSON writes a 64-bit integer as a string. It is shown as a number when a number can hold
// it, and is left as the string otherwise.
const decodeInt = (value: unknown): unknown => {
  if (typeof value !== 'string') {
    return value;
  }
  const parsed = Number(value);
  return value.trim() !== '' && Number.isSafeInteger(parsed) ? parsed : value;
};

const keyValues = (value: unknown): Array<{ key: string; value: unknown }> =>
  Array.isArray(value)
    ? value.flatMap((item) =>
        isObject(item) && typeof item.key === 'string' ? [{ key: item.key, value: item.value }] : []
      )
    : [];

/** An AnyValue as a plain value, for a cell that holds a whole value: a scalar or an array. */
const decodeAnyValue = (anyValue: unknown): unknown => {
  if (!isObject(anyValue)) {
    return null;
  }
  if ('stringValue' in anyValue) {
    return anyValue.stringValue;
  }
  if ('boolValue' in anyValue) {
    return anyValue.boolValue;
  }
  if ('intValue' in anyValue) {
    return decodeInt(anyValue.intValue);
  }
  if ('doubleValue' in anyValue) {
    return anyValue.doubleValue;
  }
  if ('bytesValue' in anyValue) {
    return anyValue.bytesValue;
  }
  if (isObject(anyValue.arrayValue)) {
    const { values } = anyValue.arrayValue;
    return Array.isArray(values) ? values.map(decodeAnyValue) : [];
  }
  if (isObject(anyValue.kvlistValue)) {
    return Object.fromEntries(
      keyValues(anyValue.kvlistValue.values).map(({ key, value }) => [key, decodeAnyValue(value)])
    );
  }
  return null;
};

/** Puts a decoded value in a cell. A cell holds a scalar, an array or an empty map. */
const setCell = (row: FlatRecord, path: string, value: unknown): void => {
  if (value === undefined) {
    return;
  }
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    Array.isArray(value)
  ) {
    row[path] = value;
    return;
  }
  // A map is written as its leaves, so the only map left to put in a cell is an empty one.
  row[path] = isObject(value) && Object.keys(value).length === 0 ? {} : JSON.stringify(value);
};

/** Writes an AnyValue at `path`: a map as its leaves, anything else as one value. */
const writeAnyValue = (row: FlatRecord, path: string, anyValue: unknown): void => {
  if (isObject(anyValue) && isObject(anyValue.kvlistValue)) {
    const entries = keyValues(anyValue.kvlistValue.values);
    if (entries.length > 0) {
      entries.forEach(({ key, value }) => writeAnyValue(row, keyed(path, key), value));
      return;
    }
  }
  setCell(row, path, decodeAnyValue(anyValue));
};

const writeAttributes = (row: FlatRecord, path: string, attributes: unknown): void =>
  keyValues(attributes).forEach(({ key, value }) => writeAnyValue(row, keyed(path, key), value));

type FieldDecoder = (value: unknown) => unknown;
const asIs: FieldDecoder = (value) => value;

/** Copies the listed fields of an OTLP JSON object, when present, under their OTTL names. */
const writeFields = (
  row: FlatRecord,
  prefix: string,
  item: Record<string, unknown>,
  fields: ReadonlyArray<readonly [jsonName: string, ottlName: string, decode?: FieldDecoder]>
): void => {
  for (const [jsonName, ottlName, decode = asIs] of fields) {
    setCell(row, `${prefix}.${ottlName}`, decode(item[jsonName]));
  }
};

const writeResourceAndScope = (row: FlatRecord, resource: unknown, scope: unknown): void => {
  if (isObject(resource)) {
    writeAttributes(row, 'resource.attributes', resource.attributes);
    writeFields(row, 'resource', resource, [
      ['droppedAttributesCount', 'dropped_attributes_count'],
    ]);
  }
  if (isObject(scope)) {
    writeFields(row, 'instrumentation_scope', scope, [
      ['name', 'name'],
      ['version', 'version'],
      ['droppedAttributesCount', 'dropped_attributes_count'],
    ]);
    writeAttributes(row, 'instrumentation_scope.attributes', scope.attributes);
  }
};

const flattenLog = (otlp: Record<string, unknown>): FlatRecord => {
  const row: FlatRecord = {};
  const resourceLogs = firstObject(otlp.resourceLogs);
  const scopeLogs = firstObject(resourceLogs?.scopeLogs);
  const log = firstObject(scopeLogs?.logRecords);

  if (log) {
    writeFields(row, 'log', log, [
      ['timeUnixNano', 'time_unix_nano'],
      ['observedTimeUnixNano', 'observed_time_unix_nano'],
      ['severityNumber', 'severity_number'],
      ['severityText', 'severity_text'],
      ['eventName', 'event_name'],
      ['traceId', 'trace_id'],
      ['spanId', 'span_id'],
      ['flags', 'flags'],
      ['droppedAttributesCount', 'dropped_attributes_count'],
    ]);
    if (log.body !== undefined) {
      writeAnyValue(row, 'log.body', log.body);
    }
    writeAttributes(row, 'log.attributes', log.attributes);
  }
  writeResourceAndScope(row, resourceLogs?.resource, scopeLogs?.scope);
  return row;
};

const count = (value: unknown): number => (Array.isArray(value) ? value.length : 0);

const flattenSpan = (otlp: Record<string, unknown>): FlatRecord => {
  const row: FlatRecord = {};
  const resourceSpans = firstObject(otlp.resourceSpans);
  const scopeSpans = firstObject(resourceSpans?.scopeSpans);
  const span = firstObject(scopeSpans?.spans);

  if (span) {
    writeFields(row, 'span', span, [
      ['name', 'name'],
      ['kind', 'kind'],
      ['traceId', 'trace_id'],
      ['spanId', 'span_id'],
      ['parentSpanId', 'parent_span_id'],
      ['traceState', 'trace_state'],
      ['flags', 'flags'],
      ['startTimeUnixNano', 'start_time_unix_nano'],
      ['endTimeUnixNano', 'end_time_unix_nano'],
      ['droppedAttributesCount', 'dropped_attributes_count'],
      ['droppedEventsCount', 'dropped_events_count'],
      ['droppedLinksCount', 'dropped_links_count'],
    ]);
    if (isObject(span.status)) {
      writeFields(row, 'span.status', span.status, [
        ['code', 'code'],
        ['message', 'message'],
      ]);
    }
    writeAttributes(row, 'span.attributes', span.attributes);
    // How many, not what: the content of events and links is not a column.
    row[SPAN_EVENTS_COLUMN] = count(span.events);
    row[SPAN_LINKS_COLUMN] = count(span.links);
  }
  writeResourceAndScope(row, resourceSpans?.resource, scopeSpans?.scope);
  return row;
};

/**
 * The row of one OTLP item: the `otlp` of a sampled record, or an item of the `output` of a
 * simulated one. The item is not changed, and the row shares nothing with it. The answers of the
 * service are not checked on the way, so an item that is not an object gives an empty row.
 */
export const flattenOtlpItem = (otlp: unknown, signal: FlattenableSignal): FlatRecord => {
  if (!isObject(otlp)) {
    return {};
  }
  return signal === 'traces' ? flattenSpan(otlp) : flattenLog(otlp);
};

/** The row of one sampled record. A record that is not an object gives an empty row. */
export const flattenSampledRecord = (
  record: UnitPreviewRecord,
  signal: FlattenableSignal
): FlatRecord => flattenOtlpItem(isObject(record) ? record.otlp : undefined, signal);

const LEADING_COLUMNS: Record<FlattenableSignal, readonly string[]> = {
  logs: ['log.time_unix_nano', 'log.severity_text', 'log.body'],
  docs: ['log.time_unix_nano', 'log.body'],
  traces: [
    'span.start_time_unix_nano',
    'span.name',
    'span.kind',
    'span.status.code',
    'span.end_time_unix_nano',
    SPAN_EVENTS_COLUMN,
    SPAN_LINKS_COLUMN,
  ],
};

/**
 * The columns the table shows first, for its `columnOrderHint`: the time and the body of a log
 * or a document, with the fields of a body map after `log.body`, or the name, kind and status of
 * a span. The table orders the other columns by name.
 */
export const defaultColumnOrder = (
  signal: FlattenableSignal,
  rows: readonly FlatRecord[]
): string[] => {
  const columns = new Set(rows.flatMap((row) => Object.keys(row)));
  return LEADING_COLUMNS[signal].flatMap((leading) => [
    ...(columns.has(leading) ? [leading] : []),
    ...(leading === 'log.body'
      ? [...columns].filter((column) => column.startsWith('log.body[')).sort()
      : []),
  ]);
};

const typeOfValue = (value: unknown): string | undefined => {
  switch (typeof value) {
    case 'string':
      return 'string';
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    default:
      return undefined;
  }
};

/**
 * The type of each column, for the icons of the table header. A `*_unix_nano` column is a date.
 * Any other column has the type of its values when they agree, and none when they do not or when
 * they are arrays.
 */
export const inferFieldTypes = (
  rows: readonly FlatRecord[]
): Array<{ name: string; type: string }> => {
  const types = new Map<string, string | undefined>();
  for (const row of rows) {
    for (const [column, value] of Object.entries(row)) {
      if (value === null || value === undefined) {
        continue;
      }
      const type = column.endsWith('_unix_nano') ? 'date' : typeOfValue(value);
      types.set(column, types.has(column) && types.get(column) !== type ? undefined : type);
    }
  }
  return [...types].flatMap(([name, type]) => (type ? [{ name, type }] : []));
};
