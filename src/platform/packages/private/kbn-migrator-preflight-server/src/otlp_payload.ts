/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ProtobufMetricsSerializer } from '@opentelemetry/otlp-transformer';
import type { OtlpAttributes, OtlpAttributeValue } from './otlp_resources';
import type { PrefixVerificationTiming } from './zdt_verifier';

export type SdkResourceMetrics = Parameters<
  (typeof ProtobufMetricsSerializer)['serializeRequest']
>[0];
export type OtlpTemporality = 'delta' | 'cumulative';

export const MIGRATION_METER_SCOPE = 'kibana.saved_objects.migrations';
export const MIGRATION_TIME_METRIC_NAME = 'kibana.saved_objects.migrations.time';
export const MIGRATION_TIME_METRIC_DESCRIPTION =
  'Time to run the migration for each index (refer to attribute "kibana.saved_objects.migrations.migrator")';
export const MIGRATION_TIME_METRIC_UNIT = 'ms';
export const MIGRATION_MIGRATOR_ATTR = 'kibana.saved_objects.migrations.migrator';

export const SDK_TEMPORALITY_DELTA = 0;
export const SDK_TEMPORALITY_CUMULATIVE = 1;

const HISTOGRAM_EXPLICIT_BOUNDS: readonly number[] = [
  0, 5, 10, 25, 50, 75, 100, 250, 500, 750, 1000, 2500, 5000, 7500, 10000,
];

const SDK_DATA_POINT_TYPE_HISTOGRAM = 0;
const SDK_VALUE_TYPE_DOUBLE = 1;
const WIRE_TEMPORALITY_DELTA = 1;
const WIRE_TEMPORALITY_CUMULATIVE = 2;

const computeBucketCounts = (value: number): number[] => {
  const counts = new Array<number>(HISTOGRAM_EXPLICIT_BOUNDS.length + 1).fill(0);
  const bucketIdx = HISTOGRAM_EXPLICIT_BOUNDS.findIndex((bound) => value <= bound);
  counts[bucketIdx === -1 ? HISTOGRAM_EXPLICIT_BOUNDS.length : bucketIdx] = 1;
  return counts;
};

const hrTimeToNanoString = ([seconds, nanos]: readonly [number, number]): string =>
  (BigInt(Math.trunc(seconds)) * 1_000_000_000n + BigInt(Math.trunc(nanos))).toString();

const toOtlpAnyValue = (value: OtlpAttributeValue): Record<string, unknown> => {
  switch (typeof value) {
    case 'string':
      return { stringValue: value };
    case 'boolean':
      return { boolValue: value };
    case 'number':
      return Number.isInteger(value) ? { intValue: value } : { doubleValue: value };
  }
};

const toOtlpAttributesArray = (attributes: OtlpAttributes) =>
  Object.entries(attributes).map(([key, value]) => ({
    key,
    value: toOtlpAnyValue(value),
  }));

/** Builds an OTLP/HTTP JSON ExportMetricsServiceRequest payload directly without loading OTel SDK. */
export const buildOtlpJsonPayload = (
  resourceAttributes: OtlpAttributes,
  prefixTimings: readonly PrefixVerificationTiming[],
  temporality: OtlpTemporality
): Record<string, unknown> => ({
  resourceMetrics: [
    {
      resource: {
        attributes: toOtlpAttributesArray(resourceAttributes),
        droppedAttributesCount: 0,
      },
      scopeMetrics: [
        {
          scope: {
            name: MIGRATION_METER_SCOPE,
          },
          metrics: [
            {
              name: MIGRATION_TIME_METRIC_NAME,
              description: MIGRATION_TIME_METRIC_DESCRIPTION,
              unit: MIGRATION_TIME_METRIC_UNIT,
              histogram: {
                aggregationTemporality:
                  temporality === 'delta' ? WIRE_TEMPORALITY_DELTA : WIRE_TEMPORALITY_CUMULATIVE,
                dataPoints: prefixTimings.map((timing) => ({
                  attributes: [
                    {
                      key: MIGRATION_MIGRATOR_ATTR,
                      value: { stringValue: timing.indexPrefix },
                    },
                  ],
                  bucketCounts: computeBucketCounts(timing.durationMs),
                  explicitBounds: [...HISTOGRAM_EXPLICIT_BOUNDS],
                  count: 1,
                  sum: timing.durationMs,
                  min: timing.durationMs,
                  max: timing.durationMs,
                  startTimeUnixNano: hrTimeToNanoString(timing.startTimeHr),
                  timeUnixNano: hrTimeToNanoString(timing.endTimeHr),
                })),
              },
            },
          ],
        },
      ],
    },
  ],
});

/** Builds an SDK-compatible ResourceMetrics object consumed by OTLP protobuf and gRPC serializers. */
export const buildSdkResourceMetrics = (
  resourceAttributes: OtlpAttributes,
  prefixTimings: readonly PrefixVerificationTiming[],
  temporality: OtlpTemporality
): SdkResourceMetrics =>
  ({
    resource: {
      attributes: resourceAttributes,
      asyncAttributesPending: false,
      waitForAsyncAttributes: async () => undefined,
    },
    scopeMetrics: [
      {
        scope: { name: MIGRATION_METER_SCOPE },
        metrics: [
          {
            descriptor: {
              name: MIGRATION_TIME_METRIC_NAME,
              description: MIGRATION_TIME_METRIC_DESCRIPTION,
              unit: MIGRATION_TIME_METRIC_UNIT,
              valueType: SDK_VALUE_TYPE_DOUBLE,
            },
            aggregationTemporality:
              temporality === 'delta' ? SDK_TEMPORALITY_DELTA : SDK_TEMPORALITY_CUMULATIVE,
            dataPointType: SDK_DATA_POINT_TYPE_HISTOGRAM,
            dataPoints: prefixTimings.map((timing) => ({
              attributes: { [MIGRATION_MIGRATOR_ATTR]: timing.indexPrefix },
              startTime: [timing.startTimeHr[0], timing.startTimeHr[1]],
              endTime: [timing.endTimeHr[0], timing.endTimeHr[1]],
              value: {
                buckets: {
                  boundaries: [...HISTOGRAM_EXPLICIT_BOUNDS],
                  counts: computeBucketCounts(timing.durationMs),
                },
                count: 1,
                sum: timing.durationMs,
                min: timing.durationMs,
                max: timing.durationMs,
              },
            })),
          },
        ],
      },
    ],
  } as unknown as SdkResourceMetrics);
