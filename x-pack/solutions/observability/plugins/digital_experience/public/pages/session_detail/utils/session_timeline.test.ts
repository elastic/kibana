/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  emptyWebVitals,
  type SessionPageVisit,
  type SessionTimelineEvent,
} from '../../../../common/sessions';
import { formatOffset, layoutWaterfall, visitIndexAtPercent } from './session_timeline';

const START = '2026-10-20T10:00:00.000Z';
const at = (offsetMs: number) => new Date(Date.parse(START) + offsetMs).toISOString();

const visit = (page: string, startMs: number, durationMs: number): SessionPageVisit => ({
  page,
  url: `https://shop.example.com${page}`,
  startTime: at(startMs),
  endTime: at(startMs + durationMs),
  durationMs,
  clickCount: 0,
  errorCount: 0,
  frustrationCount: 0,
  webVitals: emptyWebVitals(),
  experience: 'good',
  load: null,
  requestCount: 0,
  failedRequestCount: 0,
  transferSize: 0,
});

const event = (
  kind: SessionTimelineEvent['kind'],
  offsetMs: number,
  name: string = kind
): SessionTimelineEvent => ({
  kind,
  name,
  timestamp: at(offsetMs),
  offsetMs,
  page: null,
  detail: null,
  clickCount: null,
  stacktrace: null,
  traceId: null,
  spanId: null,
});

describe('layoutWaterfall', () => {
  it('places each visit proportionally on the session, with a marker per error', () => {
    const layout = layoutWaterfall(
      { startTime: START, durationMs: 20_000 },
      [visit('/', 0, 5_000), visit('/cart', 10_000, 10_000)],
      [event('click', 1_000), event('error', 15_000, 'TypeError')]
    );

    expect(layout.totalMs).toBe(20_000);
    expect(layout.segments).toEqual([
      { index: 0, page: '/', offsetPercent: 0, widthPercent: 25 },
      { index: 1, page: '/cart', offsetPercent: 50, widthPercent: 50 },
    ]);
    expect(layout.errorMarkers).toEqual([
      { offsetPercent: 75, event: expect.objectContaining({ name: 'TypeError' }) },
    ]);
  });

  it('places frustration on its own markers, apart from errors', () => {
    const layout = layoutWaterfall(
      { startTime: START, durationMs: 20_000 },
      [visit('/', 0, 20_000)],
      [event('error', 5_000), event('frustration', 15_000, 'elastic.frustration.rage_click')]
    );

    expect(layout.errorMarkers).toHaveLength(1);
    expect(layout.frustrationMarkers).toEqual([
      { offsetPercent: 75, event: expect.objectContaining({ kind: 'frustration' }) },
    ]);
  });

  it('spans events newer than the summary, so nothing falls off the bar', () => {
    const layout = layoutWaterfall(
      { startTime: START, durationMs: 10_000 },
      [visit('/', 0, 15_000)],
      [event('error', 20_000)]
    );

    expect(layout.totalMs).toBe(20_000);
    expect(layout.segments[0].widthPercent).toBe(75);
    expect(layout.errorMarkers[0].offsetPercent).toBe(100);
  });

  it('keeps a zero-length session drawable', () => {
    const layout = layoutWaterfall({ startTime: START, durationMs: 0 }, [visit('/', 0, 0)], []);
    expect(layout.totalMs).toBe(1);
    expect(layout.segments[0]).toMatchObject({ offsetPercent: 0, widthPercent: 0 });
  });
});

describe('formatOffset', () => {
  it.each([
    [0, '0:00'],
    [5_400, '0:05'],
    [125_000, '2:05'],
    [3_725_000, '62:05'],
  ])('formats %d ms as %s', (offsetMs, expected) => {
    expect(formatOffset(offsetMs)).toBe(expected);
  });
});

describe('visitIndexAtPercent', () => {
  const segments = [
    { index: 0, offsetPercent: 0 },
    { index: 1, offsetPercent: 25 },
    { index: 2, offsetPercent: 60 },
  ];

  it('finds the visit that started last at or before the position', () => {
    expect(visitIndexAtPercent(segments, 0)).toBe(0);
    expect(visitIndexAtPercent(segments, 24.9)).toBe(0);
    expect(visitIndexAtPercent(segments, 25)).toBe(1);
    expect(visitIndexAtPercent(segments, 59)).toBe(1);
    expect(visitIndexAtPercent(segments, 100)).toBe(2);
  });

  it('takes a position before the first visit for the first, as events before it belong to it', () => {
    expect(visitIndexAtPercent([{ index: 0, offsetPercent: 10 }], 2)).toBe(0);
  });

  it('finds none without visits, or for a position that is not a number', () => {
    expect(visitIndexAtPercent([], 50)).toBeNull();
    expect(visitIndexAtPercent(segments, NaN)).toBeNull();
  });
});
