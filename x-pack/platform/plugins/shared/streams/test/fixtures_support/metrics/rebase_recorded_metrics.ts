/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { streamsUnitIdentifierSchema } from '@kbn/streams-schema';

/** One document of `metrics-streams.otel-default`, as the unit collector wrote it. */
export interface MetricsDocument {
  '@timestamp': string;
  start_timestamp?: string;
  resource: { attributes: Record<string, unknown> };
  metrics?: Record<string, unknown>;
  [field: string]: unknown;
}

const TIMESTAMP_FIELDS = ['@timestamp', 'start_timestamp'] as const;

const toEpochMs = (value: string, field: string, index: number): number => {
  const epochMs = Date.parse(value);
  if (Number.isNaN(epochMs)) {
    throw new Error(`Document ${index} has an unreadable ${field}: ${value}`);
  }
  return epochMs;
};

/**
 * Moves all recorded metrics in time with one shift, so every document keeps its distance to the
 * others and to its own `start_timestamp`. A time-series data stream only accepts timestamps near
 * now, so the shift puts the newest document on `anchor`.
 *
 * With `roundShiftToMs`, the shift is rounded down to a multiple of it, so the newest document
 * lands at most that long before `anchor`. Stats bucket time on a grid aligned to the epoch. A
 * shift that is a multiple of the bucket width keeps every document in the bucket it was recorded
 * in. Without it, the shift is exact.
 */
export const rebaseRecordedMetrics = ({
  documents,
  anchor,
  unitId,
  roundShiftToMs,
}: {
  documents: readonly MetricsDocument[];
  anchor: Date;
  unitId: string;
  roundShiftToMs?: number;
}): { documents: MetricsDocument[]; shiftMs: number } => {
  const newestMs = documents.reduce(
    (newest, document, index) =>
      Math.max(newest, toEpochMs(document['@timestamp'], '@timestamp', index)),
    Number.NEGATIVE_INFINITY
  );
  const exactShiftMs = documents.length === 0 ? 0 : anchor.getTime() - newestMs;
  const shiftMs =
    roundShiftToMs === undefined
      ? exactShiftMs
      : Math.floor(exactShiftMs / roundShiftToMs) * roundShiftToMs;

  const rebased = documents.map((document, index) => {
    const shifted = Object.fromEntries(
      TIMESTAMP_FIELDS.flatMap((field) => {
        const value = document[field];
        return typeof value === 'string'
          ? [[field, new Date(toEpochMs(value, field, index) + shiftMs).toISOString()]]
          : [];
      })
    );

    return {
      ...document,
      ...shifted,
      resource: {
        ...document.resource,
        attributes: { ...document.resource.attributes, 'unit.id': unitId },
      },
    };
  });

  return { documents: rebased, shiftMs };
};

/**
 * A unit id that no other run of the test uses, so runs and specs can share the data stream.
 * It must satisfy the schema the stats route validates the id with.
 */
export const createRunUnitId = (name: string, nonce: string = Date.now().toString(36)): string => {
  const unitId = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${nonce}`;
  const result = streamsUnitIdentifierSchema.safeParse(unitId);
  if (!result.success) {
    throw new Error(`Generated unit id [${unitId}] is not a valid Streams unit id`);
  }
  return unitId;
};
