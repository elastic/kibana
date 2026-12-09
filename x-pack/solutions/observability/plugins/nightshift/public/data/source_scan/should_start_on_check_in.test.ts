/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { makeScan } from './test_utils';
import {
  SCAN_REUSE_WINDOW_MS,
  shouldStartOnCheckIn,
  type CheckInDecisionReason,
} from './should_start_on_check_in';

const NOW = Date.parse('2026-01-01T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MINUTE = 60 * 1000;

const decide = (
  latestScan: Parameters<typeof shouldStartOnCheckIn>[0]['latestScan'],
  inFlight = false
) => shouldStartOnCheckIn({ latestScan, connectorId: 'gh', now: NOW, inFlight });

describe('shouldStartOnCheckIn', () => {
  it('reuses scans for 30 minutes', () => {
    expect(SCAN_REUSE_WINDOW_MS).toBe(30 * MINUTE);
  });

  it.each<[string, Parameters<typeof decide>[0], boolean, boolean, CheckInDecisionReason]>([
    ['running', makeScan({ state: 'running', finished_at: undefined }), false, false, 'running'],
    ['fresh done', makeScan({ finished_at: ago(12 * MINUTE) }), false, false, 'fresh'],
    [
      'done just inside the window',
      makeScan({ finished_at: ago(30 * MINUTE - 1) }),
      false,
      false,
      'fresh',
    ],
    [
      'done exactly at the window',
      makeScan({ finished_at: ago(30 * MINUTE) }),
      false,
      true,
      'stale',
    ],
    ['old done', makeScan({ finished_at: ago(3 * 60 * MINUTE) }), false, true, 'stale'],
    [
      'failed',
      makeScan({ state: 'failed', finished_at: ago(MINUTE) }),
      false,
      true,
      'not-successful',
    ],
    [
      'interrupted',
      makeScan({ state: 'interrupted', finished_at: ago(MINUTE) }),
      false,
      true,
      'not-successful',
    ],
    [
      'stopped',
      makeScan({ state: 'stopped', finished_at: ago(MINUTE) }),
      false,
      true,
      'not-successful',
    ],
    ['absent', undefined, false, true, 'no-scan'],
    ['null', null, false, true, 'no-scan'],
    ['in flight', undefined, true, false, 'in-flight'],
    [
      'in flight beside an old scan',
      makeScan({ finished_at: ago(3 * 60 * MINUTE) }),
      true,
      false,
      'in-flight',
    ],
    [
      'a scan of another connector, even a fresh one',
      makeScan({ connector_id: 'other', finished_at: ago(MINUTE) }),
      false,
      true,
      'other-connector',
    ],
    [
      'a running scan of another connector',
      makeScan({ connector_id: 'other', state: 'running' }),
      false,
      true,
      'other-connector',
    ],
  ])('%s', (_name, latestScan, inFlight, start, reason) => {
    expect(decide(latestScan, inFlight)).toEqual({ start, reason });
  });

  it('does not trust an unreadable finish time', () => {
    expect(decide(makeScan({ finished_at: 'soon' }))).toEqual({ start: true, reason: 'stale' });
  });
});
