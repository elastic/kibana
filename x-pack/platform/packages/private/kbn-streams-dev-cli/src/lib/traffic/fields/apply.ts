/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BusinessDocument } from '../bulk/business_events';
import type { MappedLog } from '../otlp/logs';
import { toSeverity } from '../otlp/logs';
import { fromKeyValues, fromUnixNano, withAttributes } from '../otlp/values';
import type { SimulatedRequest, SimulatedSpan } from '../simulation/request_simulator';
import { isDimensionValue } from '../simulation/service_measurements';
import type { ServiceResource } from '../simulation/service_resources';
import type { FieldRoll, FieldsEngine } from './engine';

/** Adds the resource fields of an emitter to its resource. */
export const applyFieldsToResource = (
  engine: FieldsEngine,
  { key, attributes }: ServiceResource
): ServiceResource => ({
  key,
  attributes: withAttributes(attributes, engine.resourceValues(key)),
});

/**
 * Adds custom fields to a log record, as attributes of the record and of its resource, and
 * lets them replace its message and level.
 */
export const applyFieldsToLog = (
  engine: FieldsEngine,
  log: MappedLog,
  roll: FieldRoll = engine.roll(fromUnixNano(log.record.timeUnixNano))
): MappedLog => {
  const { record } = log;
  const { attributes: resourceAttributes } = applyFieldsToResource(engine, {
    key: log.resourceKey,
    attributes: log.resourceAttributes,
  });
  const { attributes, body, level, caseName } = engine.resolve(
    roll,
    {
      ...fromKeyValues(resourceAttributes),
      ...fromKeyValues(record.attributes),
      'log.level': record.severityText.toLowerCase(),
    },
    'logs'
  );

  return engine.tag(
    {
      ...log,
      resourceAttributes,
      record: {
        ...record,
        ...(level === undefined ? {} : toSeverity(level)),
        ...(body === undefined ? {} : { body: { stringValue: body } }),
        attributes: withAttributes(record.attributes, attributes),
      },
    },
    caseName
  );
};

/** The fields of a span that `when` can test, beside its attributes and its resource's. */
const describeSpan = ({ name, kind }: SimulatedSpan): Record<string, string> => ({
  'span.name': name,
  'span.kind': kind,
});

/**
 * Adds custom fields to the spans of a request. Every span is resolved from the one roll, so
 * a trace carries one set of values, as it would had the entry service put them in baggage;
 * the fields that suit metrics become dimensions of what each service measures.
 */
export const applyFieldsToRequest = <T extends Pick<SimulatedRequest, 'spans'>>(
  engine: FieldsEngine,
  request: T,
  roll: FieldRoll,
  getResource: (service: string) => ServiceResource
): T => ({
  ...request,
  spans: request.spans.map((span) => {
    const context = {
      ...fromKeyValues(getResource(span.service).attributes),
      ...span.attributes,
      ...describeSpan(span),
    };
    const { attributes, caseName } = engine.resolve(roll, context, 'traces');
    const dimensions = Object.fromEntries(
      Object.entries(engine.resolve(roll, context, 'metrics').attributes).filter(
        (entry): entry is [string, string | number | boolean] => isDimensionValue(entry[1])
      )
    );
    return engine.tag(
      { ...span, attributes: { ...span.attributes, ...attributes }, dimensions },
      caseName
    );
  }),
});

/**
 * Adds custom fields to a document. A document has no resource, so the fields of its
 * emitter's resource are written into it like any other field.
 */
export const applyFieldsToDocument = (
  engine: FieldsEngine,
  document: BusinessDocument,
  roll: FieldRoll,
  resourceKey: string
): BusinessDocument => {
  const resourceValues = engine.resourceValues(resourceKey);
  const { attributes, body, level, caseName } = engine.resolve(
    roll,
    { ...document, ...resourceValues },
    'docs'
  );
  return engine.tag(
    {
      ...document,
      ...resourceValues,
      ...attributes,
      ...(body === undefined ? {} : { message: body }),
      ...(level === undefined ? {} : { 'log.level': level }),
    },
    caseName
  );
};
