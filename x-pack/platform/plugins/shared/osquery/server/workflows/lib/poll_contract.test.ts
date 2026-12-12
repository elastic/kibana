/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  deriveStepStatus,
  parseWaitTimeoutMs,
  rollupPackStatus,
  statusForIncompleteRows,
} from './poll_contract';
import type { StepStatus } from '../../../common/workflows/contract/schemas';

describe('poll_contract', () => {
  describe('deriveStepStatus', () => {
    const counters = (overrides: Partial<Record<string, number>> = {}) => ({
      responded: 0,
      pending: 3,
      failed: 0,
      successful: 0,
      ...overrides,
    });

    it.each([
      ['deadline passed, nobody responded', counters(), true, 'timed_out'],
      ['deadline passed, none successful', counters({ responded: 2, failed: 2 }), true, 'failed'],
      [
        'deadline passed, some successful',
        counters({ responded: 2, successful: 2 }),
        true,
        'partial',
      ],
      [
        'deadline passed, finished with nothing failed',
        counters({ responded: 3, successful: 3, pending: 0 }),
        true,
        'success',
      ],
      [
        'deadline passed, finished with none successful',
        counters({ responded: 3, failed: 3, pending: 0 }),
        true,
        'failed',
      ],
      [
        'deadline passed, finished with some failed',
        counters({ responded: 3, successful: 2, failed: 1, pending: 0 }),
        true,
        'partial',
      ],
      [
        'nothing pending, nothing failed',
        counters({ responded: 3, successful: 3, pending: 0 }),
        false,
        'success',
      ],
      [
        'nothing pending, none successful',
        counters({ responded: 3, failed: 3, pending: 0 }),
        false,
        'failed',
      ],
      [
        'nothing pending, some failed',
        counters({ responded: 3, successful: 2, failed: 1, pending: 0 }),
        false,
        'partial',
      ],
      [
        'negative pending from a duplicate response, before the deadline',
        counters({ responded: 4, successful: 4, pending: -1 }),
        false,
        'success',
      ],
      [
        'negative pending from a duplicate response, after the deadline',
        counters({ responded: 4, successful: 4, pending: -1 }),
        true,
        'success',
      ],
      [
        'pending agents before the deadline',
        counters({ responded: 1, successful: 1, pending: 2 }),
        false,
        undefined,
      ],
    ])('%s', (_name, input, deadlinePassed, expected) => {
      expect(deriveStepStatus(input, deadlinePassed)).toBe(expected);
    });

    it('lets the deadline rows win over the pending rows', () => {
      expect(deriveStepStatus(counters({ pending: 0, responded: 0 }), true)).toBe('timed_out');
    });
  });

  describe('parseWaitTimeoutMs', () => {
    const bounds = { defaultMs: 300_000, maxMs: 1_800_000 };

    it('uses the default when the value is missing', () => {
      expect(parseWaitTimeoutMs(undefined, bounds)).toBe(300_000);
    });

    it('uses the default when the value is invalid', () => {
      expect(parseWaitTimeoutMs('soon', bounds)).toBe(300_000);
      expect(parseWaitTimeoutMs('0m', bounds)).toBe(300_000);
    });

    it('parses seconds, minutes and hours', () => {
      expect(parseWaitTimeoutMs('45s', bounds)).toBe(45_000);
      expect(parseWaitTimeoutMs('10m', bounds)).toBe(600_000);
      expect(parseWaitTimeoutMs('1h', bounds)).toBe(1_800_000);
    });

    it('parses the compound and millisecond forms of the step-level timeout', () => {
      expect(parseWaitTimeoutMs('1m30s', bounds)).toBe(90_000);
      expect(parseWaitTimeoutMs('90000ms', bounds)).toBe(90_000);
      expect(parseWaitTimeoutMs('1m1h', bounds)).toBe(300_000);
    });

    it('clamps values above the cap', () => {
      expect(parseWaitTimeoutMs('5h', bounds)).toBe(1_800_000);
    });
  });

  describe('statusForIncompleteRows', () => {
    it.each<[StepStatus, StepStatus]>([
      ['success', 'partial'],
      ['partial', 'partial'],
      ['failed', 'failed'],
      ['timed_out', 'timed_out'],
    ])('%s becomes %s', (status, expected) => {
      expect(statusForIncompleteRows(status)).toBe(expected);
    });
  });

  describe('rollupPackStatus', () => {
    it.each<[string, StepStatus[], StepStatus]>([
      ['all success', ['success', 'success'], 'success'],
      ['one query, success', ['success'], 'success'],
      ['all timed_out', ['timed_out', 'timed_out'], 'timed_out'],
      ['all failed', ['failed', 'failed'], 'failed'],
      ['failed and timed_out, none succeeded', ['failed', 'timed_out'], 'failed'],
      ['success and failed', ['success', 'failed'], 'partial'],
      ['success and timed_out', ['success', 'timed_out'], 'partial'],
      ['a partial query counts as some success', ['partial', 'failed'], 'partial'],
      ['all partial', ['partial', 'partial'], 'partial'],
      ['success and partial', ['success', 'partial'], 'partial'],
    ])('%s', (_name, statuses, expected) => {
      expect(rollupPackStatus(statuses)).toBe(expected);
    });

    it('is failed for an empty list (never reached: packs without enabled queries fail first)', () => {
      expect(rollupPackStatus([])).toBe('failed');
    });
  });
});
