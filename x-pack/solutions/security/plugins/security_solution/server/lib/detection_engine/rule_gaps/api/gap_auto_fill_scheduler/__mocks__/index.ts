/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GapAutoFillSchedulerResponse } from '@kbn/alerting-plugin/server/application/gaps/auto_fill_scheduler/result/types';
import { getGapAutoFillSchedulerRuleTypes } from '../../../../../../../common/detection_engine/rule_gaps/constants';

export const getGapAutoFillSchedulerMock = (
  overrides: Partial<GapAutoFillSchedulerResponse> = {}
): GapAutoFillSchedulerResponse => ({
  id: 'security-solution-gap-auto-fill-scheduler-default',
  name: 'Security Solution Gap Auto Fill Scheduler',
  enabled: true,
  schedule: { interval: '2m' },
  gapFillRange: 'now-90d',
  maxBackfills: 100,
  numRetries: 3,
  scope: ['security_solution'],
  ruleTypes: getGapAutoFillSchedulerRuleTypes(),
  excludedReasons: ['rule_disabled'],
  createdBy: 'elastic',
  updatedBy: 'elastic',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

export const getGapAutoFillSchedulerResponseMock = () => ({
  id: 'security-solution-gap-auto-fill-scheduler-default',
  name: 'Security Solution Gap Auto Fill Scheduler',
  enabled: true,
  schedule: { interval: '2m' },
  gap_fill_range: 'now-90d',
  max_backfills: 100,
  num_retries: 3,
  scope: ['security_solution'],
  rule_types: getGapAutoFillSchedulerRuleTypes(),
  excluded_reasons: ['rule_disabled'],
  created_by: 'elastic',
  updated_by: 'elastic',
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
});
