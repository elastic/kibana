/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MappedLog } from '../otlp/logs';
import { fromKeyValues, toKeyValues, toUnixNano } from '../otlp/values';
import { createSeededRandom } from '../random';
import type { SimulatedSpan } from '../simulation/request_simulator';
import { applyFieldsToDocument, applyFieldsToLog, applyFieldsToRequest } from './apply';
import { createFieldsEngine } from './engine';
import type { FieldsSpec } from './spec';

const SPEC: FieldsSpec = {
  fields: [
    { name: 'tier', values: ['pro'] },
    { name: 'client.ip', type: 'ip' },
    { name: 'http.response.status_code', value: 200 },
    { name: 'region', scope: 'resource', value: 'eu' },
  ],
  cases: [
    {
      name: 'declined',
      weight: 1,
      when: { 'service.name': 'payment' },
      set: { tier: 'vip' },
      body: 'declined for {{tier}} in {{region}}',
      level: 'error',
    },
  ],
};

const createEngine = () => createFieldsEngine(SPEC, createSeededRandom(2));

const createLog = (service: string): MappedLog => ({
  resourceKey: `production/${service}/pod-1`,
  resourceAttributes: toKeyValues({ 'service.name': service }),
  scopeName: service,
  record: {
    timeUnixNano: toUnixNano(1_800_000_000_000),
    observedTimeUnixNano: toUnixNano(1_800_000_000_000),
    severityNumber: 9,
    severityText: 'INFO',
    body: { stringValue: 'charged card' },
    attributes: toKeyValues({ 'http.response.status_code': 500, 'http.route': '/pay' }),
  },
});

const createSpan = (service: string): SimulatedSpan => ({
  spanId: service,
  service,
  name: `POST /${service}`,
  kind: 'server',
  startMs: 0,
  durationMs: 5,
  failed: false,
  attributes: { 'http.route': `/${service}` },
});

describe('applyFieldsToLog', () => {
  it('adds fields as attributes of the record and of its resource, replacing same-named ones', () => {
    const engine = createEngine();
    const log = applyFieldsToLog(engine, createLog('cart'));

    expect(fromKeyValues(log.resourceAttributes)).toEqual({ 'service.name': 'cart', region: 'eu' });
    expect(fromKeyValues(log.record.attributes)).toEqual({
      'http.route': '/pay',
      tier: 'pro',
      'client.ip': expect.any(String),
      'http.response.status_code': 200,
    });
    expect(log.record.body.stringValue).toBe('charged card');
    expect(log.record.severityText).toBe('INFO');
    expect(engine.caseOf(log)).toBeUndefined();
  });

  it('lets a matching case rewrite the message and the level', () => {
    const engine = createEngine();
    const log = applyFieldsToLog(engine, createLog('payment'));

    expect(log.record).toMatchObject({
      body: { stringValue: 'declined for vip in eu' },
      severityText: 'ERROR',
      severityNumber: 17,
    });
    expect(fromKeyValues(log.record.attributes).tier).toBe('vip');
    expect(engine.caseOf(log)).toBe('declined');
  });
});

describe('applyFieldsToRequest', () => {
  it('gives every span of the trace the same values, and each its own case', () => {
    const engine = createEngine();
    const { spans } = applyFieldsToRequest(
      engine,
      { traceId: 'abc', spans: [createSpan('cart'), createSpan('payment')] },
      engine.roll(0),
      (service) => ({ key: service, attributes: toKeyValues({ 'service.name': service }) })
    );
    const [cart, payment] = spans;

    expect(cart.attributes).toMatchObject({ 'http.route': '/cart', tier: 'pro' });
    expect(payment.attributes).toMatchObject({ 'http.route': '/payment', tier: 'vip' });
    expect(payment.attributes['client.ip']).toBe(cart.attributes['client.ip']);
    expect(engine.caseOf(cart)).toBeUndefined();
    expect(engine.caseOf(payment)).toBe('declined');
  });

  it('keeps the fields that suit metrics as dimensions', () => {
    const engine = createEngine();
    const { spans } = applyFieldsToRequest(
      engine,
      { spans: [createSpan('payment')] },
      engine.roll(0),
      (service) => ({ key: service, attributes: toKeyValues({ 'service.name': service }) })
    );

    expect(spans[0].dimensions).toEqual({ tier: 'vip', 'http.response.status_code': 200 });
  });
});

describe('applyFieldsToDocument', () => {
  it('writes fields, resource fields, message and level into the document', () => {
    const engine = createEngine();
    const document = applyFieldsToDocument(
      engine,
      { message: 'order paid', 'service.name': 'payment', 'order.id': 'ord-1' },
      engine.roll(0),
      'production/payment'
    );

    expect(document).toEqual({
      message: 'declined for vip in eu',
      'log.level': 'error',
      'service.name': 'payment',
      'order.id': 'ord-1',
      region: 'eu',
      tier: 'vip',
      'client.ip': expect.any(String),
      'http.response.status_code': 200,
    });
    expect(engine.caseOf(document)).toBe('declined');
  });
});
