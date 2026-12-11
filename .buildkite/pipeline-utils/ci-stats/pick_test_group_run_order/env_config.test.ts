/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

jest.mock('#pipeline-utils', () => ({
  getRequiredEnv: (name: string) => process.env[name] ?? `MISSING_${name}`,
  collectEnvFromLabels: () => ({}),
}));

import { MAX_MINUTES, PREVENT_SELECTIVE_TESTS_LABEL, RETRIES } from './const.ts';
import { loadRunOrderConfig } from './env_config.ts';

const TYPE_ENV = {
  BUILDKITE_BRANCH: 'main',
  BUILDKITE_PIPELINE_SLUG: 'kibana-pull-request',
};

describe('loadRunOrderConfig', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...TYPE_ENV } as NodeJS.ProcessEnv;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('defaults ftrTestChannels to {ci-on-commit} when FTR_TEST_CHANNELS is unset', () => {
    const cfg = loadRunOrderConfig();
    expect(cfg.ftrTestChannels).toEqual(new Set(['ci-on-commit']));
  });

  it('applies sensible defaults when nothing is set', () => {
    const cfg = loadRunOrderConfig();

    expect(cfg.unitType).toBe('Jest Unit Tests');
    expect(cfg.integrationType).toBe('Jest Integration Tests');
    expect(cfg.functionalType).toBe('Functional Tests');
    expect(cfg.jestUnitScript).toBeUndefined();
    expect(cfg.jestIntegrationScript).toBeUndefined();
    expect(cfg.ftrConfigsScript).toBeUndefined();
    expect(cfg.jestUnitMaxMinutes).toBe(MAX_MINUTES.JEST_UNIT_DEFAULT);
    expect(cfg.jestIntegrationMaxMinutes).toBe(MAX_MINUTES.JEST_INTEGRATION_DEFAULT);
    expect(cfg.functionalMaxMinutes).toBe(MAX_MINUTES.FUNCTIONAL_DEFAULT);
    expect(cfg.jestUnitTooLongMinutes).toBe(MAX_MINUTES.TOO_LONG);
    expect(cfg.jestIntegrationTooLongMinutes).toBe(MAX_MINUTES.TOO_LONG);
    expect(cfg.functionalTooLongMinutes).toBe(MAX_MINUTES.TOO_LONG);
    expect(cfg.limitConfigType).toEqual(['unit', 'integration', 'functional']);
    expect(cfg.limitSolutions).toBeUndefined();
    expect(cfg.ftrConfigPatterns).toBeUndefined();
    expect(cfg.statefulTestsOnly).toBe(false);
    expect(cfg.functionalMinimumIsolationMin).toBeUndefined();
    expect(cfg.ftrConfigsRetryCount).toBe(RETRIES.FTR);
    expect(cfg.jestConfigsRetryCount).toBe(RETRIES.JEST);
    expect(cfg.ftrConfigsDeps).toEqual(['build']);
    expect(cfg.jestConfigsDeps).toEqual([]);
    expect(cfg.useSelectiveTesting).toBe(false);
  });

  it('parses CSV envs and trims whitespace', () => {
    process.env.LIMIT_CONFIG_TYPE = 'unit, integration ';
    process.env.FTR_CONFIG_PATTERNS = 'a, b,c';

    const cfg = loadRunOrderConfig();

    expect(cfg.limitConfigType).toEqual(['unit', 'integration']);
    expect(cfg.ftrConfigPatterns).toEqual(['a', 'b', 'c']);
  });

  it('enables statefulTestsOnly when STATEFUL_TESTS_ONLY is set', () => {
    process.env.STATEFUL_TESTS_ONLY = 'true';
    expect(loadRunOrderConfig().statefulTestsOnly).toBe(true);
  });

  it('parses numeric envs', () => {
    process.env.JEST_UNIT_MAX_MINUTES = '12.5';
    process.env.FTR_CONFIGS_RETRY_COUNT = '3';
    process.env.FUNCTIONAL_MINIMUM_ISOLATION_MIN = '7';

    const cfg = loadRunOrderConfig();

    expect(cfg.jestUnitMaxMinutes).toBe(12.5);
    expect(cfg.ftrConfigsRetryCount).toBe(3);
    expect(cfg.functionalMinimumIsolationMin).toBe(7);
  });

  it.each([
    ['JEST_UNIT_MAX_MINUTES', 'invalid JEST_UNIT_MAX_MINUTES'],
    ['JEST_INTEGRATION_MAX_MINUTES', 'invalid JEST_INTEGRATION_MAX_MINUTES'],
    ['FUNCTIONAL_MAX_MINUTES', 'invalid FUNCTIONAL_MAX_MINUTES'],
    ['FUNCTIONAL_MINIMUM_ISOLATION_MIN', 'invalid FUNCTIONAL_MINIMUM_ISOLATION_MIN'],
    ['FTR_CONFIGS_RETRY_COUNT', 'invalid FTR_CONFIGS_RETRY_COUNT'],
    ['JEST_CONFIGS_RETRY_COUNT', 'invalid JEST_CONFIGS_RETRY_COUNT'],
  ])('throws for NaN %s', (envName, errFragment) => {
    process.env[envName] = 'not-a-number';
    expect(() => loadRunOrderConfig()).toThrow(new RegExp(errFragment));
  });

  it('rejects unknown LIMIT_CONFIG_TYPE values', () => {
    process.env.LIMIT_CONFIG_TYPE = 'unit,unitest';
    expect(() => loadRunOrderConfig()).toThrow('invalid LIMIT_CONFIG_TYPE value(s): unitest');
  });

  it('accepts valid LIMIT_CONFIG_TYPE values', () => {
    process.env.LIMIT_CONFIG_TYPE = 'unit,functional';
    const cfg = loadRunOrderConfig();
    expect(cfg.limitConfigType).toEqual(['unit', 'functional']);
  });

  it('rejects unknown LIMIT_SOLUTIONS values', () => {
    process.env.LIMIT_SOLUTIONS = 'observability,not-a-solution';
    expect(() => loadRunOrderConfig()).toThrow('Unsupported LIMIT_SOLUTIONS value');
  });

  it('accepts known LIMIT_SOLUTIONS values', () => {
    process.env.LIMIT_SOLUTIONS = 'observability, security';
    const cfg = loadRunOrderConfig();
    expect(cfg.limitSolutions).toEqual(['observability', 'security']);
  });

  it('treats empty FTR_CONFIGS_DEPS as explicit empty list', () => {
    process.env.FTR_CONFIGS_DEPS = '';
    const cfg = loadRunOrderConfig();
    expect(cfg.ftrConfigsDeps).toEqual([]);
  });

  it('treats unset FTR_CONFIGS_DEPS as default ["build"]', () => {
    delete process.env.FTR_CONFIGS_DEPS;
    const cfg = loadRunOrderConfig();
    expect(cfg.ftrConfigsDeps).toEqual(['build']);
  });

  it('enables selective testing on PRs by default', () => {
    process.env.GITHUB_PR_NUMBER = '12345';
    const cfg = loadRunOrderConfig();
    expect(cfg.useSelectiveTesting).toBe(true);
  });

  it('disables selective testing when the prevent label is present', () => {
    process.env.GITHUB_PR_NUMBER = '12345';
    process.env.GITHUB_PR_LABELS = `foo,${PREVENT_SELECTIVE_TESTS_LABEL},bar`;
    const cfg = loadRunOrderConfig();
    expect(cfg.useSelectiveTesting).toBe(false);
  });

  it('disables selective testing outside PR and merge-queue pipelines', () => {
    const cfg = loadRunOrderConfig();
    expect(cfg.useSelectiveTesting).toBe(false);
  });

  it('uses the pinned merge-group base while preserving the ci-stats coverage base', () => {
    process.env.BUILDKITE_PIPELINE_SLUG = 'kibana-merge-queue';
    process.env.BUILDKITE_MERGE_QUEUE_BASE_COMMIT = 'group-base';
    process.env.MERGE_QUEUE_MERGE_BASE = 'older-main-base';
    const cfg = loadRunOrderConfig();
    expect(cfg.useSelectiveTesting).toBe(true);
    expect(cfg.isMergeQueue).toBe(true);
    expect(cfg.selectionBase).toBe('group-base');
    expect(cfg.timingBase).toBe('older-main-base');
  });

  it('does not fall back to the coverage base when the pinned merge-group base is missing', () => {
    process.env.BUILDKITE_PIPELINE_SLUG = 'kibana-merge-queue';
    process.env.MERGE_QUEUE_MERGE_BASE = 'older-main-base';
    const cfg = loadRunOrderConfig();
    expect(cfg.useSelectiveTesting).toBe(true);
    expect(cfg.selectionBase).toBeUndefined();
    expect(cfg.timingBase).toBe('older-main-base');
  });

  it('keeps selective testing off on on-merge while exposing the shadow mode', () => {
    process.env.BUILDKITE_PIPELINE_SLUG = 'kibana-on-merge';
    process.env.ON_MERGE_SELECTIVE_MODE = 'shadow';
    process.env.ON_MERGE_SKIP_FTR_WHEN_UNAFFECTED = 'true';
    const cfg = loadRunOrderConfig();
    expect(cfg.isOnMerge).toBe(true);
    expect(cfg.onMergeSelectiveMode).toBe('shadow');
    expect(cfg.onMergeSkipFtrWhenUnaffected).toBe(true);
    expect(cfg.useSelectiveTesting).toBe(false);
  });

  it('defaults the on-merge selective mode to off', () => {
    process.env.BUILDKITE_PIPELINE_SLUG = 'kibana-on-merge';
    expect(loadRunOrderConfig().onMergeSelectiveMode).toBe('off');
    expect(loadRunOrderConfig().onMergeSkipFtrWhenUnaffected).toBe(false);
  });

  it('ignores the on-merge FTR skip flag outside on-merge or unless exactly true', () => {
    process.env.ON_MERGE_SKIP_FTR_WHEN_UNAFFECTED = 'true';
    expect(loadRunOrderConfig().onMergeSkipFtrWhenUnaffected).toBe(false);

    process.env.BUILDKITE_PIPELINE_SLUG = 'kibana-on-merge';
    process.env.ON_MERGE_SKIP_FTR_WHEN_UNAFFECTED = 'enabled';
    expect(loadRunOrderConfig().onMergeSkipFtrWhenUnaffected).toBe(false);
  });

  it('does not throw on an invalid on-merge selective mode', () => {
    // The picker exits non-zero on any error from loadRunOrderConfig, so a bad value
    // must disable the shadow run rather than fail the on-merge build.
    process.env.BUILDKITE_PIPELINE_SLUG = 'kibana-on-merge';
    process.env.ON_MERGE_SELECTIVE_MODE = 'enabled';
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(loadRunOrderConfig().onMergeSelectiveMode).toBe('off');
    } finally {
      consoleError.mockRestore();
    }
  });

  it('ignores ON_MERGE_SELECTIVE_MODE outside on-merge', () => {
    process.env.ON_MERGE_SELECTIVE_MODE = 'shadow';
    const cfg = loadRunOrderConfig();
    expect(cfg.isOnMerge).toBe(false);
    expect(cfg.onMergeSelectiveMode).toBe('off');
  });

  it('honors the prevent label on merge-queue builds', () => {
    process.env.BUILDKITE_PIPELINE_SLUG = 'kibana-merge-queue';
    process.env.BUILDKITE_MERGE_QUEUE_BASE_COMMIT = 'group-base';
    process.env.GITHUB_PR_LABELS = PREVENT_SELECTIVE_TESTS_LABEL;
    expect(loadRunOrderConfig().useSelectiveTesting).toBe(false);
  });

  // PR and merge-queue base variables should never be set together.
  it('prefers the PR base when both base variables are set', () => {
    process.env.GITHUB_PR_NUMBER = '99';
    process.env.GITHUB_PR_MERGE_BASE = 'pr-base';
    process.env.MERGE_QUEUE_MERGE_BASE = 'mq-base';
    const cfg = loadRunOrderConfig();
    expect(cfg.selectionBase).toBe('pr-base');
    expect(cfg.timingBase).toBe('pr-base');
  });

  it('uses TEST_GROUP_TYPE_* overrides when provided', () => {
    process.env.TEST_GROUP_TYPE_UNIT = 'unit-type';
    process.env.TEST_GROUP_TYPE_INTEGRATION = 'integration-type';
    process.env.TEST_GROUP_TYPE_FUNCTIONAL = 'functional-type';

    const cfg = loadRunOrderConfig();
    expect(cfg.unitType).toBe('unit-type');
    expect(cfg.integrationType).toBe('integration-type');
    expect(cfg.functionalType).toBe('functional-type');
  });

  it('exposes per-type scripts when provided', () => {
    process.env.JEST_UNIT_SCRIPT = 'run-unit.sh';
    process.env.JEST_INTEGRATION_SCRIPT = 'run-integration.sh';
    process.env.FTR_CONFIGS_SCRIPT = 'run-ftr.sh';

    const cfg = loadRunOrderConfig();
    expect(cfg.jestUnitScript).toBe('run-unit.sh');
    expect(cfg.jestIntegrationScript).toBe('run-integration.sh');
    expect(cfg.ftrConfigsScript).toBe('run-ftr.sh');
  });
});
