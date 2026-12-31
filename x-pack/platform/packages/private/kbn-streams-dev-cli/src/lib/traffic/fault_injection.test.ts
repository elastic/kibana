/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  UNPARSEABLE_TIMESTAMP,
  injectUnindexableDocuments,
  injectUnindexableRecords,
  isUnindexable,
  isUnindexableDocument,
} from './fault_injection';
import type { MappedLog } from './otlp/logs';
import { createSeededRandom } from './random';

const createLogs = (count: number): MappedLog[] =>
  Array.from({ length: count }, (_, index) => ({
    resourceKey: 'production/payment/pod',
    resourceAttributes: [],
    scopeName: 'payment',
    record: {
      timeUnixNano: String(index),
      observedTimeUnixNano: String(index),
      severityNumber: 9,
      severityText: 'INFO',
      body: { stringValue: 'ok' },
      attributes: [{ key: 'http.response.status_code', value: { intValue: '200' } }],
    },
  }));

describe('injectUnindexableRecords', () => {
  it('leaves every record alone at rate 0', () => {
    const logs = createLogs(10);

    expect(injectUnindexableRecords(logs, 0, createSeededRandom(1))).toBe(logs);
  });

  it('breaks every record at rate 1, keeping its other attributes', () => {
    const logs = injectUnindexableRecords(createLogs(10), 1, createSeededRandom(1));

    expect(logs.every(isUnindexable)).toBe(true);
    expect(logs.every(({ record }) => record.attributes.length === 2)).toBe(true);
  });

  it('breaks about the requested share', () => {
    const logs = injectUnindexableRecords(createLogs(1000), 0.1, createSeededRandom(1));
    const injected = logs.filter(isUnindexable).length;

    expect(injected).toBeGreaterThan(60);
    expect(injected).toBeLessThan(140);
  });

  it('does not modify the records it was given', () => {
    const logs = createLogs(5);

    injectUnindexableRecords(logs, 1, createSeededRandom(1));

    expect(logs.some(isUnindexable)).toBe(false);
  });
});

describe('injectUnindexableDocuments', () => {
  const documents = Array.from({ length: 200 }, (_, index) => ({
    '@timestamp': '2026-12-15T10:00:00.000Z',
    'order.id': `ord-${index}`,
  }));

  it('leaves every document alone at rate 0', () => {
    expect(injectUnindexableDocuments(documents, 0, createSeededRandom(1))).toBe(documents);
  });

  it('gives about the requested share a timestamp Elasticsearch cannot parse', () => {
    const injected = injectUnindexableDocuments(documents, 0.25, createSeededRandom(1));
    const broken = injected.filter(isUnindexableDocument);

    expect(broken.length).toBeGreaterThan(30);
    expect(broken.length).toBeLessThan(70);
    expect(broken[0]).toMatchObject({ '@timestamp': UNPARSEABLE_TIMESTAMP });
    expect(documents.some(isUnindexableDocument)).toBe(false);
  });
});
