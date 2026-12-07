/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  GAP_AUTO_FILL_SCHEDULER_MAX_BACKFILLS_LIMITS,
  GAP_AUTO_FILL_SCHEDULER_NUM_RETRIES_LIMITS,
} from '../../../../detection_engine/rule_gaps/constants';
import { UpsertGapAutoFillSchedulerRequestBody } from './gap_auto_fill_scheduler_route.gen';

describe('UpsertGapAutoFillSchedulerRequestBody', () => {
  it('leaves omitted fields undefined so the server can keep stored values', () => {
    expect(UpsertGapAutoFillSchedulerRequestBody.parse({ enabled: false })).toEqual({
      enabled: false,
    });
    expect(UpsertGapAutoFillSchedulerRequestBody.parse({ enabled: true, schedule: {} })).toEqual({
      enabled: true,
      schedule: {},
    });
  });

  it('requires enabled', () => {
    expect(UpsertGapAutoFillSchedulerRequestBody.safeParse({}).success).toBe(false);
  });

  it('bounds max_backfills and num_retries to the alerting limits', () => {
    const parse = (body: Record<string, unknown>) =>
      UpsertGapAutoFillSchedulerRequestBody.safeParse({ enabled: true, ...body }).success;

    expect(parse({ max_backfills: GAP_AUTO_FILL_SCHEDULER_MAX_BACKFILLS_LIMITS.min })).toBe(true);
    expect(parse({ max_backfills: GAP_AUTO_FILL_SCHEDULER_MAX_BACKFILLS_LIMITS.max })).toBe(true);
    expect(parse({ max_backfills: GAP_AUTO_FILL_SCHEDULER_MAX_BACKFILLS_LIMITS.min - 1 })).toBe(
      false
    );
    expect(parse({ max_backfills: GAP_AUTO_FILL_SCHEDULER_MAX_BACKFILLS_LIMITS.max + 1 })).toBe(
      false
    );
    expect(parse({ num_retries: GAP_AUTO_FILL_SCHEDULER_NUM_RETRIES_LIMITS.min })).toBe(true);
    expect(parse({ num_retries: GAP_AUTO_FILL_SCHEDULER_NUM_RETRIES_LIMITS.max })).toBe(true);
    expect(parse({ num_retries: GAP_AUTO_FILL_SCHEDULER_NUM_RETRIES_LIMITS.min - 1 })).toBe(false);
    expect(parse({ num_retries: GAP_AUTO_FILL_SCHEDULER_NUM_RETRIES_LIMITS.max + 1 })).toBe(false);
  });

  it('bounds the schedule interval and gap fill range length', () => {
    expect(
      UpsertGapAutoFillSchedulerRequestBody.safeParse({
        enabled: true,
        schedule: { interval: 'm'.repeat(101) },
      }).success
    ).toBe(false);
    expect(
      UpsertGapAutoFillSchedulerRequestBody.safeParse({
        enabled: true,
        gap_fill_range: 'now-'.repeat(30),
      }).success
    ).toBe(false);
  });

  it('bounds the number of excluded reasons', () => {
    expect(
      UpsertGapAutoFillSchedulerRequestBody.safeParse({
        enabled: true,
        excluded_reasons: ['rule_disabled', 'rule_disabled', 'rule_disabled'],
      }).success
    ).toBe(false);
  });

  it('rejects unknown gap reasons', () => {
    expect(
      UpsertGapAutoFillSchedulerRequestBody.safeParse({
        enabled: true,
        excluded_reasons: ['unknown'],
      }).success
    ).toBe(false);
  });
});
