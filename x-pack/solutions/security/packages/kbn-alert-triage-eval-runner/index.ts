/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export { ARMS, buildPrompt } from './src/product_prompt';
export type { Arm } from './src/product_prompt';
export {
  CHOICE_ORDERS,
  DECISION_CONTEXTS,
  DECISION_DEFINITIONS,
  DECISION_FIELD_SETS,
  EXTRA_QUESTIONS,
  STATE_FORMATS,
  VERDICT_TYPES,
  buildDecisionRequest,
} from './src/decision_input';
export type {
  ChoiceOrder,
  DecisionContext,
  DecisionDefinition,
  DecisionFieldSet,
  ExtraQuestion,
  StateFormat,
  VerdictType,
} from './src/decision_input';
export {
  ENRICHMENT_SETTING_NAMES,
  KNOWN_TO_ORG_SETTING_NAMES,
  enrichmentOf,
} from './src/enrichment';
export type { EnrichmentSetting, KnownToOrgSetting } from './src/enrichment';
export { HISTORY_SETTING_NAMES, historyCountsOf } from './src/history';
export type { HistorySetting } from './src/history';
export { compareVariants, cutoffSweep } from './src/analysis';
export { laneOf } from './src/lanes';
export type { Lane } from './src/lanes';
export { parseDecision, sendDecision } from './src/decision_client';
export { buildPlan } from './src/plan';
export type { Plan, PlanOptions } from './src/plan';
export { guardSend, readResults, runPlan } from './src/run';
export type { ResultRow } from './src/run';
export { summarize } from './src/summarize';
export { guardRows, guardedKeyOf } from './src/guard';
export { allocateBudget, sweepBudgetOf } from './src/budget_allocation';
export { assignLanes, readPocArrivals, writeArrivalFiles } from './src/arrival_files';
export type { LaneRates } from './src/arrival_files';
export {
  NOVEMBER_BASELINE,
  NOVEMBER_BASE_CONFIG,
  NOVEMBER_LANE_RATES,
  NOVEMBER_LAYERED,
  NOVEMBER_LAYERED_CONFIG,
  NOVEMBER_MODEL_RATES,
} from './src/november_reference';
export { reportOf } from './src/replay_report';
export type { ReplayReport } from './src/replay_report';
export { simulateWorker } from './src/worker_simulation';
export type { WorkerConfig } from './src/worker_simulation';
export { drawArrivals } from './src/draw_arrivals';
export { profileOfArrivals, readProfile, validateProfile } from './src/load_profile';
export type { LoadProfile } from './src/load_profile';
export { benignLaneShares, expectedFilter } from './src/expected_filter';
export {
  conservativeLanes,
  estimatePopulation,
  laneRatesByRule,
  readPopulation,
  validatePopulation,
} from './src/population';
export type { Population, PopulationEstimate, RuleRates } from './src/population';
export {
  PRIOR_SETTINGS,
  nearestAttackShare,
  nearestPairRanking,
  priorLinesOf,
  priorsOf,
} from './src/prior_verdicts';
export type { PriorSetting } from './src/prior_verdicts';
