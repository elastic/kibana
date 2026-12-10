/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RegisteredEvaluatorDefinition } from '@kbn/evals-plugin/server';
import { alertOutcomeBenignClassificationJudge } from './online/alert_outcome/benign_classification';
import { alertOutcomeRcaAccuracyJudge } from './online/alert_outcome/rca_accuracy';
import { createAlertOutcomeRcaReportingGapJudge } from './online/alert_outcome/rca_reporting_gap';
import { conclusionQualityJudge } from './online/conclusion_quality';
import { createDecisionTreeInfluenceJudge } from './online/decision_tree_influence';
import { investigationProcessJudge } from './online/investigation_process';
import { createMemoryInfluenceJudge } from './online/memory/influence';
import { memoryReadJudge } from './online/memory/read';
import { memoryWriteJudge } from './online/memory/write';
import { missingDataJudge } from './online/missing_data';
import { rcaRewardJudge } from './online/rca_reward';
import { createToolCallHealthJudge } from './online/tool_call_health';
import { createWikiPageInfluenceJudge } from './online/wiki/page_influence';
import { createWikiPagesReadJudge } from './online/wiki/pages_read';
import { recoveryJudges } from './shared/recovery_due_diligence';
import type { DatasetJudge, InvokeDatasetJudge } from './utils/dataset_judge';
import type { InvestigationEvidenceReaders } from './utils/evidence_readers';
import type { RecoveryJudgeContext } from './utils/recovery_judge_context';

type RoundDefinition =
  | RegisteredEvaluatorDefinition
  | ((readers: InvestigationEvidenceReaders) => RegisteredEvaluatorDefinition);
type DatasetJudgeFactory = (invoke: InvokeDatasetJudge) => Promise<DatasetJudge | DatasetJudge[]>;

interface OfflineRecoveryJudge extends Pick<DatasetJudge, 'name' | 'kind' | 'direction'> {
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
const investigationJudgeRegistry: readonly JudgeRegistration[] = [
  {
    reference: 'golden',
    dataset: async (invoke) =>
      (await import('./offline/goal_pass')).createGoalPassEvaluator(invoke),
  },
  {
    reference: 'golden',
    dataset: async (invoke) =>
      (await import('./offline/rca_cause_completeness')).createCauseCompletenessEvaluator(invoke),
  },
  {
    reference: 'none',
    dataset: async (invoke) =>
      (await import('./offline/rca_anti_leakage')).createAntiLeakageEvaluator(invoke),
  },
  {
    reference: 'none',
    dataset: async (invoke) =>
      (await import('./offline/truthfulness')).createTruthfulnessEvaluator(invoke),
  },
  {
    reference: 'none',
    dataset: async (invoke) =>
      (await import('./offline/decision_tree_helpfulness')).createDecisionTreeHelpfulnessEvaluator(
        invoke
      ),
  },

  { subject: 'round', reference: 'none', round: rcaRewardJudge },
  { subject: 'round', reference: 'none', round: investigationProcessJudge },
  { subject: 'round', reference: 'none', round: conclusionQualityJudge },
  { subject: 'round', reference: 'none', round: missingDataJudge },
  {
    subject: 'round',
    reference: 'none',
    round: ({ agentText }) => createToolCallHealthJudge(agentText),
    dataset: async (invoke) =>
      (await import('./offline/tool_call_health')).createToolCallHealthEvaluators(invoke),
  },
  {
    subject: 'round',
    reference: 'alert_outcome',
    round: alertOutcomeRcaAccuracyJudge,
  },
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
    round: createWikiPagesReadJudge,
  },
  {
    subject: 'round',
    reference: 'none',
    round: createWikiPageInfluenceJudge,
  },
  { subject: 'round', reference: 'none', round: createMemoryInfluenceJudge },
  { subject: 'round', reference: 'none', round: createDecisionTreeInfluenceJudge },
  { subject: 'memory', reference: 'none', round: memoryReadJudge },
  { subject: 'memory', reference: 'none', round: memoryWriteJudge },
  {
    reference: 'none',
    dataset: async (invoke) =>
      (await import('./offline/recall_usage')).createRecallUsageEvaluators(invoke),
  },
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
export const getOfflineDatasetJudges = async (
  invoke: InvokeDatasetJudge,
  options: { reference?: DatasetRegistration['reference'] } = {}
): Promise<DatasetJudge[]> => {
  const judges = await Promise.all(
    investigationJudgeRegistry.flatMap((entry) =>
      entry.dataset && (!options.reference || entry.reference === options.reference)
        ? [entry.dataset(invoke)]
        : []
    )
  );
  return judges.flat();
};

export const getOfflineRecoveryJudges = (): OfflineRecoveryJudge[] =>
  investigationJudgeRegistry.flatMap((entry) =>
    'recovery' in entry && entry.recovery ? [entry.recovery] : []
  );
