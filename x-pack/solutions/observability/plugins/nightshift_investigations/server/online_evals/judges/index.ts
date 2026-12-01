/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RegisteredEvaluatorDefinition } from '@kbn/evals-plugin/server';
import { alertOutcomeBenignClassificationJudge } from './alert_outcome_benign_classification';
import { alertOutcomeRcaAccuracyJudge } from './alert_outcome_rca_accuracy';
import { alertOutcomeRcaReportingGapJudge } from './alert_outcome_rca_reporting_gap';
import { conclusionQualityJudge } from './conclusion_quality';
import { missingDataJudge } from './missing_data';
import { decisionTreeInfluenceJudge } from './decision_tree_influence';
import { memoryInfluenceJudge } from './memory_influence';
import { wikiPageInfluenceJudge } from './wiki_page_influence';
import { wikiPagesReadJudge } from './wiki_pages_read';
import { investigationProcessJudge } from './investigation_process';
import {
  MEMORY_READ_JUDGE_VERSION,
  memoryReadJudge,
  memoryReadJudgeReferenceDataSchema,
  READ_JUDGE_EVALUATOR_NAME,
  type MemoryReadJudgeReferenceData,
} from './memory_read';
import {
  MEMORY_WRITE_JUDGE_VERSION,
  memoryWriteJudge,
  memoryWriteJudgeReferenceDataSchema,
  WRITE_JUDGE_EVALUATOR_NAME,
  type MemoryWriteJudgeReferenceData,
} from './memory_write';
import { rcaRewardJudge } from './rca_reward';
import { recoveryDueDiligenceJudges } from './recovery_due_diligence';
import { toolCallHealthJudge } from './tool_call_health';

export {
  MEMORY_READ_JUDGE_VERSION,
  MEMORY_WRITE_JUDGE_VERSION,
  memoryReadJudge,
  memoryReadJudgeReferenceDataSchema,
  memoryWriteJudge,
  memoryWriteJudgeReferenceDataSchema,
  READ_JUDGE_EVALUATOR_NAME,
  WRITE_JUDGE_EVALUATOR_NAME,
  type MemoryReadJudgeReferenceData,
  type MemoryWriteJudgeReferenceData,
};

/** The reference-free judges ported from Deductive's `judge_rca_scores`. */
export const referenceFreeJudges: readonly RegisteredEvaluatorDefinition[] = [
  rcaRewardJudge,
  investigationProcessJudge,
  conclusionQualityJudge,
  missingDataJudge,
  toolCallHealthJudge,
];

/** Reference-based judges ported from Deductive's alert-outcome scoring. */
export const alertOutcomeJudges: readonly RegisteredEvaluatorDefinition[] = [
  alertOutcomeRcaAccuracyJudge,
  alertOutcomeBenignClassificationJudge,
  alertOutcomeRcaReportingGapJudge,
];

/** Reference-free judges of the alert-recovery round's own analysis. */
export { recoveryDueDiligenceJudges };

/** Judges of how an investigation used the Wiki pages, Semantic Memories and Decision Trees it opened. */
export const knowledgeUseJudges: readonly RegisteredEvaluatorDefinition[] = [
  wikiPagesReadJudge,
  wikiPageInfluenceJudge,
  memoryInfluenceJudge,
  decisionTreeInfluenceJudge,
];

/** The memory read and write evaluators scored at the end of `agent_optimize`. */
export const memoryJudges: readonly RegisteredEvaluatorDefinition[] = [
  memoryReadJudge as RegisteredEvaluatorDefinition,
  memoryWriteJudge as RegisteredEvaluatorDefinition,
];

/** All online eval judges Nightshift registers with the evals plugin. */
export const onlineEvalJudges: readonly RegisteredEvaluatorDefinition[] = [
  ...referenceFreeJudges,
  ...alertOutcomeJudges,
  ...recoveryDueDiligenceJudges,
  ...knowledgeUseJudges,
  ...memoryJudges,
];
