/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createToken } from '@kbn/core-di';
import type { DetectionSignal } from '../../../common/detection_signal';
import type { SeriesId } from '../strategies/series_key';
import type { DetectionSignalReading } from '../strategies/types';

export interface PublishSignalParams {
  detectionSignal: DetectionSignal;
  readingId: string;
  recovering?: boolean;
}

/** Where detection signals are kept. */
export interface DetectionSignalStore {
  /** Publishes one final triage reading, reusing a successful write after a retry. */
  publish(params: PublishSignalParams): Promise<void>;

  /**
   * The readings of one strategy at one version in one space for the given series, whose bucket
   * starts in `[from, to)` (epoch milliseconds), keyed by `getSeriesKey`, oldest first. Readings of
   * another version are left out: a version is bumped when what a reading means changes, so they
   * are not a baseline. Filtered on the bucket start, never on `@timestamp`, because a reading is
   * written after its bucket ends. A reading stored twice is returned once.
   * When more than a read can return match, the newest are kept.
   */
  readHistory(params: {
    spaceId: string;
    strategy: string;
    strategyVersion: number;
    series: SeriesId[];
    from: number;
    to: number;
    /** Stops the search when the run is out of time or cancelled. */
    abortSignal?: AbortSignal;
  }): Promise<Map<string, DetectionSignalReading[]>>;

  /**
   * The newest signal of each series of one space, whole and newest first by schedule time, at most
   * `limit`. A stored document that does not parse is left out, so the result can hold fewer than
   * `limit`.
   */
  readNewest(params: {
    spaceId: string;
    limit: number;
    abortSignal?: AbortSignal;
  }): Promise<DetectionSignal[]>;
}

/** The engine's signal store, backed by `.rule-events`. */
export const DetectionSignalStore = createToken<DetectionSignalStore>(
  'nightshiftDetection.DetectionSignalStore'
);
