/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CiRunJob } from '../../common/ci_runs/ci_runs';
import { combineStates, parseEvalStepLabel, toCiRunSuites, toMetaDataKeySlug } from './run_results';

const job = (id: string, label: string, state: string): CiRunJob => ({ id, label, state });

describe('parseEvalStepLabel', () => {
  it('reads suite, connector and shard from an eval step label', () => {
    expect(
      parseEvalStepLabel(
        'LLM Evals: nightshift-investigations / eis-openai-gpt-6-sol [orcabench-1-of-5]'
      )
    ).toEqual({
      suiteId: 'nightshift-investigations',
      connectorId: 'eis-openai-gpt-6-sol',
      shardId: 'orcabench-1-of-5',
    });
    expect(parseEvalStepLabel('LLM Evals: smoke-tests / eis-openai-gpt-5.4')).toEqual({
      suiteId: 'smoke-tests',
      connectorId: 'eis-openai-gpt-5.4',
    });
  });

  it('ignores other steps', () => {
    expect(parseEvalStepLabel('LLM Evals: smoke-tests (on-demand)')).toBeUndefined();
    expect(parseEvalStepLabel('LLM Evals: smoke-tests (suite owner notify)')).toBeUndefined();
    expect(parseEvalStepLabel('🧑‍🏭 Build Kibana Distribution')).toBeUndefined();
  });
});

describe('toMetaDataKeySlug', () => {
  it('matches the slug run_suite.sh uses', () => {
    expect(toMetaDataKeySlug('eis-openai-gpt-5.4')).toBe('eis-openai-gpt-5-4');
    expect(toMetaDataKeySlug('Orcabench 1/5')).toBe('orcabench-1-5');
  });
});

describe('combineStates', () => {
  it.each([
    [[], 'waiting'],
    [['passed', 'passed'], 'passed'],
    [['passed', 'running'], 'running'],
    [['passed', 'scheduled'], 'scheduled'],
    [['failed', 'failed'], 'failed'],
    [['failed', 'canceled'], 'failed'],
    [['running', 'failed'], 'failing'],
    [['passed', 'canceled'], 'canceled'],
    [['timed_out', 'passed'], 'partially_failed'],
    [['partially_failed', 'passed'], 'partially_failed'],
    [['partially_failed', 'failed'], 'partially_failed'],
  ])('combines %j into %s', (states, expected) => {
    expect(combineStates(states)).toBe(expected);
  });
});

describe('toCiRunSuites without suite steps', () => {
  it.each([
    [undefined, 'waiting'],
    ['running', 'waiting'],
    ['canceled', 'canceled'],
    ['failed', 'not_run'],
    ['passed', 'not_run'],
  ])('reports a build in state %s as %s', (buildState, expected) => {
    const { suites } = toCiRunSuites({ suiteIds: ['smoke'], jobs: [], buildState });
    expect(suites[0].state).toBe(expected);
  });
});

describe('toCiRunSuites', () => {
  it('groups eval steps by suite and model and attaches failure details', () => {
    const { suites, otherJobs } = toCiRunSuites({
      suiteIds: ['nightshift-investigations', 'smoke-tests'],
      jobs: [
        job('pre', '👨‍🔧 Pre-Build', 'passed'),
        job('fan', 'LLM Evals: nightshift-investigations (on-demand)', 'passed'),
        job('a', 'LLM Evals: nightshift-investigations / eis-gpt-5.4 [shard-1]', 'passed'),
        job('b', 'LLM Evals: nightshift-investigations / eis-gpt-5.4 [shard-2]', 'failed'),
        job('c', 'LLM Evals: nightshift-investigations / eis-claude', 'running'),
      ],
      metaData: {
        'kbn-evals:suite-failure-log:nightshift-investigations:eis-gpt-5-4:shard-2': 'Error: boom',
        'kbn-evals:triage:nightshift-investigations': '*Failing models:* eis-gpt-5.4',
        'kbn-evals:execution-id:nightshift-investigations:eis-claude':
          'bk-1::nightshift-investigations::claude',
      },
      resultLinks: [
        { suite_id: 'nightshift-investigations', model: 'claude', url: 'https://k/claude' },
        {
          suite_id: 'nightshift-investigations',
          model: 'gpt-5.4',
          shard_id: 'shard-1',
          url: 'https://k/experiments/e1?execution_id=bk-1::nightshift-investigations::gpt-5.4',
        },
        {
          suite_id: 'nightshift-investigations',
          model: 'gpt-5.4',
          shard_id: 'shard-2',
          url: 'https://k/experiments/e2?execution_id=bk-1::nightshift-investigations::gpt-5.4',
        },
        { suite_id: 'smoke-tests', model: 'claude', url: 'https://k/other-suite' },
      ],
    });

    expect(otherJobs.map(({ id }) => id)).toEqual(['pre', 'fan']);
    expect(suites).toEqual([
      {
        suite_id: 'nightshift-investigations',
        // One model is partially failed and another is still running.
        state: 'failing',
        triage: '*Failing models:* eis-gpt-5.4',
        cells: [
          {
            connector_id: 'eis-gpt-5.4',
            state: 'partially_failed',
            shards: [
              { id: 'a', label: expect.any(String), state: 'passed', shard_id: 'shard-1' },
              {
                id: 'b',
                label: expect.any(String),
                state: 'failed',
                shard_id: 'shard-2',
                failure_log: 'Error: boom',
              },
            ],
            // Matched on the connector id (no recorded execution id); both shards share one
            // execution, so a single link is kept.
            result_links: [
              {
                suite_id: 'nightshift-investigations',
                model: 'gpt-5.4',
                url: 'https://k/experiments/e1?execution_id=bk-1::nightshift-investigations::gpt-5.4',
              },
            ],
          },
          {
            connector_id: 'eis-claude',
            state: 'running',
            shards: [{ id: 'c', label: expect.any(String), state: 'running' }],
            execution_id: 'bk-1::nightshift-investigations::claude',
            result_links: [
              { suite_id: 'nightshift-investigations', model: 'claude', url: 'https://k/claude' },
            ],
          },
        ],
      },
      { suite_id: 'smoke-tests', state: 'waiting', cells: [] },
    ]);
  });
});
