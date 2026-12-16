/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// TEMPORARY (#2080): replay only. The engine must never use it: it answers every case.

import {
  TRIAGER_ANSWER_LIMITS,
  TRIAGER_SEVERITY_FLOOR,
} from '../../../common/detection_triager_answer';
import type { DetectionTriagerRunner } from '../../agents/detection_triager/detection_triager_runner';
import { DETECTION_TRIAGER_INSTRUCTIONS_VERSION } from '../../agents/detection_triager';

/**
 * A runner that asks no model: it answers every case at the severity floor, joins nothing and
 * marks every evidence item `inconclusive`, so a replay runs end to end without a connector.
 */
export const replayStubRunner: DetectionTriagerRunner = async ({ judgeCase }) => {
  const { signal, evidence } = judgeCase;
  return {
    status: 'answered',
    answer: {
      verdicts: evidence.map(({ id }) => ({
        evidence_id: id,
        verdict: 'inconclusive',
        note: 'Stub runner: no model was asked.',
      })),
      severity: TRIAGER_SEVERITY_FLOOR,
      severity_reason: 'Stub runner: the severity floor.',
      title: signal.title.slice(0, TRIAGER_ANSWER_LIMITS.title_max_length),
      summary: signal.description.slice(0, TRIAGER_ANSWER_LIMITS.text_max_length),
    },
    corrections: [],
    instructions_version: DETECTION_TRIAGER_INSTRUCTIONS_VERSION,
  };
};
