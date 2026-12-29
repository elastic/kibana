/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  TRIAGE_GROUP_FP_CANDIDATES_STEP_ID,
  TRIAGE_HEADROOM_STEP_ID,
  TRIAGE_JOIN_PROPOSAL_STEP_ID,
  TRIAGE_LOAD_ALERTS_STEP_ID,
  TRIAGE_MATCH_FP_DECISIONS_STEP_ID,
  TRIAGE_PLAN_SWEEP_STEP_ID,
  TRIAGE_RETAG_PROPOSAL_ALERTS_STEP_ID,
  TRIAGE_REVOKE_FP_DECISION_STEP_ID,
  TRIAGE_STORE_FP_DECISIONS_STEP_ID,
  TRIAGE_TAG_PATTERN_KEYS_STEP_ID,
} from '../../../common/workers/alert_triage/step_types';
import { alertTriagePublicStepDefinitions } from './step_definitions';

it('exposes every Alert Triage step in the workflow editor', () => {
  expect(alertTriagePublicStepDefinitions.map(({ id }) => id)).toEqual([
    TRIAGE_STORE_FP_DECISIONS_STEP_ID,
    TRIAGE_MATCH_FP_DECISIONS_STEP_ID,
    TRIAGE_REVOKE_FP_DECISION_STEP_ID,
    TRIAGE_HEADROOM_STEP_ID,
    TRIAGE_PLAN_SWEEP_STEP_ID,
    TRIAGE_LOAD_ALERTS_STEP_ID,
    TRIAGE_TAG_PATTERN_KEYS_STEP_ID,
    TRIAGE_GROUP_FP_CANDIDATES_STEP_ID,
    TRIAGE_JOIN_PROPOSAL_STEP_ID,
    TRIAGE_RETAG_PROPOSAL_ALERTS_STEP_ID,
  ]);
});
