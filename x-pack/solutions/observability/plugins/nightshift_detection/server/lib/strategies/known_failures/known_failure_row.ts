/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MINUTE_MS } from '../../../../common/time';
import { KNOWN_FAILURES_SETTINGS } from './constants';

/** A knowledge indicator's normal level over the hour before the newest minutes of a run. */
export interface KnownFailureBaseline {
  median: number;
  mad: number;
  mean: number;
  std_dev: number;
}

/** The latest step or trend change in a series' window, with the levels around it. */
export interface KnownFailureChange {
  /** Epoch milliseconds. */
  at: number;
  type: string;
  pvalue: number;
  /** Median from the change before this one, or the window start, up to this one. */
  before_median: number;
  before_minutes: number;
  after_median: number;
}

/** What one tick measured of a knowledge indicator's stored series, as a rule run used to. */
export interface KnownFailureMeasurement {
  /** The rule that watches the knowledge indicator now. */
  rule_id: string;
  /** The newest minutes, oldest first; `minute` is the minute's start in epoch milliseconds. */
  minutes: Array<{ minute: number; count: number }>;
  baseline: KnownFailureBaseline;
  change?: KnownFailureChange;
  /** Median of the last `recent_minutes`. */
  recent_median: number;
  /** Median of the window's oldest `earlier_minutes`. */
  earlier_median: number;
}

/** Where the parts of a run's window start, in epoch milliseconds. */
export interface RunWindow {
  start: number;
  baselineStart: number;
  lastMinute: number;
}

/**
 * Where a run's window and its parts start. Example: a run whose newest minute is 12:00 covers
 * 06:01 to 12:00 (`start` 06:01), measures its normal level from 10:54 (`baselineStart`), and
 * returns counts for 11:54 to 12:00.
 */
export function getRunWindow({ minutes }: Pick<KnownFailureMeasurement, 'minutes'>): RunWindow {
  const {
    window_minutes: window,
    newest_minutes: newest,
    baseline_minutes: baseline,
  } = KNOWN_FAILURES_SETTINGS;
  const end = minutes[minutes.length - 1].minute + MINUTE_MS;
  return {
    start: end - window * MINUTE_MS,
    // Earlier than the usual seven newest minutes allow when a tick measured more of them.
    baselineStart: Math.min(end - newest * MINUTE_MS, minutes[0].minute) - baseline * MINUTE_MS,
    lastMinute: end - MINUTE_MS,
  };
}
