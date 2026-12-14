/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isTranscript } from '@kbn/evals-runner';
import type { DatasetRunResult } from '../types';

export interface CoverageGap {
  label: string;
  /** Whether the gap fails the run: multi-turn runs, and runs that never produced a result. */
  multiTurn: boolean;
}

/**
 * Finds runs that produced no result or that no evaluator scored. Multi-turn runs whose
 * transcript records a failure are reported apart: the failure is their result.
 */
export const findUncoveredRuns = ({
  runs,
  evaluationRuns,
  expectedRunCount,
}: {
  runs: DatasetRunResult['runs'];
  evaluationRuns: DatasetRunResult['evaluationRuns'];
  expectedRunCount: number;
}): { missingScores: CoverageGap[]; failedTranscripts: string[] } => {
  const scoredRuns = new Set(
    evaluationRuns
      .filter(({ result }) => typeof result?.score === 'number')
      .map(({ experimentRunId }) => experimentRunId)
  );

  const missingScores: CoverageGap[] = [];
  const failedTranscripts: string[] = [];
  const runEntries = Object.entries(runs);

  for (const [runKey, { exampleIndex, repetition, output }] of runEntries) {
    const label = `example ${exampleIndex} repetition ${repetition}`;
    const multiTurn = isTranscript(output);
    if (multiTurn && output.failure) {
      failedTranscripts.push(`${label} (${output.failure.phase})`);
      continue;
    }
    if (!scoredRuns.has(runKey)) {
      missingScores.push({ label, multiTurn });
    }
  }

  const missingRuns = expectedRunCount - runEntries.length;
  if (missingRuns > 0) {
    missingScores.push({ label: `${missingRuns} run(s) without a result`, multiTurn: true });
  }

  return { missingScores, failedTranscripts };
};
