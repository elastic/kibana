/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { assessCausalChecklist, recoveryCausalChecklistJudge } from './causal_checklist';
import { assessEvidenceFamilies, recoveryEvidenceFamiliesJudge } from './evidence_families';
import { EVIDENCE_FAMILIES } from './evidence_families/families';
import {
  recoveryRootCauseEvidenceJudge,
  scoreOfflineRootCauseEvidence,
} from './root_cause_evidence';
import type { RecoveryJudgeContext } from '../../utils/recovery_judge_context';

// The customer0-recovery guardrail forbids reading chat threads and incident records.
const offlineFamilies = EVIDENCE_FAMILIES.filter(({ id }) => id !== 'chat_or_incident_records');

export const recoveryJudges = [
  {
    online: recoveryCausalChecklistJudge,
    offline: {
      name: 'causal_checklist',
      kind: 'LLM',
      direction: 'maximize',
      evaluate: assessCausalChecklist,
    },
  },
  {
    online: recoveryRootCauseEvidenceJudge,
    offline: {
      name: 'root_cause_evidence',
      kind: 'LLM',
      direction: 'maximize',
      evaluate: scoreOfflineRootCauseEvidence,
    },
  },
  {
    online: recoveryEvidenceFamiliesJudge,
    offline: {
      name: 'evidence_families',
      kind: 'LLM',
      direction: 'maximize',
      evaluate: (context: RecoveryJudgeContext) => assessEvidenceFamilies(context, offlineFamilies),
    },
  },
] as const;
