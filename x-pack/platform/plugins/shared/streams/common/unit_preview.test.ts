/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  UNIT_PREVIEW_MAX_DEPTH,
  UNIT_PREVIEW_RECORD_MAX_DEPTH,
  UNIT_PREVIEW_SAMPLE_MAX_LIMIT,
  UNIT_PREVIEW_SIMULATE_MAX_RECORDS,
  unitPreviewSampleRequestSchema,
  unitPreviewSimulateRequestSchema,
} from './unit_preview';

const unit = {
  sources: [{ id: 'app', type: 'otlp', supported_telemetry: ['logs'] }],
  destinations: [{ id: 'debug-out', type: 'debug', supported_telemetry: ['logs'] }],
  pipelines: [],
};

const sampleRequest = { unit, node: { pipeline: 'main' }, signal: 'logs' };

const record = (id: string) => ({
  id,
  otlp: {
    resourceLogs: [
      {
        resource: { attributes: [{ key: 'service.name', value: { stringValue: 'checkout' } }] },
        scopeLogs: [
          {
            scope: {},
            logRecords: [
              {
                timeUnixNano: '1544712660300000000',
                body: { stringValue: 'paid' },
                attributes: [{ key: 'http.status', value: { intValue: '200' } }],
                droppedAttributesCount: 0,
                traceId: null,
              },
            ],
          },
        ],
      },
    ],
  },
});

const simulateRequest = { ...sampleRequest, records: [record('0-18342-3')] };

/** A value with `depth` nested objects and arrays, built from JSON as a request body is. */
const nested = (depth: number): unknown => {
  const isObject = (level: number) => level % 2 === 0;
  const levels = Array.from({ length: depth }, (_, level) => level);
  const open = levels.map((level) => (isObject(level) ? '{"a":' : '[')).join('');
  const close = levels
    .reverse()
    .map((level) => (isObject(level) ? '}' : ']'))
    .join('');

  return JSON.parse(`${open}1${close}`);
};

const acceptsSample = (request: unknown) =>
  unitPreviewSampleRequestSchema.safeParse(request).success;
const acceptsSimulate = (request: unknown) =>
  unitPreviewSimulateRequestSchema.safeParse(request).success;

describe('unitPreviewSampleRequestSchema', () => {
  it('accepts a pipeline node, and a route node with a limit and a cursor', () => {
    expect(acceptsSample(sampleRequest)).toBe(true);
    expect(
      acceptsSample({
        ...sampleRequest,
        node: { pipeline: 'main', route: 0 },
        limit: 100,
        cursor: 'opaque',
      })
    ).toBe(true);
  });

  it.each(['logs', 'docs', 'metrics', 'traces'])('accepts the %s signal', (signal) => {
    expect(acceptsSample({ ...sampleRequest, signal })).toBe(true);
  });

  it.each(['profiles', 'events', undefined, ['logs']])('rejects the signal %p', (signal) => {
    expect(acceptsSample({ ...sampleRequest, signal })).toBe(false);
  });

  it(`accepts a limit from 1 to ${UNIT_PREVIEW_SAMPLE_MAX_LIMIT}`, () => {
    expect(UNIT_PREVIEW_SAMPLE_MAX_LIMIT).toBe(500);
    expect(acceptsSample({ ...sampleRequest, limit: 1 })).toBe(true);
    expect(acceptsSample({ ...sampleRequest, limit: 500 })).toBe(true);
    expect(acceptsSample({ ...sampleRequest, limit: 0 })).toBe(false);
    expect(acceptsSample({ ...sampleRequest, limit: 501 })).toBe(false);
    expect(acceptsSample({ ...sampleRequest, limit: 1.5 })).toBe(false);
    expect(acceptsSample({ ...sampleRequest, limit: '100' })).toBe(false);
  });

  it('bounds the cursor', () => {
    expect(acceptsSample({ ...sampleRequest, cursor: 'c'.repeat(8192) })).toBe(true);
    expect(acceptsSample({ ...sampleRequest, cursor: 'c'.repeat(8193) })).toBe(false);
    expect(acceptsSample({ ...sampleRequest, cursor: '' })).toBe(false);
  });

  it('addresses the node by a pipeline id and an optional route position', () => {
    const withNode = (node: unknown) => acceptsSample({ ...sampleRequest, node });

    expect(withNode({ pipeline: 'main', route: 3 })).toBe(true);
    expect(withNode({ pipeline: 'Not An Id' })).toBe(false);
    expect(withNode({ route: 0 })).toBe(false);
    expect(withNode({ pipeline: 'main', route: -1 })).toBe(false);
    expect(withNode({ pipeline: 'main', route: 0.5 })).toBe(false);
    expect(withNode({ pipeline: 'main', processor: 'tag-prod' })).toBe(false);
  });

  it('takes the draft as an object and does not check its content', () => {
    expect(acceptsSample({ ...sampleRequest, unit: { anything: ['goes'] } })).toBe(true);
    expect(acceptsSample({ ...sampleRequest, unit: 'sources: []' })).toBe(false);
    expect(acceptsSample({ ...sampleRequest, unit: [] })).toBe(false);
    expect(acceptsSample({ ...sampleRequest, unit: null })).toBe(false);
    expect(acceptsSample({ node: sampleRequest.node, signal: 'logs' })).toBe(false);
  });

  it(`accepts a draft nested up to ${UNIT_PREVIEW_MAX_DEPTH} levels`, () => {
    expect(UNIT_PREVIEW_MAX_DEPTH).toBe(128);
    expect(acceptsSample({ ...sampleRequest, unit: nested(128) })).toBe(true);
    expect(acceptsSample({ ...sampleRequest, unit: nested(129) })).toBe(false);
    // Deep enough to overflow the stack of a recursive walk.
    expect(acceptsSample({ ...sampleRequest, unit: nested(100000) })).toBe(false);
  });

  it('rejects keys it does not know, including those of the other call and credentials', () => {
    expect(acceptsSample({ ...sampleRequest, unit_yaml: 'sources: []' })).toBe(false);
    expect(acceptsSample({ ...sampleRequest, credentials: [] })).toBe(false);
    expect(acceptsSample({ ...sampleRequest, records: [] })).toBe(false);
    expect(acceptsSample({ ...sampleRequest, output_at: { step: 0 } })).toBe(false);
  });
});

