/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createRunUnitId,
  rebaseRecordedMetrics,
  type MetricsDocument,
} from './rebase_recorded_metrics';

const document = (timestamp: string, startTimestamp: string | undefined): MetricsDocument => ({
  '@timestamp': timestamp,
  ...(startTimestamp ? { start_timestamp: startTimestamp } : {}),
  resource: { attributes: { 'unit.id': 'default', 'target.id': 'dev' } },
  metrics: { 'streams.destination.bytes': 1098 },
});

const RECORDED_METRICS: MetricsDocument[] = [
  document('2026-12-18T15:20:28.649Z', '2026-12-18T15:19:58.651Z'),
  document('2026-12-18T15:19:58.651Z', '2026-12-18T15:19:28.650Z'),
  document('2026-12-18T15:20:58.700Z', undefined),
];

describe('rebaseRecordedMetrics', () => {
  const anchor = new Date('2030-01-01T00:00:00.000Z');
  const { documents, shiftMs } = rebaseRecordedMetrics({
    documents: RECORDED_METRICS,
    anchor,
    unitId: 'run-1',
  });

  it('puts the newest document on the anchor', () => {
    expect(documents.map((doc) => doc['@timestamp'])).toEqual([
      '2029-12-31T23:59:29.949Z',
      '2029-12-31T23:58:59.951Z',
      '2030-01-01T00:00:00.000Z',
    ]);
  });

  it('keeps the distance between a document and its start timestamp', () => {
    expect(documents.map((doc) => doc.start_timestamp)).toEqual([
      '2029-12-31T23:58:59.951Z',
      '2029-12-31T23:58:29.950Z',
      undefined,
    ]);
  });

  it('applies one shift and reports it', () => {
    expect(shiftMs).toBe(anchor.getTime() - Date.parse('2026-12-18T15:20:58.700Z'));
  });

  it('stamps the unit id and keeps every other field', () => {
    expect(documents[0]).toMatchObject({
      resource: { attributes: { 'unit.id': 'run-1', 'target.id': 'dev' } },
      metrics: { 'streams.destination.bytes': 1098 },
    });
  });

  it('does not change the input', () => {
    expect(RECORDED_METRICS[0]['@timestamp']).toBe('2026-12-18T15:20:28.649Z');
    expect(RECORDED_METRICS[0].resource.attributes['unit.id']).toBe('default');
  });

  it.each([
    { roundShiftToMs: 10_000, newest: '2029-12-31T23:59:58.649Z' },
    { roundShiftToMs: 60_000, newest: '2029-12-31T23:59:28.649Z' },
  ])(
    'rounding the shift to $roundShiftToMs ms keeps the position inside the bucket and lands before the anchor',
    ({ roundShiftToMs, newest }) => {
      const rebased = rebaseRecordedMetrics({
        documents: [document('2026-12-18T15:20:28.649Z', undefined)],
        anchor,
        unitId: 'run-1',
        roundShiftToMs,
      });

      expect(rebased.shiftMs % roundShiftToMs).toBe(0);
      expect(rebased.documents[0]['@timestamp']).toBe(newest);
    }
  );

  it('accepts no documents', () => {
    expect(rebaseRecordedMetrics({ documents: [], anchor, unitId: 'run-1' })).toEqual({
      documents: [],
      shiftMs: 0,
    });
  });

  it('names the document with an unreadable timestamp', () => {
    expect(() =>
      rebaseRecordedMetrics({
        documents: [document('not a date', undefined)],
        anchor,
        unitId: 'run-1',
      })
    ).toThrow('Document 0 has an unreadable @timestamp: not a date');
  });
});

describe('createRunUnitId', () => {
  it.each([
    ['default_unit', 'a1b2', 'default-unit-a1b2'],
    ['Steady Traffic', 'z9', 'steady-traffic-z9'],
  ])('turns %s and %s into a valid id', (name, nonce, expected) => {
    expect(createRunUnitId(name, nonce)).toBe(expected);
  });

  it('rejects a name that cannot form a valid id', () => {
    expect(() => createRunUnitId('---', '')).toThrow('not a valid Streams unit id');
  });
});
