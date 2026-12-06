/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DEFAULT_GAP_AUTO_FILL_SCHEDULER_EXCLUDED_REASONS,
  DEFAULT_GAP_AUTO_FILL_SCHEDULER_GAP_FILL_RANGE,
  DEFAULT_GAP_AUTO_FILL_SCHEDULER_INTERVAL,
  DEFAULT_GAP_AUTO_FILL_SCHEDULER_MAX_BACKFILLS,
  DEFAULT_GAP_AUTO_FILL_SCHEDULER_NUM_RETRIES,
} from '../../../../detection_engine/rule_gaps/constants';
import { UpsertGapAutoFillSchedulerRequestBody } from './gap_auto_fill_scheduler_route.gen';

describe('UpsertGapAutoFillSchedulerRequestBody', () => {
  it('documents the same defaults the server applies', () => {
    const body = UpsertGapAutoFillSchedulerRequestBody.parse({
      enabled: true,
      schedule: {},
    });

    expect(body).toEqual({
      enabled: true,
      schedule: { interval: DEFAULT_GAP_AUTO_FILL_SCHEDULER_INTERVAL },
      gap_fill_range: DEFAULT_GAP_AUTO_FILL_SCHEDULER_GAP_FILL_RANGE,
      max_backfills: DEFAULT_GAP_AUTO_FILL_SCHEDULER_MAX_BACKFILLS,
      num_retries: DEFAULT_GAP_AUTO_FILL_SCHEDULER_NUM_RETRIES,
      excluded_reasons: DEFAULT_GAP_AUTO_FILL_SCHEDULER_EXCLUDED_REASONS,
    });
  });

  it('requires enabled', () => {
    expect(UpsertGapAutoFillSchedulerRequestBody.safeParse({}).success).toBe(false);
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
