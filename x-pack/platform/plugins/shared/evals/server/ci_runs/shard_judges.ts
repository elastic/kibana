/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CI_DEFAULT_JUDGE,
  type CiRunDetail,
  type CiRunShard,
  type CiSuite,
} from '../../common/ci_runs/ci_runs';

/**
 * Adds the judge each eval step used, resolved like the pipeline does: the shard's pinned judge,
 * else the run's judge, else the suite's default judge, else CI's default judge.
 */
export const withShardJudges = (detail: CiRunDetail, suites: CiSuite[]): CiRunDetail => {
  const runJudge = detail.settings.judge_connector_id;

  const toJudge = (suite: CiSuite | undefined, shard: CiRunShard): CiRunShard => {
    const pinned = suite?.shard_judges.find(({ shard_id: id }) => id === shard.shard_id)?.judge;
    if (pinned) return { ...shard, judge: pinned, judge_source: 'shard' };
    if (runJudge) return { ...shard, judge: runJudge, judge_source: 'run' };
    if (suite?.default_judge) {
      return { ...shard, judge: suite.default_judge, judge_source: 'suite' };
    }
    return { ...shard, judge: CI_DEFAULT_JUDGE, judge_source: 'ci_default' };
  };

  return {
    ...detail,
    suites: detail.suites.map((suiteResult) => {
      const suite = suites.find(({ id }) => id === suiteResult.suite_id);
      return {
        ...suiteResult,
        cells: suiteResult.cells.map((cell) => ({
          ...cell,
          shards: cell.shards.map((shard) => toJudge(suite, shard)),
        })),
      };
    }),
  };
};
