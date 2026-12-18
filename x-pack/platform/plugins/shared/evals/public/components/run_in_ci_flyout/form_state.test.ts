/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CiModel, CiSuite } from '../../../common/ci_runs/ci_runs';
import {
  INITIAL_FORM_STATE,
  applySuiteDefaults,
  formStateFromRun,
  getJudgeOptions,
  getModelGroupOptions,
  getShardJudges,
  summarizeShardIds,
  toCiRunRef,
  validateRunInCiForm,
} from './form_state';
import { CI_DEFAULT_JUDGE } from '../../../common/ci_runs/ci_runs';
import { formMessages } from './translations';

const suites: CiSuite[] = [
  {
    id: 'nightshift-investigations',
    name: 'Nightshift Investigations',
    tags: [],
    default_model_groups: ['eis/anthropic-claude-5.5-sonnet'],
    weekly_model_groups: ['eis/openai-gpt-5.6-sol'],
    shard_judges: [],
  },
  {
    id: 'agent-builder-regression',
    name: 'Agent Builder Regression',
    tags: [],
    default_model_groups: [],
    weekly_model_groups: [],
    shard_judges: [],
    default_judge: 'eis-suite-judge',
  },
  {
    id: 'smoke-tests',
    name: 'Smoke tests',
    tags: [],
    default_model_groups: ['eis/openai-gpt-5.4'],
    weekly_model_groups: [],
    shard_judges: [],
  },
];

const models: CiModel[] = [
  { name: 'GPT-5.4', model_group: 'eis/openai-gpt-5.4', connector_id: 'eis-openai-gpt-5-4' },
  { name: 'GPT-6 Sol', model_group: 'eis/openai-gpt-6-sol', connector_id: 'eis-openai-gpt-6-sol' },
];

const values = (options: Array<{ value: string }>) => options.map(({ value }) => value);

describe('toCiRunRef', () => {
  it('reads a pull request number with or without #', () => {
    expect(
      toCiRunRef({ ...INITIAL_FORM_STATE, refType: 'pull_request', pullRequest: '#123' })
    ).toEqual({ type: 'pull_request', number: 123 });
  });

  it('is undefined for an incomplete pull request number', () => {
    expect(
      toCiRunRef({ ...INITIAL_FORM_STATE, refType: 'pull_request', pullRequest: '12a' })
    ).toBeUndefined();
  });
});

describe('validateRunInCiForm', () => {
  it('builds a request from filled-in fields', () => {
    expect(
      validateRunInCiForm({
        ...INITIAL_FORM_STATE,
        suiteIds: ['smoke-tests'],
        modelGroups: ['eis/openai-gpt-5.4'],
        repetitions: '2',
        spaceIds: 'default, nightshift',
      })
    ).toEqual({
      valid: true,
      request: {
        ref: { type: 'branch', branch: 'main' },
        suite_ids: ['smoke-tests'],
        model_groups: ['eis/openai-gpt-5.4'],
        repetitions: 2,
        space_ids: ['default', 'nightshift'],
      },
    });
  });

  it('asks for the next missing field in plain language', () => {
    expect(validateRunInCiForm(INITIAL_FORM_STATE)).toEqual({
      valid: false,
      kind: 'incomplete',
      message: formMessages.missingSuites,
    });
    expect(validateRunInCiForm({ ...INITIAL_FORM_STATE, suiteIds: ['smoke-tests'] })).toEqual({
      valid: false,
      kind: 'incomplete',
      message: formMessages.missingModelGroups,
    });
  });

  it('explains an invalid value without schema jargon', () => {
    expect(
      validateRunInCiForm({
        ...INITIAL_FORM_STATE,
        suiteIds: ['smoke-tests'],
        modelGroups: ['eis/openai-gpt-5.4'],
        repetitions: '9',
      })
    ).toEqual({ valid: false, kind: 'invalid', message: formMessages.invalidRepetitions });
  });
});

