/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod/v4';
import type { WatchAutonomyLevel, WorkerSettings } from '../schemas';
import { buildCompleteWorkerSettingsSchema, buildDefaultWorkerSettings } from './contract';
import { ALERT_TRIAGE_SETTINGS } from '../workers/alert_triage/settings';
import { ATTACK_DISCOVERY_SETTINGS } from '../workers/attack_discovery/settings';
import { CONTINUOUS_THREAT_HUNT_SETTINGS } from '../workers/continuous_threat_hunt/settings';
import { ENDPOINT_ANALYSIS_SETTINGS } from '../workers/endpoint_analysis/settings';
import { RULE_COVERAGE_SETTINGS } from '../workers/rule_coverage/settings';
import { RULE_TUNING_SETTINGS } from '../workers/rule_tuning/settings';
import type { WorkerSettingsDeclaration } from './types';

/** Every registered Worker's settings declaration, each from its `impl/workers/<worker>/settings.ts`. */
export const WORKER_SETTINGS_DECLARATIONS: readonly WorkerSettingsDeclaration[] = [
  ALERT_TRIAGE_SETTINGS,
  ATTACK_DISCOVERY_SETTINGS,
  CONTINUOUS_THREAT_HUNT_SETTINGS,
  ENDPOINT_ANALYSIS_SETTINGS,
  RULE_TUNING_SETTINGS,
  RULE_COVERAGE_SETTINGS,
];

interface WorkerSettingsContract {
  declaration: WorkerSettingsDeclaration;
  schema: z.ZodType<WorkerSettings>;
  defaults: WorkerSettings;
}

const contractsByWorkerId = new Map<string, WorkerSettingsContract>(
  WORKER_SETTINGS_DECLARATIONS.map((declaration) => [
    declaration.workerId,
    {
      declaration,
      schema: buildCompleteWorkerSettingsSchema(declaration),
      defaults: buildDefaultWorkerSettings(declaration),
    },
  ])
);

const getContract = (workerId: string): WorkerSettingsContract => {
  const contract = contractsByWorkerId.get(workerId);
  if (!contract) {
    throw new Error(`Worker "${workerId}" has no settings declaration`);
  }
  return contract;
};

export const getWorkerSettingsDeclaration = (workerId: string): WorkerSettingsDeclaration =>
  getContract(workerId).declaration;

export const getCompleteWorkerSettingsSchema = (workerId: string): z.ZodType<WorkerSettings> =>
  getContract(workerId).schema;

export const createDefaultWorkerSettings = (workerId: string): WorkerSettings =>
  getContract(workerId).defaults;

export const getAllowedAutonomyLevels = (workerId: string): readonly WatchAutonomyLevel[] =>
  getContract(workerId).declaration.allowedAutonomyLevels;

/** True when the Worker declares a schedule interval that operators cannot change. */
export const isWorkerScheduleIntervalReadOnly = (workerId: string): boolean =>
  getContract(workerId).declaration.scheduleInterval?.readOnly === true;

export {
  nearestLowerAutonomyLevel,
  upgradeStoredWorkerSettings,
} from '@kbn/workflows/managed/definitions/alertzero/worker_settings_defaults';
export {
  applyWorkerSettingsWrite,
  diffWorkerSettings,
  formatCrossFieldIssues,
  formatWorkerSettingsIssues,
  touchesWorkerSettings,
} from './contract';
export {
  ANALYSIS_WINDOW_DAYS_DEFAULT,
  ANALYSIS_WINDOW_DAYS_MAX,
  ANALYSIS_WINDOW_DAYS_MIN,
  FP_COUNT_THRESHOLD_DEFAULT,
  FP_COUNT_THRESHOLD_MAX,
  FP_COUNT_THRESHOLD_MIN,
  FP_RATE_THRESHOLD_PCT_DEFAULT,
  FP_RATE_THRESHOLD_PCT_MAX,
  FP_RATE_THRESHOLD_PCT_MIN,
  RULE_TUNING_DEFAULT_EXTRAS,
} from '../workers/rule_tuning/settings';
export {
  LOOKBACK_DAYS_DEFAULT,
  LOOKBACK_DAYS_MAX,
  LOOKBACK_DAYS_MIN,
  MAX_GAPS_PER_RUN_DEFAULT,
  MAX_GAPS_PER_RUN_MAX,
  MAX_GAPS_PER_RUN_MIN,
  RULE_COVERAGE_DEFAULT_EXTRAS,
} from '../workers/rule_coverage/settings';
export {
  ALERT_TRIAGE_DEFAULT_EXTRAS,
  BUDGET_PER_HOUR_DEFAULT,
  BUDGET_PER_HOUR_MAX,
  BUDGET_PER_HOUR_MIN,
  TRIAGE_ALERT_COST,
  TRIAGE_BATCH_OVERHEAD_COST,
  getMinBudgetPerHour,
  LOOKBACK_HOURS_DEFAULT,
  LOOKBACK_HOURS_MAX,
  EXCLUDED_RULE_TAGS_MAX_COUNT,
  EXCLUDED_RULE_TAG_MAX_LENGTH,
  LOOKBACK_HOURS_MIN,
} from '../workers/alert_triage/settings';
export { CONTINUOUS_THREAT_HUNT_SETTINGS } from '../workers/continuous_threat_hunt/settings';
export type { WorkerSettingsDeclaration } from './types';
