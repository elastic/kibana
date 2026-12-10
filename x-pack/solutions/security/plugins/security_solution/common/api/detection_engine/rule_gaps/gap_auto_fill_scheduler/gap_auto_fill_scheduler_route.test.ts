/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  PatchGapAutoFillSchedulerRequestBody,
  UpsertGapAutoFillSchedulerRequestBody,
} from './gap_auto_fill_scheduler_route.gen';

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

  it('strips the backfill limits, which are managed by the Security Solution and not part of the request', () => {
    const body = { enabled: true, max_backfills: 1, num_retries: 10 };

    expect(UpsertGapAutoFillSchedulerRequestBody.parse(body)).toEqual({ enabled: true });
    expect(PatchGapAutoFillSchedulerRequestBody.parse(body)).toEqual({ enabled: true });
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

  it('accepts repeated excluded reasons, which the server deduplicates', () => {
    expect(
      UpsertGapAutoFillSchedulerRequestBody.safeParse({
        enabled: true,
        excluded_reasons: ['rule_disabled', 'rule_disabled', 'rule_did_not_run'],
      }).success
    ).toBe(true);
  });

  it('bounds excluded reasons to 10 entries on both bodies', () => {
    const elevenReasons = Array.from({ length: 11 }, () => 'rule_disabled');
    expect(
      UpsertGapAutoFillSchedulerRequestBody.safeParse({
        enabled: true,
        excluded_reasons: elevenReasons,
      }).success
    ).toBe(false);
    expect(
      PatchGapAutoFillSchedulerRequestBody.safeParse({ excluded_reasons: elevenReasons }).success
    ).toBe(false);
    expect(
      PatchGapAutoFillSchedulerRequestBody.safeParse({ excluded_reasons: elevenReasons.slice(1) })
        .success
    ).toBe(true);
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
