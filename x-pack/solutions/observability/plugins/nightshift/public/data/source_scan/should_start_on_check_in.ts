/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SourceScanStatus } from '@kbn/nightshift-investigations-plugin/common';

/** A scan that finished well this recently is reused: checking the connector in starts no new one. */
export const SCAN_REUSE_WINDOW_MS = 30 * 60 * 1000;

/** How long after the last check a scan waits, so toggling off and on starts nothing extra. */
export const CHECK_IN_DEBOUNCE_MS = 600;

export type CheckInDecisionReason =
  | 'in-flight'
  | 'running'
  | 'fresh'
  | 'no-scan'
  | 'other-connector'
  | 'stale'
  | 'not-successful';

/**
 * Whether checking an existing connector in for the agent starts its scan. Never while a start for
 * it is in flight, while its latest scan runs, or when that scan finished well within
 * SCAN_REUSE_WINDOW_MS. A scan of another connector says nothing about this one.
 */
export const shouldStartOnCheckIn = ({
  latestScan,
  connectorId,
  now,
  inFlight,
}: {
  latestScan:
    | Pick<SourceScanStatus, 'state' | 'connector_id' | 'started_at' | 'finished_at'>
    | null
    | undefined;
  connectorId: string;
  now: number;
  inFlight: boolean;
}): { start: boolean; reason: CheckInDecisionReason } => {
  if (inFlight) return { start: false, reason: 'in-flight' };
  if (!latestScan) return { start: true, reason: 'no-scan' };
  if (latestScan.connector_id !== connectorId) return { start: true, reason: 'other-connector' };
  if (latestScan.state === 'running') return { start: false, reason: 'running' };
  if (latestScan.state !== 'done') return { start: true, reason: 'not-successful' };
  const finishedAt = Date.parse(latestScan.finished_at ?? latestScan.started_at);
  // An unreadable time cannot prove the scan is fresh.
  if (Number.isNaN(finishedAt)) return { start: true, reason: 'stale' };
  return now - finishedAt < SCAN_REUSE_WINDOW_MS
    ? { start: false, reason: 'fresh' }
    : { start: true, reason: 'stale' };
};
