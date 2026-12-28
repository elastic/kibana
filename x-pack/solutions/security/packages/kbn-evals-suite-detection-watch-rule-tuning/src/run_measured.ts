/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import { ExecutionStatus } from '@kbn/workflows';
import type { JudgeFailure } from './judge';
import { redactCredentials, type RuleTuningVerdict } from './workflow_task';

export type FixtureVerdict = Partial<RuleTuningVerdict> & { fixtureId: string };

/**
 * Runs one example and records its verdict. An error here (seeding, the worker, the API) is
 * not a model result and must not stop the other examples, so it becomes an unmeasured one.
 */
export const measureExample = async ({
  fixtureId,
  verdicts,
  log,
  run,
}: {
  fixtureId: string;
  verdicts: FixtureVerdict[];
  log: ToolingLog;
  run: () => Promise<RuleTuningVerdict>;
}): Promise<RuleTuningVerdict> => {
  let verdict: RuleTuningVerdict;
  try {
    verdict = await run();
  } catch (error) {
    const unmeasured = redactCredentials(error instanceof Error ? error.message : String(error));
    log.warning(`${fixtureId} is unmeasured: ${unmeasured}`);
    verdict = { executionId: '', executionStatus: ExecutionStatus.FAILED, unmeasured };
  }
  verdicts.push({ ...verdict, fixtureId });
  return verdict;
};

/**
 * Call after the scores are recorded. Fails the run when any example is unmeasured, when no
 * example produced a diagnosis, or when a judge failed to score one.
 */
export const assertRunMeasured = (
  verdicts: FixtureVerdict[],
  judgeFailures: JudgeFailure[] = []
): void => {
  const unmeasured = verdicts.filter((verdict) => verdict.unmeasured);
  const unmeasuredList = unmeasured
    .map(({ fixtureId, unmeasured: reason }) => `\n- ${fixtureId}: ${reason}`)
    .join('');
  const judgeList = judgeFailures.length
    ? `\n${judgeFailures.length} judge call(s) failed and were not scored:${judgeFailures
        .map(({ judge, fixtureId, reason }) => `\n- ${judge} on ${fixtureId}: ${reason}`)
        .join('')}`
    : '';

  if (verdicts.every((verdict) => verdict.missingProposal || verdict.unmeasured)) {
    throw new Error(
      `No diagnosis in ${verdicts.length} run(s): ${
        verdicts.length - unmeasured.length
      } scored 0 for a model failure, ${unmeasured.length} unmeasured. First failure: ${
        verdicts[0]?.missingProposal ?? verdicts[0]?.unmeasured ?? 'no run completed'
      }${unmeasuredList}${judgeList}`
    );
  }
  if (unmeasured.length > 0) {
    throw new Error(
      `${unmeasured.length} of ${verdicts.length} run(s) unmeasured and not scored:${unmeasuredList}${judgeList}`
    );
  }
  if (judgeList) {
    throw new Error(judgeList.trim());
  }
};
