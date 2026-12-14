/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RegisteredEvaluatorDefinition } from '@kbn/evals-plugin/server';
import type { RecoveryJudgeContext } from '../../../utils/recovery_judge_context';
import { renderRound, roundEvidenceSchema } from '../../../utils/render_round';
import { runJudge } from '../../../utils/run_judge';
import { EVIDENCE_FAMILIES, familyListText, type EvidenceFamily } from './families';
import {
  RECOVERY_EVIDENCE_FAMILIES_TOOL_NAME,
  queriedFamilies,
  recoveryEvidenceFamiliesOutputSchema,
  recoveryEvidenceFamiliesPrompt,
} from './prompt';

export const RECOVERY_EVIDENCE_FAMILIES_SCORE = 'recovery_evidence_families';

export const assessEvidenceFamilies = async (
  { round, runPrompt }: RecoveryJudgeContext,
  families: readonly EvidenceFamily[]
) => {
  const output =
    round.steps.length > 0
      ? await runPrompt({
          prompt: recoveryEvidenceFamiliesPrompt,
          input: { family_list: familyListText(families), transcript: renderRound(round) },
          toolName: RECOVERY_EVIDENCE_FAMILIES_TOOL_NAME,
          outputSchema: recoveryEvidenceFamiliesOutputSchema,
        })
      : { families: [] };
  const reached = queriedFamilies(output, families, round.steps.length);
  return {
    score: reached.length / families.length,
    label: `${reached.length}/${families.length} families`,
    explanation:
      round.steps.length > 0
        ? `Queried: ${reached.join(', ') || 'none'}.`
        : 'The round made no tool calls.',
    metadata: { families: reached },
  };
};

export const recoveryEvidenceFamiliesJudge: RegisteredEvaluatorDefinition = {
  name: 'nightshift_recovery_evidence_families',
  version: '2.1.0',
  kind: 'llm',
  direction: 'maximize',
  description:
    'Reference-free: how many kinds of data a recovery round actually queried (alert documents, rule event log, APM metrics and traces, service logs, remote clusters, chat records, source code, memory), judged from what each tool call targeted. A round with no tool calls scores 0.',
  evidenceSchema: roundEvidenceSchema,
  async evaluate({ round, inferenceClient }) {
    const { score, label, explanation, metadata } = await assessEvidenceFamilies(
      {
        round,
        runPrompt: (args) => {
          if (!inferenceClient) {
            throw new Error(
              'Inference client is required for the nightshift_recovery_evidence_families judge'
            );
          }
          return runJudge({ ...args, inferenceClient });
        },
      },
      EVIDENCE_FAMILIES
    );
    return {
      scores: [
        {
          name: RECOVERY_EVIDENCE_FAMILIES_SCORE,
          score,
          label,
          explanation,
          metadata: { tags: metadata.families.map((family) => `family:${family}`) },
        },
      ],
    };
  },
};
