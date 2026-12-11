/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CiRunDetail, CiRunShard } from '../../common/ci_runs/ci_runs';
import {
  EXPLAIN_MODEL_ID,
  buildExplainContext,
  buildExplainInput,
  createExplanationCache,
  normalizeExplanation,
  resolveExplainConnector,
  toCellKey,
  type CellScores,
} from './explain';

describe('resolveExplainConnector', () => {
  const fixedModel = { id: EXPLAIN_MODEL_ID, name: 'GPT-6 Luna' };
  const fallback = { id: 'default', name: 'Default' };

  it('uses GPT-6 Luna by default', async () => {
    const getConnectorById = jest.fn().mockResolvedValue(fixedModel);
    const getDefaultConnector = jest.fn().mockResolvedValue(fallback);
    await expect(resolveExplainConnector({ getConnectorById, getDefaultConnector })).resolves.toBe(
      fixedModel
    );
    expect(EXPLAIN_MODEL_ID).toBe('.openai-gpt-6-luna-chat_completion');
    expect(getConnectorById).toHaveBeenCalledWith(EXPLAIN_MODEL_ID);
    expect(getDefaultConnector).not.toHaveBeenCalled();
  });

  it('falls back to the default connector when GPT-6 Luna is unavailable', async () => {
    const getConnectorById = jest.fn().mockRejectedValue(new Error('not found'));
    const getDefaultConnector = jest.fn().mockResolvedValue(fallback);
    await expect(resolveExplainConnector({ getConnectorById, getDefaultConnector })).resolves.toBe(
      fallback
    );
  });

  it('uses a requested connector as is', async () => {
    const requested = { id: 'other', name: 'Other' };
    const getConnectorById = jest.fn().mockResolvedValue(requested);
    const getDefaultConnector = jest.fn();
    await expect(
      resolveExplainConnector({ requestedId: 'other', getConnectorById, getDefaultConnector })
    ).resolves.toBe(requested);
    expect(getConnectorById).toHaveBeenCalledWith('other');
    expect(getDefaultConnector).not.toHaveBeenCalled();
  });
});

const shard = (overrides: Partial<CiRunShard>): CiRunShard => ({
  id: 'job',
  label: 'LLM Evals: smoke / eis-a',
  state: 'passed',
  ...overrides,
});

const detail: CiRunDetail = {
  pipeline: 'on_demand',
  number: 42,
  id: 'build-uuid',
  web_url: 'https://buildkite.com/x/42',
  state: 'failed',
  outcome_state: 'failed',
  branch: 'main',
  message: 'Nightly smoke',
  source: 'evals-ui',
  suite_ids: ['smoke', 'other'],
  model_groups: ['eis/a'],
  settings: { suite_ids: ['smoke', 'other'], model_groups: ['eis/a'] },
  suites: [
    {
      suite_id: 'smoke',
      state: 'failed',
      triage: 'Triage: eis-a failed on assertions',
      cells: [
        {
          connector_id: 'eis-a',
          state: 'failed',
          execution_id: 'bk-build-uuid::smoke::a',
          result_links: [],
          shards: [
            shard({ id: 'ok', shard_id: 'golden', state: 'passed' }),
            shard({
              id: 'bad',
              shard_id: 'probes',
              state: 'failed',
              failure_log:
                'connecting to https://elastic:changeme@localhost:9200\nError: expect(received).toEqual(expected)',
            }),
          ],
        },
      ],
    },
    { suite_id: 'other', state: 'not_run', cells: [] },
  ],
  other_jobs: [{ id: 'kb', label: 'Build Kibana Distribution', state: 'passed' }],
};

const scores = new Map<string, CellScores>([
  [
    toCellKey('smoke', 'eis-a'),
    {
      current: [{ evaluator: 'correctness', mean: 0.8, count: 10 }],
      baseline: [{ evaluator: 'correctness', mean: 0.9, count: 12 }],
      baselineRun: {
        execution_id: 'bk-daily::smoke::a',
        schedule: 'daily',
        build_number: 77,
        created_at: '2026-12-08T03:00:00Z',
      },
    },
  ],
]);

describe('explanation focus', () => {
  const cellRequest = { scope: 'cell', suite_id: 'smoke', connector_id: 'eis-a' } as const;

  it('leaves scores out when explaining failures', () => {
    const context = buildExplainContext({
      detail,
      request: { ...cellRequest, focus: 'failures' },
      scores,
    });
    expect(context).not.toContain('Scores');
    expect(context).toContain('Error: expect(received).toEqual(expected)');
    expect(buildExplainInput({ scope: 'cell', focus: 'failures' }, context)).toContain(
      'Do not discuss scores or main.'
    );
  });

  it('leaves logs out when comparing scores', () => {
    const context = buildExplainContext({
      detail,
      request: { ...cellRequest, focus: 'scores' },
      scores,
    });
    expect(context).toContain('vs main 0.900');
    expect(context).not.toContain('connecting to');
    expect(buildExplainInput({ scope: 'cell', focus: 'scores' }, context)).toContain(
      'Compare this model'
    );
  });
});