describe('applySuiteDefaults', () => {
  it("adds a suite's default models and judge when it is selected", () => {
    expect(
      applySuiteDefaults(INITIAL_FORM_STATE, ['nightshift-investigations'], suites)
    ).toMatchObject({
      suiteIds: ['nightshift-investigations'],
      modelGroups: ['eis/anthropic-claude-5.5-sonnet'],
    });
    expect(
      applySuiteDefaults(INITIAL_FORM_STATE, ['agent-builder-regression'], suites)
    ).toMatchObject({ modelGroups: [], judge: 'eis-suite-judge' });
  });

  it('keeps models the user chose and adds the new suite defaults', () => {
    const form = {
      ...INITIAL_FORM_STATE,
      suiteIds: ['smoke-tests'],
      modelGroups: ['openrouter/x'],
    };

    expect(
      applySuiteDefaults(form, ['smoke-tests', 'nightshift-investigations'], suites).modelGroups
    ).toEqual(['openrouter/x', 'eis/anthropic-claude-5.5-sonnet']);
  });

  it('does not re-add defaults the user removed when another suite changes', () => {
    const form = {
      ...INITIAL_FORM_STATE,
      suiteIds: ['nightshift-investigations'],
      modelGroups: [],
    };

    expect(
      applySuiteDefaults(form, ['nightshift-investigations', 'agent-builder-regression'], suites)
        .modelGroups
    ).toEqual([]);
  });

  it("takes a removed suite's defaults back but keeps the user's own models", () => {
    const selected = applySuiteDefaults(
      { ...INITIAL_FORM_STATE, modelGroups: ['openrouter/x'] },
      ['nightshift-investigations'],
      suites
    );

    expect(applySuiteDefaults(selected, [], suites).modelGroups).toEqual(['openrouter/x']);
  });

  it('keeps a default another selected suite still uses', () => {
    const shared = suites.map((suite) =>
      suite.id === 'smoke-tests'
        ? { ...suite, default_model_groups: ['eis/anthropic-claude-5.5-sonnet'] }
        : suite
    );
    const form = applySuiteDefaults(
      INITIAL_FORM_STATE,
      ['nightshift-investigations', 'smoke-tests'],
      shared
    );

    expect(applySuiteDefaults(form, ['smoke-tests'], shared).modelGroups).toEqual([
      'eis/anthropic-claude-5.5-sonnet',
    ]);
  });

  it("falls back to CI's default judge for suites without one, and clears it with no suite", () => {
    const form = applySuiteDefaults(INITIAL_FORM_STATE, ['smoke-tests'], suites);
    expect(form.judge).toBe(CI_DEFAULT_JUDGE);

    expect(applySuiteDefaults(form, ['agent-builder-regression'], suites).judge).toBe(
      'eis-suite-judge'
    );
    expect(applySuiteDefaults(form, [], suites).judge).toBe('');
  });

  it('clears the judge a removed suite filled in, but not one the user picked', () => {
    const filled = applySuiteDefaults(INITIAL_FORM_STATE, ['agent-builder-regression'], suites);
    expect(applySuiteDefaults(filled, ['smoke-tests'], suites).judge).toBe(CI_DEFAULT_JUDGE);

    const picked = { ...filled, judge: 'eis-other' };
    expect(applySuiteDefaults(picked, [], suites).judge).toBe('eis-other');
  });
});

describe('getModelGroupOptions', () => {
  it("lists the selected suite's models, then this deployment's EIS models, then the rest", () => {
    expect(values(getModelGroupOptions(models, suites, ['nightshift-investigations']))).toEqual([
      'eis/anthropic-claude-5.5-sonnet',
      'eis/openai-gpt-5.6-sol',
      'eis/openai-gpt-5.4',
      'eis/openai-gpt-6-sol',
    ]);
  });

  it('still offers models for a suite that declares none', () => {
    expect(values(getModelGroupOptions(models, suites, ['agent-builder-regression']))).toEqual([
      'eis/openai-gpt-5.4',
      'eis/openai-gpt-6-sol',
      'eis/anthropic-claude-5.5-sonnet',
      'eis/openai-gpt-5.6-sol',
    ]);
  });
});

