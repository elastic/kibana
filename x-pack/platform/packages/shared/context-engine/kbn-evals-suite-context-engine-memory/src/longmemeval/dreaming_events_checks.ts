/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DREAMING_EVENTS_ANSWERING_COST_EVALUATOR,
  DREAMING_EVENTS_DREAMING_COST_EVALUATOR,
  DREAMING_EVENTS_TOTAL_COST_EVALUATOR,
  EVALUATOR_NAME,
} from './constants';
import type { DreamingEventsOutput } from './dreaming_events';
import type { PersistedScoreLike, TaskRunLike } from './run_checks';

/** The scores each question must have persisted: the answer, and what each stage and both cost. */
const REQUIRED_SCORES = [
  EVALUATOR_NAME,
  DREAMING_EVENTS_DREAMING_COST_EVALUATOR,
  DREAMING_EVENTS_ANSWERING_COST_EVALUATOR,
  DREAMING_EVENTS_TOTAL_COST_EVALUATOR,
];

export interface DreamingRunAssessment {
  knowledgeCount: number;
  persistedScored: number;
  erroredIds: string[];
  /** Questions that needed more than one attempt, which a green run would otherwise hide. */
  retriedIds: string[];
  problems: string[];
}

const exampleIdOf = (run: TaskRunLike): string | undefined => {
  const externalId = run.metadata?.externalId;
  return typeof externalId === 'string' ? externalId : undefined;
};

const asOutput = (output: unknown): DreamingEventsOutput | undefined =>
  typeof output === 'object' && output !== null && 'taskStatus' in output
    ? (output as DreamingEventsOutput)
    : undefined;

/**
 * Checks the experiment: every selected question produced knowledge and an answer, and each of its
 * required scores was persisted. A failed score export only logs a warning, so the scores are read
 * back and a missing one is a problem here.
 */
export const assessDreamingRun = ({
  selectedIds,
  runs,
  persistedScores,
}: {
  selectedIds: readonly string[];
  runs: readonly TaskRunLike[];
  persistedScores: readonly PersistedScoreLike[];
}): DreamingRunAssessment => {
  const problems: string[] = [];
  const erroredIds: string[] = [];
  const retriedIds: string[] = [];
  const runsById = new Map(
    runs.flatMap((run) => {
      const id = exampleIdOf(run);
      return id ? [[id, run] as const] : [];
    })
  );

  let knowledgeCount = 0;
  for (const id of selectedIds) {
    const output = asOutput(runsById.get(id)?.output);
    if (!output) {
      erroredIds.push(id);
      problems.push(`${id}: missing task output`);
      continue;
    }
    if ((output.attempts ?? 1) > 1) {
      retriedIds.push(id);
    }
    if (output.taskStatus !== 'ok') {
      erroredIds.push(id);
      problems.push(`${id}: task error: ${output.errorMessage ?? 'unknown'}`);
      continue;
    }
    const count = output.knowledge?.length ?? 0;
    knowledgeCount += count;
    if (count === 0) {
      problems.push(`${id}: dreaming wrote no knowledge`);
    }
  }
  const unexpected = [...runsById.keys()].filter((id) => !selectedIds.includes(id));
  if (unexpected.length > 0) {
    problems.push(`Unexpected example IDs in runs: ${unexpected.join(', ')}`);
  }

  const persisted = persistedScores.filter(({ evaluator }) =>
    REQUIRED_SCORES.includes(evaluator.name)
  );
  const hasScore = (id: string, name: string) =>
    persisted.some(
      ({ example, evaluator }) =>
        evaluator.name === name && example.id === id && typeof evaluator.score === 'number'
    );
  let persistedScored = 0;
  for (const id of selectedIds) {
    if (erroredIds.includes(id)) {
      continue;
    }
    for (const name of REQUIRED_SCORES) {
      if (hasScore(id, name)) {
        persistedScored++;
      } else {
        problems.push(`${id}: ${name} score not found in the score store`);
      }
    }
  }
  const foreignIds = persisted
    .map(({ example }) => example.id)
    .filter((id) => !selectedIds.includes(id));
  if (foreignIds.length > 0) {
    problems.push(
      `Persisted scores carry unexpected example IDs: ${[...new Set(foreignIds)].join(', ')}`
    );
  }

  return { knowledgeCount, persistedScored, erroredIds, retriedIds, problems };
};
