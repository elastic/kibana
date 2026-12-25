/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CI_DEFAULT_JUDGE, type CiRunDetail, type CiSuite } from '../../common/ci_runs/ci_runs';
import { withShardJudges } from './shard_judges';

const suite = (overrides: Partial<CiSuite>): CiSuite =>
  ({
    id: 'nightshift',
    name: 'Nightshift',
    default_model_groups: [],
    weekly_model_groups: [],
    shard_judges: [{ shard_id: 'golden', judge: 'eis-pinned' }],
    ...overrides,
  }) as CiSuite;

const detail = (judge?: string): CiRunDetail =>
  ({
    settings: { suite_ids: ['nightshift'], model_groups: [], judge_connector_id: judge },
    suites: [
      {
        suite_id: 'nightshift',
        state: 'passed',
        cells: [
          {
            connector_id: 'eis-a',
            state: 'passed',
            result_links: [],
            shards: [
              { id: '1', label: 'a', state: 'passed', shard_id: 'golden' },
              { id: '2', label: 'b', state: 'passed', shard_id: 'probes' },
            ],
          },
        ],
      },
    ],
  }) as unknown as CiRunDetail;

const judgesOf = (result: CiRunDetail) =>
  result.suites[0].cells[0].shards.map(({ judge, judge_source: source }) => [judge, source]);

describe('withShardJudges', () => {
  it("uses the shard's pinned judge, then the run's judge", () => {
    expect(judgesOf(withShardJudges(detail('eis-run'), [suite({})]))).toEqual([
      ['eis-pinned', 'shard'],
      ['eis-run', 'run'],
    ]);
  });

  it("falls back to the suite's default judge, then CI's default judge", () => {
    expect(judgesOf(withShardJudges(detail(), [suite({ default_judge: 'eis-suite' })]))[1]).toEqual(
      ['eis-suite', 'suite']
    );
    expect(judgesOf(withShardJudges(detail(), [suite({})]))[1]).toEqual([
      CI_DEFAULT_JUDGE,
      'ci_default',
    ]);
  });
});
