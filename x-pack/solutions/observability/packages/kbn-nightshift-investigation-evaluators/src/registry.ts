/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RegisteredEvaluatorDefinition } from '@kbn/evals-plugin/server';
import { alertOutcomeBenignClassificationJudge } from './alert_outcome_benign_classification';
import { alertOutcomeRcaAccuracyJudge } from './alert_outcome_rca_accuracy';
import { createAlertOutcomeRcaReportingGapJudge } from './alert_outcome_rca_reporting_gap';
import { conclusionQualityJudge } from './conclusion_quality';
import { missingDataJudge } from './missing_data';
import { createWikiPageInfluenceJudge } from './wiki_page_influence';
import { createWikiPagesReadJudge } from './wiki_pages_read';
import { investigationProcessJudge } from './investigation_process';
import { memoryReadJudge } from './memory_read';
import { memoryWriteJudge } from './memory_write';
import { rcaRewardJudge } from './rca_reward';
import { recoveryJudges } from './recovery_due_diligence';
import { toolCallHealthJudge } from './tool_call_health';
import type { InvestigationEvidenceReaders } from './evidence_readers';
import type { RecoveryJudgeContext } from './recovery_due_diligence/types';
import type { DatasetJudge, InvokeDatasetJudge } from './dataset/judge';
import {
  createGoalPassEvaluator,
  createCauseCompletenessEvaluator,
  createAntiLeakageEvaluator,
  createTruthfulnessEvaluator,
  createDecisionTreeHelpfulnessEvaluator,
  createToolCallHealthEvaluators,
  createRecallUsageEvaluators,
} from './dataset';

type RoundDefinition =
  | RegisteredEvaluatorDefinition
  | ((readers: InvestigationEvidenceReaders) => RegisteredEvaluatorDefinition);
type DatasetJudgeFactory = (invoke: InvokeDatasetJudge) => DatasetJudge | DatasetJudge[];

interface OfflineRecoveryJudge {
  name: string;
  evaluate(context: RecoveryJudgeContext): ReturnType<DatasetJudge['evaluate']>;
}

interface RoundRegistration {
  subject: 'round' | 'recovery' | 'memory';
  reference: 'none' | 'alert_outcome';
  round: RoundDefinition;
  dataset?: DatasetJudgeFactory;
  recovery?: OfflineRecoveryJudge;
}

interface DatasetRegistration {
  reference: 'none' | 'golden';
  dataset: DatasetJudgeFactory;
}

type JudgeRegistration = RoundRegistration | DatasetRegistration;

/** The evidence each judge needs and the implementation to run on that evidence. */
export const investigationJudgeRegistry: readonly JudgeRegistration[] = [
  { reference: 'golden', dataset: createGoalPassEvaluator },
  { reference: 'golden', dataset: createCauseCompletenessEvaluator },
  { reference: 'none', dataset: createAntiLeakageEvaluator },
  { reference: 'none', dataset: createTruthfulnessEvaluator },
  { reference: 'none', dataset: createDecisionTreeHelpfulnessEvaluator },

  { subject: 'round', reference: 'none', round: rcaRewardJudge },
  { subject: 'round', reference: 'none', round: investigationProcessJudge },
  { subject: 'round', reference: 'none', round: conclusionQualityJudge },
  { subject: 'round', reference: 'none', round: missingDataJudge },
  {
    subject: 'round',
    reference: 'none',
    round: toolCallHealthJudge,
    dataset: createToolCallHealthEvaluators,
  },
  { subject: 'round', reference: 'alert_outcome', round: alertOutcomeRcaAccuracyJudge },
  {
    subject: 'round',
    reference: 'alert_outcome',
    round: alertOutcomeBenignClassificationJudge,
  },
  {
    subject: 'round',
    reference: 'alert_outcome',
    round: ({ isEvidenceToolCall }) => createAlertOutcomeRcaReportingGapJudge(isEvidenceToolCall),
  },
  ...recoveryJudges.map(({ online, offline }) => ({
    subject: 'recovery' as const,
    reference: 'none' as const,
    round: online,
    recovery: offline,
  })),
  {
    subject: 'round',
    reference: 'none',
    round: ({ collectWikiPageReads }) => createWikiPagesReadJudge(collectWikiPageReads),
  },
  {
    subject: 'round',
    reference: 'none',
    round: ({ collectWikiPageReads }) => createWikiPageInfluenceJudge(collectWikiPageReads),
  },
  { subject: 'memory', reference: 'none', round: memoryReadJudge },
  { subject: 'memory', reference: 'none', round: memoryWriteJudge },
  { reference: 'none', dataset: createRecallUsageEvaluators },
];

/** Round definitions can be registered with the runtime or run against a recorded round. */
export const getInvestigationRoundJudges = (
  readers: InvestigationEvidenceReaders,
  options: {
    reference?: RoundRegistration['reference'];
    subject?: RoundRegistration['subject'];
  } = {}
): RegisteredEvaluatorDefinition[] =>
  investigationJudgeRegistry.flatMap((entry) => {
    if (
      !('round' in entry) ||
      (options.subject && entry.subject !== options.subject) ||
      (options.reference && entry.reference !== options.reference)
    ) {
      return [];
    }
    const { round } = entry;
    return [typeof round === 'function' ? round(readers) : round];
  });

/** Creates the judges used by offline investigation experiments, including their per-run caches. */
export const getOfflineDatasetJudges = (
  invoke: InvokeDatasetJudge,
  options: { reference?: DatasetRegistration['reference'] } = {}
): DatasetJudge[] =>
  investigationJudgeRegistry.flatMap((entry) =>
    entry.dataset && (!options.reference || entry.reference === options.reference)
      ? entry.dataset(invoke)
      : []
  );

export const getOfflineRecoveryJudges = () =>
  investigationJudgeRegistry.flatMap((entry) =>
    'recovery' in entry && entry.recovery ? [entry.recovery] : []
  );
