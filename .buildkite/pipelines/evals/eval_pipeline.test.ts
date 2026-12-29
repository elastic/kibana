/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse as yamlParse } from 'yaml';
import {
  getEvalPipeline,
  getEvalTriggerStep,
  getForwardablePrLabels,
  getRunnableEvalSuites,
  shouldRunEvals,
} from './eval_pipeline.ts';

// `jest.mock` calls are hoisted above the imports above, so `eval_pipeline` sees
// the mocked `fs` / `child_process` when it is first evaluated.
jest.mock('fs', () => ({ readFileSync: jest.fn() }));
jest.mock('child_process', () => ({ execFileSync: jest.fn() }));

const { readFileSync } = jest.requireMock('fs') as { readFileSync: jest.Mock };
const { execFileSync } = jest.requireMock('child_process') as { execFileSync: jest.Mock };

const SUITES = {
  suites: [
    {
      id: 'agent-builder',
      name: 'Agent Builder',
      ciLabels: ['evals:agent-builder'],
      configPath: 'x-pack/agent-builder/playwright.config.ts',
    },
    {
      id: 'smoke-tests',
      name: 'Smoke Tests',
      ciLabels: ['evals:smoke-tests'],
      configPath: 'x-pack/smoke-tests/playwright.config.ts',
      defaultModelGroups: ['eis/anthropic-claude-4.5-haiku'],
    },
    {
      id: 'nightshift-investigations',
      name: 'Nightshift Investigations',
      ciLabels: ['evals:nightshift-investigations'],
      configPath: 'x-pack/nightshift-investigations/playwright.config.ts',
      serverConfigSet: 'evals_nightshift_investigations',
      scoutArch: 'serverless',
      scoutDomain: 'observability_complete',
    },
    {
      id: 'opt-out',
      name: 'Opt Out',
      ciLabels: ['evals:opt-out'],
      configPath: 'x-pack/opt-out/playwright.config.ts',
      defaultModelGroups: ['eis/openai-gpt-6-sol', 'eis/anthropic-claude-5-opus'],
      excludeFromEvalsAll: true,
    },
    {
      id: 'pinned-judge',
      name: 'Pinned Judge',
      ciLabels: ['evals:pinned-judge'],
      configPath: 'x-pack/pinned-judge/playwright.config.ts',
      defaultJudge: 'eis-abc-1',
    },
    {
      id: 'gated',
      name: 'Gated',
      ciLabels: ['evals:gated'],
      configPath: 'x-pack/gated/playwright.config.ts',
      defaultModelGroups: ['eis/anthropic-claude-5.5-sonnet'],
      requireDecisionOnPaths: {
        include: ['x-pack/gated/server/**'],
        exclude: ['**/*.test.ts'],
      },
      regressionGate: {
        dataset: 'golden',
        evaluator: 'goal_pass',
        minAbsoluteDrop: 0.1,
        alpha: 0.05,
        maxBaselineAgeDays: 3,
      },
    },
  ],
};

const ORIGINAL_ENV = process.env;

const parseStep = (fragment: string): Record<string, any> => {
  const parsed = yamlParse(`steps:\n${fragment}`) as { steps: Array<Record<string, any>> };
  return parsed.steps[0];
};