describe('buildExplainContext', () => {
  it('describes one step with its rule-based category and redacted log', () => {
    const context = buildExplainContext({
      detail,
      request: { scope: 'shard', suite_id: 'smoke', connector_id: 'eis-a', job_id: 'bad' },
      scores,
    });

    expect(context).toContain('Step shard probes: failed');
    expect(context).toContain('Rule-based category: assertion');
    expect(context).toContain('https://[redacted]@localhost:9200');
    expect(context).not.toContain('changeme');
    expect(context).not.toContain('shard golden');
    expect(context).not.toContain('Suite other');
  });

  it('compares a model with the latest main run', () => {
    const context = buildExplainContext({
      detail,
      request: { scope: 'cell', suite_id: 'smoke', connector_id: 'eis-a' },
      scores,
    });

    expect(context).toContain('correctness: 0.800 (n=10) vs main 0.900 (-0.100)');
    expect(context).toContain('compared with the latest daily run on main, build #77, 2026-12-08');
    expect(context).toContain('Pipeline triage summary:');
    expect(context).toContain('Step shard golden: passed');
  });

  it('says scores live in the golden cluster instead of implying the export failed', () => {
    const remote: CiRunDetail = {
      ...detail,
      suites: [
        {
          ...detail.suites[0],
          cells: [
            {
              ...detail.suites[0].cells[0],
              result_links: [
                { suite_id: 'smoke', model: 'a', url: 'https://golden.kb.example.com/app/evals/x' },
              ],
            },
          ],
        },
      ],
    };
    const context = buildExplainContext({
      detail: remote,
      request: { scope: 'cell', suite_id: 'smoke', connector_id: 'eis-a' },
      scores: new Map(),
    });

    expect(context).toContain('exported to the evals golden cluster (golden.kb.example.com)');
    expect(context).not.toContain('none found');
  });

  it('lists the other models of the suite for a single model', () => {
    const twoModels: CiRunDetail = {
      ...detail,
      state: 'failed',
      outcome_state: 'partially_failed',
      suites: [
        {
          ...detail.suites[0],
          cells: [
            { ...detail.suites[0].cells[0], connector_id: 'eis-b', state: 'passed' },
            detail.suites[0].cells[0],
          ],
        },
      ],
    };
    const context = buildExplainContext({
      detail: twoModels,
      request: { scope: 'cell', suite_id: 'smoke', connector_id: 'eis-b' },
      scores: new Map(),
    });

    expect(context).toContain('State: partially_failed (Buildkite reports failed)');
    expect(context).toContain('Other models in this suite (not in scope): eis-a: failed');
    expect(context).toContain('Models run: eis-b, eis-a');
  });

  it('covers every suite for the run, including ones that never got steps', () => {
    const context = buildExplainContext({ detail, request: { scope: 'run' }, scores });

    expect(context).toContain('Suite smoke: failed');
    expect(context).toContain('Suite other: not_run');
    expect(context).toContain('No steps were created for this suite.');
  });
});

describe('normalizeExplanation', () => {
  it('keeps at most three evidence items and next steps', () => {
    const explanation = normalizeExplanation({
      outcome: 'failed',
      headline: 'h',
      summary: 's',
      cause: 'test_assertion',
      evidence: ['1', '2', '3', '4'],
      next_steps: ['a', 'b', 'c', 'd'],
      confidence: 'high',
    });
    expect(explanation.evidence).toEqual(['1', '2', '3']);
    expect(explanation.next_steps).toEqual(['a', 'b', 'c']);
  });
});

describe('createExplanationCache', () => {
  it('returns entries until they expire', () => {
    let time = 0;
    const cache = createExplanationCache({ now: () => time });
    const key = cache.key(['connector', 'shard', 'context']);
    const value = {
      explanation: normalizeExplanation({
        outcome: 'passed',
        headline: 'h',
        summary: 's',
        cause: 'none',
        evidence: [],
        next_steps: [],
        confidence: 'medium',
      }),
      generatedAt: '2026-12-09T00:00:00Z',
    };

    cache.set(key, value);
    expect(cache.get(key)).toEqual(value);
    time += 61 * 60 * 1000;
    expect(cache.get(key)).toBeUndefined();
  });
});
