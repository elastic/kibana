/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENVELOPE_FIXTURE as envelope } from '../../telemetry/worker_event_fields.fixture';
import { RULE_TUNING_TELEMETRY_EVENTS, type RuleTuningTelemetryEventPayloads } from './telemetry';

export const RULE_TUNING_EVENT_FIXTURES: RuleTuningTelemetryEventPayloads = {
  [RULE_TUNING_TELEMETRY_EVENTS.ExceptionCommentOutcome]: {
    ...envelope,
    watch_tag: 'watch-detection',
    worker_id: 'system-security-detection-rule-tuning',
    operation: 'create',
    comment_written: true,
    comment_edited: true,
    write_failure: 'none',
  },
  [RULE_TUNING_TELEMETRY_EVENTS.RuleTuningReviewCompleted]: {
    ...envelope,
    applied: true,
    approved_not_applied: false,
    backtest_ran: true,
    backtest_reduced_alerts: true,
    change_type: 'exception',
    confidence: 'medium',
    decision: 'approved',
    entry_gate: 'approved',
    investigation_id: '5f0c3c8e-2d51-4b8a-9e0f-7c1d2b3a4e5f',
    proposal_id: '0b6c1f9e-3a2d-4c5e-8f7a-9d1b2c3e4f5a',
    rule_source: 'custom',
    rule_type: 'esql',
    rule_unavailable: false,
    watch_tag: 'watch-detection',
    worker_id: 'system-security-detection-rule-tuning',
  },
};
