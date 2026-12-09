/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DREAMING_EVENTS_DATED_SHARE_EVALUATOR,
  DREAMING_EVENTS_TOTAL_COST_EVALUATOR,
  EVALUATOR_NAME,
} from './constants';
import type { DreamingEventsOutput } from './dreaming_events';
import type { PersistedScoreLike, TaskRunLike } from './run_checks';

/** The scores a run must have persisted: the dates, the answer, and what it cost. */
const REQUIRED_SCORES = [
  DREAMING_EVENTS_DATED_SHARE_EVALUATOR,
  EVALUATOR_NAME,
  DREAMING_EVENTS_TOTAL_COST_EVALUATOR,
];

export interface DreamingRunAssessment {
  knowledgeCount: number;
  persistedScored: number;
  problems: string[];
}

const asOutput = (output: unknown): DreamingEventsOutput | undefined =>
  typeof output === 'object' && output !== null && 'taskStatus' in output
    ? (output as DreamingEventsOutput)
    : undefined;

/**
 * Checks the spike after an experiment: the one run produced knowledge, and its dated share was
 * persisted to the score store. A failed score export only logs a warning, so the scores are read
 * back and a missing one is a problem here.
 */
export const assessDreamingRun = ({
  questionId,
  runs,
  persistedScores,
}: {
  questionId: string;
  runs: readonly TaskRunLike[];
  persistedScores: readonly PersistedScoreLike[];
}): DreamingRunAssessment => {
  const problems: string[] = [];
  if (runs.length !== 1) {
    problems.push(`Expected one run, found ${runs.length}`);
  }
  const output = asOutput(runs[0]?.output);
  if (!output) {
    problems.push('missing task output');
  } else if (output.taskStatus !== 'ok') {
    problems.push(`task error: ${output.errorMessage ?? 'unknown'}`);
  }
  const knowledgeCount = output?.knowledge?.length ?? 0;
  if (output?.taskStatus === 'ok' && knowledgeCount === 0) {
    problems.push('dreaming wrote no knowledge');
  }

  const persisted = persistedScores.filter(({ evaluator }) =>
    REQUIRED_SCORES.includes(evaluator.name)
  );
  const hasScore = (name: string) =>
    persisted.some(
      ({ example, evaluator }) =>
        evaluator.name === name && example.id === questionId && typeof evaluator.score === 'number'
    );
  for (const name of REQUIRED_SCORES) {
    if (!hasScore(name)) {
      problems.push(`${name} score not found in the score store`);
    }
  }
  const persistedScored = REQUIRED_SCORES.filter(hasScore).length;
  const foreignIds = persisted.map(({ example }) => example.id).filter((id) => id !== questionId);
  if (foreignIds.length > 0) {
    problems.push(
      `Persisted scores carry unexpected example IDs: ${[...new Set(foreignIds)].join(', ')}`
    );
  }

  return { knowledgeCount, persistedScored, problems };
};
