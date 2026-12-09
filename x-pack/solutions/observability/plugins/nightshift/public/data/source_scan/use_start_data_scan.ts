/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useRef } from 'react';
import {
  DATA_SCAN_CONNECTOR_ID,
  DATA_SCAN_SOURCE,
  type SourceScanStatus,
} from '@kbn/nightshift-investigations-plugin/common';
import { SCAN_REUSE_WINDOW_MS } from './should_start_on_check_in';
import { useIsStartingSourceScan, useSourceScan, useStartSourceScan } from './use_source_scan';

export type DataScanDecisionReason =
  | 'in-flight'
  | 'running'
  | 'fresh'
  | 'no-scan'
  | 'stale'
  | 'not-successful';

/**
 * Whether moving on from "Add data" starts the data scan. Never while a start is in flight or a
 * data scan runs, or when one finished well within SCAN_REUSE_WINDOW_MS (30 minutes); a failed,
 * stopped or interrupted one is run again.
 */
export const shouldStartDataScan = ({
  latestScan,
  now,
  inFlight,
}: {
  latestScan: Pick<SourceScanStatus, 'state' | 'started_at' | 'finished_at'> | null | undefined;
  now: number;
  inFlight: boolean;
}): { start: boolean; reason: DataScanDecisionReason } => {
  if (inFlight) return { start: false, reason: 'in-flight' };
  if (!latestScan) return { start: true, reason: 'no-scan' };
  if (latestScan.state === 'running') return { start: false, reason: 'running' };
  if (latestScan.state !== 'done') return { start: true, reason: 'not-successful' };
  const finishedAt = Date.parse(latestScan.finished_at ?? latestScan.started_at);
  // An unreadable time cannot prove the scan is fresh.
  if (Number.isNaN(finishedAt)) return { start: true, reason: 'stale' };
  return now - finishedAt < SCAN_REUSE_WINDOW_MS
    ? { start: false, reason: 'fresh' }
    : { start: true, reason: 'stale' };
};

/**
 * Starts the data scan (POST /internal/nightshift/sources/elasticsearch/_scan) once, with the same
 * dedupe as the other scans. `startDataScan()` returns the decision it took. The server also
 * returns a running scan instead of starting a second one.
 */
export const useStartDataScan = () => {
  const { status, isLoading } = useSourceScan(DATA_SCAN_SOURCE);
  const { startScan } = useStartSourceScan();
  const isStarting = useIsStartingSourceScan(DATA_SCAN_SOURCE);
  const inFlight = useRef(false);

  const startDataScan = useCallback(() => {
    const decision = shouldStartDataScan({
      latestScan: status,
      now: Date.now(),
      inFlight: inFlight.current || isStarting,
    });
    if (decision.start) {
      inFlight.current = true;
      startScan(DATA_SCAN_SOURCE, DATA_SCAN_CONNECTOR_ID, {
        onSettled: () => {
          inFlight.current = false;
        },
      });
    }
    return decision;
  }, [isStarting, startScan, status]);

  return { startDataScan, status, isStarting, isLoading };
};