describe('unitPreviewSimulateRequestSchema', () => {
  it('accepts the sampled records, with or without output_at', () => {
    expect(acceptsSimulate(simulateRequest)).toBe(true);
    expect(acceptsSimulate({ ...simulateRequest, output_at: { step: 0 } })).toBe(true);
  });

  it('returns the records as they were posted', () => {
    const records = [record('0-18342-3'), record('0-18342-4')];

    expect(unitPreviewSimulateRequestSchema.parse({ ...sampleRequest, records }).records).toEqual(
      records
    );
  });

  it(`accepts up to ${UNIT_PREVIEW_SIMULATE_MAX_RECORDS} records`, () => {
    const records = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ id: `0-1-${index}`, otlp: {} }));

    expect(UNIT_PREVIEW_SIMULATE_MAX_RECORDS).toBe(1000);
    expect(acceptsSimulate({ ...sampleRequest, records: records(1000) })).toBe(true);
    expect(acceptsSimulate({ ...sampleRequest, records: records(1001) })).toBe(false);
  });

  it('requires records, each with an id and an OTLP object', () => {
    const withRecord = (value: unknown) => acceptsSimulate({ ...sampleRequest, records: [value] });

    expect(acceptsSimulate(sampleRequest)).toBe(false);
    expect(withRecord({ otlp: {} })).toBe(false);
    expect(withRecord({ id: '', otlp: {} })).toBe(false);
    expect(withRecord({ id: 'i'.repeat(257), otlp: {} })).toBe(false);
    expect(withRecord({ id: '0-1-0' })).toBe(false);
    expect(withRecord({ id: '0-1-0', otlp: 'resourceLogs' })).toBe(false);
    expect(withRecord({ id: '0-1-0', otlp: [] })).toBe(false);
  });

  it('keeps a record field it does not know, so the record goes back as it came', () => {
    const records = [{ ...record('0-18342-3'), partition: 3 }];

    expect(unitPreviewSimulateRequestSchema.parse({ ...sampleRequest, records }).records).toEqual(
      records
    );
  });

  it(`accepts records nested up to ${UNIT_PREVIEW_RECORD_MAX_DEPTH} levels, the record included`, () => {
    const withRecord = (value: unknown) => acceptsSimulate({ ...sampleRequest, records: [value] });

    // Higher than the draft's limit: a record comes from the service and has to be accepted back.
    expect(UNIT_PREVIEW_RECORD_MAX_DEPTH).toBe(512);
    expect(withRecord({ id: '0-1-0', otlp: nested(511) })).toBe(true);
    expect(withRecord({ id: '0-1-0', otlp: nested(512) })).toBe(false);
    expect(withRecord({ id: '0-1-0', otlp: {}, extra: nested(512) })).toBe(false);
    expect(withRecord({ id: '0-1-0', otlp: nested(100000) })).toBe(false);
    expect(acceptsSimulate({ ...simulateRequest, unit: nested(129) })).toBe(false);
  });

  it('addresses output_at by a step position', () => {
    const withOutputAt = (value: unknown) =>
      acceptsSimulate({ ...simulateRequest, output_at: value });

    expect(withOutputAt({ step: 4 })).toBe(true);
    expect(withOutputAt({ step: -1 })).toBe(false);
    expect(withOutputAt({ step: 1.5 })).toBe(false);
    expect(withOutputAt({})).toBe(false);
    expect(withOutputAt({ step: 0, processor: 'tag-prod' })).toBe(false);
  });

  it('checks the signal and the node like sample, and rejects the keys of sample', () => {
    expect(acceptsSimulate({ ...simulateRequest, signal: 'profiles' })).toBe(false);
    expect(acceptsSimulate({ ...simulateRequest, node: { pipeline: 'main', route: -1 } })).toBe(
      false
    );
    expect(acceptsSimulate({ ...simulateRequest, limit: 100 })).toBe(false);
    expect(acceptsSimulate({ ...simulateRequest, cursor: 'opaque' })).toBe(false);
  });
});
