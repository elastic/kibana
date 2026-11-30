/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvidenceRound } from '@kbn/evals-plugin/server';
import type { RunJudgePrompt } from './run_judge_prompt';
import type { EarlierRound } from './recovery_reference_data';

export interface RecoveryJudgeContext {
  round: EvidenceRound;
  earlierRounds?: EarlierRound[];
  runPrompt: RunJudgePrompt;
}