describe('formStateFromRun', () => {
  it('prefills a pull request run with its settings', () => {
    const form = formStateFromRun({
      branch: 'refs/pull/123/head',
      pull_request: 123,
      suite_ids: ['smoke-tests'],
      model_groups: ['eis/openai-gpt-5.4'],
      settings: {
        suite_ids: ['smoke-tests'],
        model_groups: ['eis/openai-gpt-5.4'],
        judge_connector_id: 'eis-openai-gpt-6-sol',
        repetitions: 2,
        space_ids: ['default', 'nightshift'],
      },
    });

    expect(form).toMatchObject({
      refType: 'pull_request',
      pullRequest: '123',
      suiteIds: ['smoke-tests'],
      modelGroups: ['eis/openai-gpt-5.4'],
      judge: 'eis-openai-gpt-6-sol',
      repetitions: '2',
      spaceIds: 'default, nightshift',
    });
    expect(validateRunInCiForm(form).valid).toBe(true);
  });

  it('prefills a branch run', () => {
    expect(
      formStateFromRun({
        branch: 'main',
        suite_ids: ['a'],
        model_groups: ['eis/x'],
        settings: { suite_ids: ['a'], model_groups: ['eis/x'] },
      })
    ).toMatchObject({ refType: 'branch', branch: 'main', grep: '', concurrency: '' });
  });

  it('takes suites and models from the run when the build env has none, as on scheduled builds', () => {
    expect(
      formStateFromRun({
        branch: 'main',
        suite_ids: ['nightshift-investigations'],
        model_groups: ['eis/anthropic-claude-5.5-sonnet'],
        settings: { suite_ids: [], model_groups: [] },
      })
    ).toMatchObject({
      suiteIds: ['nightshift-investigations'],
      modelGroups: ['eis/anthropic-claude-5.5-sonnet'],
    });
  });
});

describe('getShardJudges', () => {
  it('groups the shards of the selected suites by judge', () => {
    const sharded: CiSuite = {
      id: 'sharded',
      name: 'Sharded',
      tags: [],
      default_model_groups: [],
      weekly_model_groups: [],
      shard_judges: [
        { shard_id: 'golden', judge: 'eis-a' },
        { shard_id: 'bench-1', judge: 'eis-b' },
        { shard_id: 'bench-2', judge: 'eis-b' },
      ],
    };

    expect(getShardJudges([...suites, sharded], ['sharded'])).toEqual([
      { judge: 'eis-a', shardIds: ['golden'] },
      { judge: 'eis-b', shardIds: ['bench-1', 'bench-2'] },
    ]);
    expect(getShardJudges([...suites, sharded], ['smoke-tests'])).toEqual([]);
  });
});

describe('getJudgeOptions', () => {
  it("lists suite default judges, CI's default judge, then a judge per EIS model", () => {
    expect(values(getJudgeOptions(models, suites))).toEqual([
      'eis-suite-judge',
      CI_DEFAULT_JUDGE,
      'eis-openai-gpt-5-4',
      'eis-openai-gpt-6-sol',
    ]);
  });
});

describe('summarizeShardIds', () => {
  const formatSet = (name: string, total: number) => `${name} (all ${total})`;

  it('collapses a complete set of numbered shards and keeps the rest as is', () => {
    expect(
      summarizeShardIds(
        [
          'golden',
          'orcabench-1-of-3',
          'orcabench-2-of-3',
          'orcabench-3-of-3',
          'probes-1-of-2',
          'reinforcement',
        ],
        formatSet
      )
    ).toEqual(['golden', 'orcabench (all 3)', 'probes-1-of-2', 'reinforcement']);
  });
});
