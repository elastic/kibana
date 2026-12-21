/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  metrics,
  ValueType,
  type Attributes,
  type Histogram,
  type Meter,
} from '@opentelemetry/api';
import type { ChangePointType } from '@kbn/significant-events-schema';

export const NIGHTSHIFT_METER_NAME = 'kibana.nightshift';

export const ONSET_TO_EVENT_DURATION_METRIC =
  'kibana.nightshift.significant_event.onset_to_event.duration';
export const ONSET_TO_DETECTION_DURATION_METRIC =
  'kibana.nightshift.significant_event.onset_to_detection.duration';

/**
 * Bucket boundaries, in seconds. They include the onset to detection SLO thresholds (5 and 15
 * minutes), so a range over the histogram counts events under a threshold exactly.
 */
export const ONSET_DURATION_BUCKETS_S = [
  30, 60, 120, 180, 240, 300, 450, 600, 900, 1200, 1800, 2400, 3600, 7200,
];

export interface EventOnsetMeasurement {
  onsetAt: string;
  detectedAt: string;
  changePointType?: ChangePointType;
  /** When the event was created. */
  createdAt: number;
}

/**
 * OTel metrics behind the onset to detection SLO. They mirror the onset fields of the events_write
 * EBT event, so the SLO can be computed on the overview cluster.
 */
export class SignificantEventsMetrics {
  private readonly onsetToEvent: Histogram<Attributes>;
  private readonly onsetToDetection: Histogram<Attributes>;

  constructor(meter: Meter = metrics.getMeter(NIGHTSHIFT_METER_NAME)) {
    this.onsetToEvent = meter.createHistogram(ONSET_TO_EVENT_DURATION_METRIC, {
      description:
        'Time from the estimated onset of a problem (its earliest change point) to the Significant Event being created for it. Only new events count.',
      unit: 's',
      valueType: ValueType.DOUBLE,
      advice: { explicitBucketBoundaries: ONSET_DURATION_BUCKETS_S },
    });
    this.onsetToDetection = meter.createHistogram(ONSET_TO_DETECTION_DURATION_METRIC, {
      description:
        'Time from the estimated onset of a problem to the first detection behind its new Significant Event being written.',
      unit: 's',
      valueType: ValueType.DOUBLE,
      advice: { explicitBucketBoundaries: ONSET_DURATION_BUCKETS_S },
    });
  }

  recordEventOnset({ onsetAt, detectedAt, changePointType, createdAt }: EventOnsetMeasurement) {
    const onset = Date.parse(onsetAt);
    const detected = Date.parse(detectedAt);
    if (Number.isNaN(onset) || Number.isNaN(detected)) {
      return;
    }
    const attributes: Attributes = changePointType
      ? { 'nightshift.significant_event.change_point_type': changePointType }
      : {};
    // Clock skew between nodes can put the onset slightly after the write; clamp at zero.
    this.onsetToEvent.record(Math.max(0, createdAt - onset) / 1000, attributes);
    this.onsetToDetection.record(Math.max(0, detected - onset) / 1000, attributes);
  }
}
