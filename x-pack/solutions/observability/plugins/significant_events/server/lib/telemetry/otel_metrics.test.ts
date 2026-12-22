/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Meter } from '@opentelemetry/api';
import {
  ONSET_DURATION_BUCKETS_S,
  ONSET_TO_DETECTION_DURATION_METRIC,
  ONSET_TO_EVENT_DURATION_METRIC,
  SignificantEventsMetrics,
} from './otel_metrics';

const createMeter = () => {
  const histograms = new Map<string, { record: jest.Mock }>();
  const createHistogram = jest.fn((name: string) => {
    const histogram = { record: jest.fn() };
    histograms.set(name, histogram);
    return histogram;
  });
  const record = (name: string) => {
    const histogram = histograms.get(name);
    if (!histogram) {
      throw new Error(`No histogram named ${name}`);
    }
    return histogram.record;
  };
  return { meter: { createHistogram } as unknown as Meter, createHistogram, record };
};

const ONSET = '2026-01-01T00:00:00.000Z';
const DETECTED = '2026-01-01T00:02:00.000Z';
const CREATED = Date.parse('2026-01-01T00:06:00.000Z');

describe('SignificantEventsMetrics', () => {
  it('uses the SLO thresholds as bucket boundaries', () => {
    const { meter, createHistogram } = createMeter();
    new SignificantEventsMetrics(meter);

    expect(createHistogram).toHaveBeenCalledWith(
      ONSET_TO_EVENT_DURATION_METRIC,
      expect.objectContaining({
        unit: 's',
        advice: { explicitBucketBoundaries: ONSET_DURATION_BUCKETS_S },
      })
    );
    expect(ONSET_DURATION_BUCKETS_S).toEqual(expect.arrayContaining([300, 900]));
  });

  it('records onset to event and onset to detection in seconds', () => {
    const { meter, record } = createMeter();
    new SignificantEventsMetrics(meter).recordEventOnset({
      onsetAt: ONSET,
      detectedAt: DETECTED,
      changePointType: 'spike',
      createdAt: CREATED,
    });

    const attributes = { 'nightshift.significant_event.change_point_type': 'spike' };
    expect(record(ONSET_TO_EVENT_DURATION_METRIC)).toHaveBeenCalledWith(360, attributes);
    expect(record(ONSET_TO_DETECTION_DURATION_METRIC)).toHaveBeenCalledWith(120, attributes);
  });

  it('clamps negative durations from clock skew to zero', () => {
    const { meter, record } = createMeter();
    new SignificantEventsMetrics(meter).recordEventOnset({
      onsetAt: ONSET,
      detectedAt: '2025-12-31T23:59:00.000Z',
      createdAt: Date.parse(ONSET) - 1000,
    });

    expect(record(ONSET_TO_EVENT_DURATION_METRIC)).toHaveBeenCalledWith(0, {});
    expect(record(ONSET_TO_DETECTION_DURATION_METRIC)).toHaveBeenCalledWith(0, {});
  });

  it('records nothing for unparsable timestamps', () => {
    const { meter, record } = createMeter();
    new SignificantEventsMetrics(meter).recordEventOnset({
      onsetAt: 'not a date',
      detectedAt: DETECTED,
      createdAt: CREATED,
    });

    expect(record(ONSET_TO_EVENT_DURATION_METRIC)).not.toHaveBeenCalled();
  });
});