describe('eval_pipeline', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    process.env = { ...ORIGINAL_ENV };
    delete process.env.EVAL_PREEMPTIBLE;

    readFileSync.mockReturnValue(JSON.stringify(SUITES));
    // Treat every suite config path as present in the git tree.
    execFileSync.mockImplementation((_cmd: string, args: string[]) => args[args.length - 1]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  describe('the eval gate (shouldRunEvals / getEvalTriggerStep)', () => {
    it('does not run evals without any eval labels', () => {
      expect(shouldRunEvals('')).toBe(false);
      expect(getEvalTriggerStep('')).toBeNull();
      expect(getEvalPipeline('')).toBeNull();
    });

    it('does not run evals for an `evals:*` label without a `models:*` label (no suite defaults)', () => {
      expect(shouldRunEvals('evals:agent-builder')).toBe(false);
      expect(getEvalTriggerStep('evals:agent-builder')).toBeNull();
    });

    it('runs evals for a suite that pins defaultModelGroups even without a `models:*` label', () => {
      expect(shouldRunEvals('evals:smoke-tests')).toBe(true);
      expect(getEvalTriggerStep('evals:smoke-tests')).not.toBeNull();
    });

    it('leaves an `excludeFromEvalsAll` suite out of `evals:all`, with or without `models:*`', () => {
      expect(getEvalPipeline('evals:all') as string).not.toContain('kbn-evals-opt-out');
      expect(getEvalPipeline('evals:all,models:eis/openai-gpt-5.4') as string).not.toContain(
        'kbn-evals-opt-out'
      );
    });

    it('still runs an `excludeFromEvalsAll` suite on its own label, alongside `evals:all` too', () => {
      expect(getEvalPipeline('evals:opt-out') as string).toContain('kbn-evals-opt-out');
      expect(getEvalPipeline('evals:all,evals:opt-out') as string).toContain('kbn-evals-opt-out');
    });

    it('runs evals when both `evals:*` and `models:*` labels are present', () => {
      expect(shouldRunEvals('evals:agent-builder,models:eis/openai-gpt-5.4')).toBe(true);
    });

    it('maps `models:judge:llm-gateway/<provider>-<model>` to an llm-gateway-* connector id', () => {
      const yaml = getEvalPipeline(
        'evals:agent-builder,models:llm-gateway/openai-gpt-5.4,models:judge:llm-gateway/anthropic-claude-sonnet-4.6'
      ) as string;

      expect(yaml).toContain('EVAL_CONNECTOR_ID: "llm-gateway-anthropic-claude-sonnet-4-6"');
    });

    describe('`models:<role>:<model>` labels', () => {
      const BASE = 'evals:agent-builder,models:eis/openai-gpt-5.4';

      const agentBuilderEnv = (labels: string): Record<string, string> =>
        Object.fromEntries(
          (parseStep(getEvalPipeline(labels) as string).steps as Array<Record<string, any>>).map(
            (step) => [step.key, step.env]
          )
        )['kbn-evals-agent-builder'];

      it('sets EVAL_MODEL_<ROLE> to the connector id and includes EIS models', () => {
        const env = agentBuilderEnv(
          'evals:agent-builder,models:llm-gateway/openai-gpt-5.4,models:dreaming:eis/anthropic-claude-4.5-haiku'
        );

        expect(env.EVAL_MODEL_DREAMING).toBe('eis-anthropic-claude-4-5-haiku');
        expect(env.EVAL_INCLUDE_EIS_MODELS).toBe('1');
      });

      it('maps dashes in the role to underscores', () => {
        const env = agentBuilderEnv(`${BASE},models:query-rewrite:llm-gateway/openai-gpt-5.4`);

        expect(env.EVAL_MODEL_QUERY_REWRITE).toBe('llm-gateway-openai-gpt-5-4');
      });

      it('does not treat a role label as a model group', () => {
        const env = agentBuilderEnv(`${BASE},models:dreaming:eis/anthropic-claude-4.5-haiku`);

        expect(env.EVAL_MODEL_GROUPS).toBe('eis/openai-gpt-5.4');
      });

      it('does not run evals on a role label alone', () => {
        expect(shouldRunEvals('evals:agent-builder,models:dreaming:eis/openai-gpt-5.4')).toBe(
          false
        );
      });

      it('leaves the judge alone', () => {
        const env = agentBuilderEnv(
          `${BASE},models:judge:eis/openai-gpt-5.4,models:dreaming:eis/openai-gpt-5.4-mini`
        );

        expect(env.EVAL_CONNECTOR_ID).toBe('eis-openai-gpt-5-4');
        expect(env).not.toHaveProperty('EVAL_MODEL_JUDGE');
      });

      it('ignores role labels on a gated suite', () => {
        const yaml = getEvalPipeline(
          'evals:gated,models:eis/openai-gpt-5.4,models:dreaming:eis/openai-gpt-5.4-mini'
        ) as string;

        expect(yaml).not.toContain('EVAL_MODEL_DREAMING');
      });
    });

    describe('the suite `defaultJudge`', () => {
      const LABELS = 'evals:pinned-judge,models:llm-gateway/openai-gpt-5.4';

      const suiteEnvs = (labels: string): Record<string, Record<string, string>> =>
        Object.fromEntries(
          (parseStep(getEvalPipeline(labels) as string).steps as Array<Record<string, any>>).map(
            (step) => [step.key, step.env]
          )
        );

      it('sets EVAL_CONNECTOR_ID and EIS models for a suite that pins an EIS judge', () => {
        const env = suiteEnvs(LABELS)['kbn-evals-pinned-judge'];

        expect(env.EVAL_CONNECTOR_ID).toBe('eis-abc-1');
        expect(env.EVAL_INCLUDE_EIS_MODELS).toBe('1');
      });

      it('lets a `models:judge:` label win over the pin', () => {
        const env = suiteEnvs(`${LABELS},models:judge:llm-gateway/openai-gpt-5.4`)[
          'kbn-evals-pinned-judge'
        ];

        expect(env.EVAL_CONNECTOR_ID).toBe('llm-gateway-openai-gpt-5-4');
        expect(env).not.toHaveProperty('EVAL_INCLUDE_EIS_MODELS');
      });

      it('leaves EVAL_CONNECTOR_ID to the Vault default for a suite without a pin', () => {
        const env = suiteEnvs('evals:agent-builder,models:eis/openai-gpt-5.4')[
          'kbn-evals-agent-builder'
        ];

        expect(env).not.toHaveProperty('EVAL_CONNECTOR_ID');
      });

      it('applies the pin per suite, not to the other selected suites', () => {
        const envs = suiteEnvs(
          'evals:pinned-judge,evals:agent-builder,models:llm-gateway/openai-gpt-5.4'
        );

        expect(envs['kbn-evals-pinned-judge'].EVAL_CONNECTOR_ID).toBe('eis-abc-1');
        expect(envs['kbn-evals-agent-builder']).not.toHaveProperty('EVAL_CONNECTOR_ID');
      });
    });

    it('does not trigger when the only model label is dropped by forwarding (gate parity)', () => {
      expect(getEvalTriggerStep('evals:agent-builder,models:gpt 5')).toBeNull();
    });
  });

  describe('the skip label (`evals:skip-<suite-id>`)', () => {
    it('drops a suite whose skip label is present, even alongside its selection label', () => {
      expect(shouldRunEvals('evals:smoke-tests,evals:skip-smoke-tests')).toBe(false);
      expect(getEvalTriggerStep('evals:smoke-tests,evals:skip-smoke-tests')).toBeNull();
      expect(getEvalPipeline('evals:smoke-tests,evals:skip-smoke-tests')).toBeNull();
    });

    it('short-circuits before reading suite metadata when only a skip label is present', () => {
      // A skip label selects nothing, so it must not defeat the early bail that keeps every
      // kibana-pull-request generation from spawning a `git ls-tree` per suite.
      expect(shouldRunEvals('evals:skip-smoke-tests')).toBe(false);
      expect(readFileSync).not.toHaveBeenCalled();
    });

    it('leaves the other selected suites running', () => {
      const labels =
        'evals:smoke-tests,evals:agent-builder,models:eis/openai-gpt-5.4,evals:skip-smoke-tests';

      expect(getEvalTriggerStep(labels)).not.toBeNull();

      const yaml = getEvalPipeline(labels) as string;
      expect(yaml).toContain('kbn-evals-agent-builder');
      expect(yaml).not.toContain('kbn-evals-smoke-tests');
    });

    it('drops a skipped suite from `evals:all` too', () => {
      const yaml = getEvalPipeline(
        'evals:all,models:eis/openai-gpt-5.4,evals:skip-smoke-tests'
      ) as string;

      expect(yaml).toContain('kbn-evals-agent-builder');
      expect(yaml).not.toContain('kbn-evals-smoke-tests');
    });

    it('is forwarded to the child so it re-derives the same selection', () => {
      expect(getForwardablePrLabels('evals:smoke-tests,evals:skip-smoke-tests')).toBe(
        'evals:smoke-tests,evals:skip-smoke-tests'
      );
    });
  });

  describe('the generic skip label (`evals:skip`)', () => {
    it('drops a suite that requires a decision, even alongside its run label', () => {
      expect(shouldRunEvals('evals:gated,evals:skip')).toBe(false);
      expect(getEvalPipeline('evals:gated,evals:skip')).toBeNull();
    });

    it('leaves suites that do not require a decision running', () => {
      const yaml = getEvalPipeline('evals:smoke-tests,evals:skip') as string;
      expect(yaml).toContain('kbn-evals-smoke-tests');
    });

    it('drops decision suites from `evals:all` too', () => {
      const yaml = getEvalPipeline('evals:all,models:eis/openai-gpt-5.4,evals:skip') as string;
      expect(yaml).toContain('kbn-evals-agent-builder');
      expect(yaml).not.toContain('kbn-evals-gated');
    });

    it('short-circuits before reading suite metadata when it is the only eval label', () => {
      expect(shouldRunEvals('evals:skip')).toBe(false);
      expect(readFileSync).not.toHaveBeenCalled();
    });
  });

  describe('the judge of a suite with a regression gate', () => {
    const env = (labels: string, key: string): Record<string, string> =>
      (parseStep(getEvalPipeline(labels) as string).steps as Array<Record<string, any>>).find(
        (step) => step.key === key
      )?.env;

    it('ignores a `models:judge:` label, which would score against a different baseline', () => {
      expect(
        env('evals:gated,models:judge:llm-gateway/openai-gpt-5.4', 'kbn-evals-gated')
      ).not.toHaveProperty('EVAL_CONNECTOR_ID');
    });

    it('still applies the label to ungated suites in the same run', () => {
      expect(
        env(
          'evals:gated,evals:smoke-tests,models:judge:llm-gateway/openai-gpt-5.4',
          'kbn-evals-smoke-tests'
        ).EVAL_CONNECTOR_ID
      ).toBe('llm-gateway-openai-gpt-5-4');
    });
  });

  describe('model groups of a suite with a regression gate', () => {
    const modelGroups = (labels: string, key: string): string =>
      (parseStep(getEvalPipeline(labels) as string).steps as Array<Record<string, any>>).find(
        (step) => step.key === key
      )?.env.EVAL_MODEL_GROUPS;

    it('keeps the default (gate) model when a `models:*` label adds another', () => {
      expect(modelGroups('evals:gated,models:eis/openai-gpt-5.4', 'kbn-evals-gated')).toBe(
        'eis/anthropic-claude-5.5-sonnet,eis/openai-gpt-5.4'
      );
    });

    it('still lets a `models:*` label replace the defaults of an ungated suite', () => {
      expect(
        modelGroups('evals:smoke-tests,models:eis/openai-gpt-5.4', 'kbn-evals-smoke-tests')
      ).toBe('eis/openai-gpt-5.4');
    });
  });

  describe('getRunnableEvalSuites', () => {
    it('returns the suites that would run, without skipped ones', () => {
      expect(getRunnableEvalSuites('evals:gated,evals:smoke-tests').map(({ id }) => id)).toEqual([
        'smoke-tests',
        'gated',
      ]);
      expect(getRunnableEvalSuites('evals:gated,evals:skip')).toEqual([]);
    });
  });

  describe('getEvalTriggerStep with changed files', () => {
    it('emits the trigger without eval labels when a decision path changed', () => {
      expect(getEvalTriggerStep('', ['x-pack/gated/server/prompt.md.text'])).not.toBeNull();
      // Reads the config but skips the per-suite `git ls-tree` that label selection runs.
      expect(execFileSync).not.toHaveBeenCalled();
    });

    it('does not emit the trigger for unrelated or excluded files', () => {
      expect(
        getEvalTriggerStep('', ['x-pack/gated/server/a.test.ts', 'x-pack/other/index.ts'])
      ).toBeNull();
    });

    it('emits the trigger when GitHub capped the file list, since decision paths may be missing', () => {
      expect(getEvalTriggerStep('', ['x-pack/other/index.ts'], true)).not.toBeNull();
    });
  });

  describe('getEvalTriggerStep', () => {
    it('emits a soft-failing command step that triggers kibana-evals-pr-llm-evals after build', () => {
      const step = parseStep(
        getEvalTriggerStep('evals:agent-builder,models:eis/openai-gpt-5.4') as string
      );

      expect(step.command).toContain('.buildkite/scripts/steps/evals/trigger_pr_evals.sh');
      expect(step.soft_fail).toBe(true);
      expect(step.depends_on).toEqual(['build']);
    });

    it('creates the child build from a script (with PR context) rather than a native trigger step', () => {
      // The PR context needed for fork checkout (and KIBANA_BUILD_ID reuse) is forwarded at
      // runtime by trigger_pr_evals.sh -> trigger_pipeline.ts, so the step is a plain command,
      // not a Buildkite `trigger:` step whose `build:` env can't carry pull_request_* vars.
      const step = parseStep(getEvalTriggerStep('evals:smoke-tests') as string);

      expect(step.trigger).toBeUndefined();
      expect(step.build).toBeUndefined();
    });

    it('forwards only whitespace-free labels to the child via the step env', () => {
      // A sibling label with a space (e.g. GitHub's "good first issue") must not ride along and
      // truncate the CSV in trigger_pipeline.ts's space-delimited transport.
      const step = parseStep(
        getEvalTriggerStep('evals:smoke-tests,good first issue,models:eis/openai-gpt-5.4') as string
      );
      const forwarded = step.env.GITHUB_PR_LABELS as string;

      expect(forwarded).not.toMatch(/\s/);
      expect(forwarded).toContain('evals:smoke-tests');
      expect(forwarded).toContain('models:eis/openai-gpt-5.4');
      expect(forwarded).not.toContain('good first issue');
    });

    it('escapes `$` in forwarded labels so Buildkite will not interpolate them', () => {
      // A whitespace-free but otherwise hostile label (contains `$`) survives filtering, so the
      // embedded value must be `$`-escaped (toBuildkiteYamlString) to avoid upload-time interpolation.
      const raw = getEvalTriggerStep('evals:smoke-tests,models:foo$VAR-bar') as string;
      expect(raw).toContain('foo$$VAR-bar');

      // At the YAML layer the value stays escaped; Buildkite collapses `$$` -> `$` at runtime.
      const step = parseStep(raw);
      expect(step.env.GITHUB_PR_LABELS).toBe('evals:smoke-tests,models:foo$$VAR-bar');
    });
  });

  describe('getForwardablePrLabels', () => {
    it('drops whitespace-containing labels but keeps CI/eval/model labels', () => {
      expect(
        getForwardablePrLabels(
          'Team:x,good first issue,evals:smoke-tests,models:eis/openai-gpt-5.4'
        )
      ).toBe('Team:x,evals:smoke-tests,models:eis/openai-gpt-5.4');
    });

    it('drops labels containing `=` (they truncate the key=value transport)', () => {
      expect(getForwardablePrLabels('evals:smoke-tests,foo=bar,models:eis/openai-gpt-5.4')).toBe(
        'evals:smoke-tests,models:eis/openai-gpt-5.4'
      );
    });

    it('parses the JSON-array label form too (matches the child parser)', () => {
      expect(getForwardablePrLabels('["evals:smoke-tests","help wanted","ci:cloud-deploy"]')).toBe(
        'evals:smoke-tests,ci:cloud-deploy'
      );
    });

    it('returns an empty string when every label contains whitespace', () => {
      expect(getForwardablePrLabels('good first issue,help wanted')).toBe('');
    });
  });

  describe('git-tree filtering (no silent green)', () => {
    it('logs a git failure and yields null instead of silently treating suites as absent', () => {
      execFileSync.mockImplementation(() => {
        throw new Error('fatal: not a git repository');
      });
      const errorSpy = jest.spyOn(console, 'error').mockImplementation();

      expect(getEvalPipeline('evals:smoke-tests')).toBeNull();
      expect(errorSpy).toHaveBeenCalled();
    });
  });

  describe('getEvalPipeline preemptible gating', () => {
    it('uses preemptible agents with a lost-worker retry by default', () => {
      const yaml = getEvalPipeline('evals:agent-builder,models:eis/openai-gpt-5.4') as string;

      expect(yaml).toContain('preemptible: true');
      expect(yaml).toContain("exit_status: '-1'");
    });

    it('drops preemptible + the lost-worker retry when EVAL_PREEMPTIBLE=0', () => {
      process.env.EVAL_PREEMPTIBLE = '0';
      const yaml = getEvalPipeline('evals:agent-builder,models:eis/openai-gpt-5.4') as string;

      expect(yaml).not.toContain('preemptible: true');
      expect(yaml).not.toContain("exit_status: '-1'");
      // A single generic retry is still allowed.
      expect(yaml).toContain("exit_status: '*'");
    });
  });

  it('waits for pre_build as well as build, which is skipped when the PR artifact is reused', () => {
    const group = parseStep(
      getEvalPipeline('evals:agent-builder,models:eis/openai-gpt-5.4') as string
    );

    expect(group.depends_on).toEqual(['pre_build', 'build']);
  });

  describe('getEvalPipeline Scout arch/domain', () => {
    it("passes the suite's scoutArch/scoutDomain to run_suite.sh", () => {
      const yaml = getEvalPipeline(
        'evals:nightshift-investigations,models:eis/openai-gpt-5.4'
      ) as string;
      const { env } = parseStep(yaml).steps[0];

      expect(env).toEqual(
        expect.objectContaining({
          EVAL_SERVER_CONFIG_SET: 'evals_nightshift_investigations',
          EVAL_SCOUT_ARCH: 'serverless',
          EVAL_SCOUT_DOMAIN: 'observability_complete',
        })
      );
    });

    it('leaves suites without Scout settings on the run_suite.sh default (stateful/classic)', () => {
      const yaml = getEvalPipeline('evals:agent-builder,models:eis/openai-gpt-5.4') as string;

      expect(yaml).not.toContain('EVAL_SCOUT_ARCH');
      expect(yaml).not.toContain('EVAL_SCOUT_DOMAIN');
    });
  });
});
