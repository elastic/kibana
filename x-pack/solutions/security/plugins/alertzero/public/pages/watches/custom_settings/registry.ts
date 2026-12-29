/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID,
  SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID,
} from '@kbn/alertzero-common';
import { AlertTriageSettings } from '../../../workers/alert_triage/alert_triage_settings';
import { RuleCoverageSettings } from '../../../workers/rule_coverage/rule_coverage_settings';
import { RuleTuningSettings } from '../../../workers/rule_tuning/rule_tuning_settings';
import type { WorkerCustomSettingsComponent } from './types';

/**
 * Worker-owned settings components by Worker id. A Worker without an entry renders only the shared
 * controls. Whether a Worker's declared `extras` has a matching control here is the responsibility of
 * the Worker's team, guarded by its component tests and review.
 */
const WORKER_CUSTOM_SETTINGS_COMPONENTS: Partial<Record<string, WorkerCustomSettingsComponent>> = {
  [SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID]: AlertTriageSettings,
  [SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID]: RuleTuningSettings,
  [SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID]: RuleCoverageSettings,
};

export const getWorkerCustomSettingsComponent = (
  workerId: string
): WorkerCustomSettingsComponent | undefined => WORKER_CUSTOM_SETTINGS_COMPONENTS[workerId];
