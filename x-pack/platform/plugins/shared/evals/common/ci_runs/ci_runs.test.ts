/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  buildCiRunEnv,
  buildCiRunMessage,
  ciRunRequestSchema,
  saveCiTokenRequestSchema,
  toBuildkiteBranch,
  type CiRunRequest,
} from './ci_runs';

const baseRequest: CiRunRequest = {
  ref: { type: 'branch', branch: 'main' },
  suite_ids: ['nightshift-investigations'],
  model_groups: ['eis/anthropic-claude-5.5-sonnet'],
};

describe('buildCiRunEnv', () => {
  it('maps the minimal request and flags EIS models', () => {
    expect(buildCiRunEnv(baseRequest, { suites: [], triggeredBy: 'jdoe' })).toEqual({
      EVAL_SUITE_ID: 'nightshift-investigations',
      EVAL_MODEL_GROUPS: 'eis/anthropic-claude-5.5-sonnet',
      EVAL_INCLUDE_EIS_MODELS: '1',
      EVAL_TRIGGERED_BY: 'jdoe',
    });
  });

  it('maps every optional field', () => {
    const env = buildCiRunEnv(
      {
        ...baseRequest,
        suite_ids: ['smoke-tests', 'streams'],
        model_groups: ['openrouter/openai-gpt-5.4', 'eis/openai-gpt-5.4'],
        judge_connector_id: 'eis-openai-gpt-6-sol',
        grep: 'product documentation',
        repetitions: 2,
        concurrency: 8,
        space_ids: ['default', 'nightshift'],
        kibana_build_id: '0190c1a2-1b2c-4d3e-8f90-123456789abc',
        slack_channel: '#my-channel',
      },
      { suites: [], triggeredBy: 'jdoe' }
    );

    expect(env).toEqual({
      EVAL_SUITE_ID: 'smoke-tests,streams',
      EVAL_MODEL_GROUPS: 'openrouter/openai-gpt-5.4,eis/openai-gpt-5.4',
      EVAL_INCLUDE_EIS_MODELS: '1',
      EVAL_CONNECTOR_ID: 'eis-openai-gpt-6-sol',
      EVAL_GREP: 'product documentation',
      EVAL_REPETITIONS: '2',
      EVAL_CONCURRENCY: '8',
      EVAL_SPACE_IDS: 'default,nightshift',
      KIBANA_BUILD_ID: '0190c1a2-1b2c-4d3e-8f90-123456789abc',
      EVAL_SLACK_NOTIFICATION_CHANNEL: '#my-channel',
      EVAL_TRIGGERED_BY: 'jdoe',
    });
  });

  it('falls back to the default judge of a single suite', () => {
    const env = buildCiRunEnv(
      { ...baseRequest, model_groups: ['openrouter/openai-gpt-5.4'] },
      {
        suites: [{ id: 'nightshift-investigations', default_judge: 'eis-abc-1' }],
        triggeredBy: 'jdoe',
      }
    );

    expect(env.EVAL_CONNECTOR_ID).toBe('eis-abc-1');
    expect(env.EVAL_INCLUDE_EIS_MODELS).toBe('1');
  });

  it('does not apply a default judge when several suites run', () => {
    const env = buildCiRunEnv(
      {
        ...baseRequest,
        suite_ids: ['a', 'b'],
        model_groups: ['openrouter/openai-gpt-5.4'],
      },
      { suites: [{ id: 'a', default_judge: 'eis-abc-1' }], triggeredBy: 'jdoe' }
    );

    expect(env.EVAL_CONNECTOR_ID).toBeUndefined();
    expect(env.EVAL_INCLUDE_EIS_MODELS).toBeUndefined();
  });

  it('prefers an explicit judge over the suite default', () => {
    const env = buildCiRunEnv(
      { ...baseRequest, judge_connector_id: 'eis-explicit' },
      {
        suites: [{ id: 'nightshift-investigations', default_judge: 'eis-default' }],
        triggeredBy: 'x',
      }
    );

    expect(env.EVAL_CONNECTOR_ID).toBe('eis-explicit');
  });
});

describe('toBuildkiteBranch', () => {
  it('uses the branch name as-is', () => {
    expect(toBuildkiteBranch({ type: 'branch', branch: 'feature/x' })).toBe('feature/x');
  });

  it('maps a pull request to its head ref', () => {
    expect(toBuildkiteBranch({ type: 'pull_request', number: 123 })).toBe('refs/pull/123/head');
  });
});

describe('buildCiRunMessage', () => {
  it('names the suites, models and user', () => {
    expect(buildCiRunMessage(baseRequest, 'jdoe')).toBe(
      'nightshift-investigations on eis/anthropic-claude-5.5-sonnet (Evals UI, jdoe)'
    );
  });

  it('uses the title the user gave', () => {
    expect(buildCiRunMessage({ ...baseRequest, title: 'Prompt v2 vs main' }, 'jdoe')).toBe(
      'Prompt v2 vs main'
    );
  });
});

describe('saveCiTokenRequestSchema', () => {
  it.each(['bkua_0123abcDEF', 'pBK3o3qDr.x/y+z=', '  bkua_trailing_newline\n'])(
    'accepts %j',
    (token) => {
      expect(saveCiTokenRequestSchema.safeParse({ token }).success).toBe(true);
    }
  );

  it.each(['two words', 'line\nbreak', 'tab\tinside', ''])('rejects %j', (token) => {
    expect(saveCiTokenRequestSchema.safeParse({ token }).success).toBe(false);
  });
});

describe('ciRunRequestSchema', () => {
  it('accepts a valid request', () => {
    expect(ciRunRequestSchema.safeParse(baseRequest).success).toBe(true);
  });

  it.each([
    ['a quote in grep', { grep: 'foo" bar' }],
    ['a dollar sign in grep', { grep: '${SECRET}' }],
    ['a newline in grep', { grep: 'a\nb' }],
    ['too many repetitions', { repetitions: 6 }],
    ['an invalid Slack channel', { slack_channel: '#bad channel' }],
    ['a non-UUID Kibana build id', { kibana_build_id: 'latest' }],
    ['a branch with ".."', { ref: { type: 'branch', branch: 'a/../b' } }],
    ['a suite id with spaces', { suite_ids: ['bad suite'] }],
    ['too many suites', { suite_ids: ['a', 'b', 'c', 'd'] }],
  ])('rejects %s', (_label, override) => {
    expect(ciRunRequestSchema.safeParse({ ...baseRequest, ...override }).success).toBe(false);
  });
});
