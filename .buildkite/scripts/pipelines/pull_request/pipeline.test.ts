/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse as yamlLoad } from 'yaml';
import { doAnyChangesMatch as realDoAnyChangesMatch } from '../../../pipeline-utils/github/github.ts';
import { FIPS_GH_LABELS, FIPS_VERSION } from '#pipeline-utils/pr_labels';
import { getKibanaDir } from '#pipeline-utils/utils';

process.chdir(getKibanaDir());
const mockAreChangesSkippable = jest.fn();
const mockDoAnyChangesMatch = jest.fn();
const mockDoAllChangesMatch = jest.fn();
const mockGetAgentImageConfig = jest.fn();
const mockFlushCancelOnGateFailureMetadata = jest.fn();
const mockRunPreBuild = jest.fn();
const mockGetEvalTriggerStep = jest.fn();
const mockIsAutomatedVersionBumpPR = jest.fn();
const mockGetPrChangesCached = jest.fn();
const mockGetAffectedPackages = jest.fn();

jest.mock('#pipeline-utils', () => {
  const actual = jest.requireActual('#pipeline-utils');
  return {
    ...actual,
    getKibanaDir: jest.fn().mockReturnValue('/kibana'),
    areChangesSkippable: mockAreChangesSkippable,
    doAnyChangesMatch: mockDoAnyChangesMatch,
    doAllChangesMatch: mockDoAllChangesMatch,
    getAgentImageConfig: mockGetAgentImageConfig,
    flushCancelOnGateFailureMetadata: mockFlushCancelOnGateFailureMetadata,
    isAutomatedVersionBumpPR: mockIsAutomatedVersionBumpPR,
    getPrChangesCached: mockGetPrChangesCached,
    getAffectedPackages: mockGetAffectedPackages,
  };
});

jest.mock('./pre_build.ts', () => ({
  runPreBuild: mockRunPreBuild,
}));

jest.mock('./frequent_cancellations_tip.ts', () => ({
  postFrequentCancellationsTip: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../../pipelines/evals/eval_pipeline.ts', () => ({
  getEvalTriggerStep: mockGetEvalTriggerStep,
}));

jest.mock('../../../pipelines/nightshift_evals/nightshift_evals_pipeline.ts', () => ({
  getNightshiftEvalTriggerStep: jest.fn().mockReturnValue(null),
}));

const ORIGINAL_ENV = process.env;

const importPipelineModule = async () => {
  await jest.isolateModulesAsync(async () => {
    await import('./pipeline.ts');
  });
};

const waitForEmission = () => {
  return new Promise<string>((resolve) => {
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      resolve(String(args[0]));
    });
  });
};

const waitForExit = () => {
  return new Promise<number>((resolve) => {
    jest.spyOn(process, 'exit').mockImplementation(((code: number) => {
      resolve(code);
    }) as never);
  });
};

describe('pull_request pipeline generation', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.resetModules();
    process.env = { ...ORIGINAL_ENV };

    delete process.env.GITHUB_PR_LABELS;
    delete process.env.GITHUB_PR_TARGET_BRANCH;

    mockAreChangesSkippable.mockResolvedValue(false);
    mockDoAnyChangesMatch.mockResolvedValue(false);
    mockDoAllChangesMatch.mockResolvedValue(false);
    mockGetAgentImageConfig.mockReturnValue('agents:\n  provider: gcp\n');
    mockRunPreBuild.mockResolvedValue(undefined);
    mockGetEvalTriggerStep.mockReturnValue(null);
    mockIsAutomatedVersionBumpPR.mockResolvedValue(false);
    mockGetPrChangesCached.mockResolvedValue([]);
    mockGetAffectedPackages.mockResolvedValue(new Set());
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it('emits valid empty pipeline when changes are skippable', async () => {
    mockAreChangesSkippable.mockResolvedValueOnce(true);
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    const parsed = yamlLoad(output) as Record<string, unknown>;
    expect(parsed).toEqual({ steps: [] });
    expect(mockRunPreBuild).not.toHaveBeenCalled();
  });

  it('emits valid renovate-only pipeline and skips pre-build', async () => {
    mockDoAllChangesMatch.mockResolvedValueOnce(true);
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation();
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(mockRunPreBuild).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      'Isolated changes to renovate.json. Skipping main PR pipeline.'
    );

    const parsed = yamlLoad(output) as Record<string, unknown>;
    expect(parsed).toHaveProperty('steps');
    expect(output).toContain('renovate.sh');
  });

  it('waits for pre-build then emits valid YAML with base pipeline structure', async () => {
    let resolvePreBuild!: () => void;
    mockRunPreBuild.mockReturnValue(
      new Promise<void>((resolve) => {
        resolvePreBuild = resolve;
      })
    );

    const emitted = waitForEmission();

    await importPipelineModule();
    await new Promise((r) => setImmediate(r));

    expect(console.log).not.toHaveBeenCalled();

    resolvePreBuild();
    const output = await emitted;

    const parsed = yamlLoad(output) as Record<string, unknown>;
    expect(parsed).toHaveProperty('steps');
    const steps = parsed.steps as unknown[];
    expect(steps.length).toBeGreaterThan(0);
    expect(output).toContain('Build Kibana Distribution');
    expect(output).toContain('post_build.sh');
  });

  it('emits a step that triggers the dedicated evals pipeline (not an inline group) when labels match', async () => {
    mockGetEvalTriggerStep.mockReturnValue(
      [
        `  - label: ':robot_face: Trigger LLM Evals'`,
        `    key: kibana-evals-trigger`,
        `    depends_on:`,
        `      - build`,
        `    command: bash .buildkite/scripts/steps/evals/trigger_pr_evals.sh`,
        `    soft_fail: true`,
      ].join('\n')
    );
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).toContain('trigger_pr_evals.sh');
    // Evals must not run inline in kibana-pull-request anymore.
    expect(output).not.toContain('group: LLM Evals');

    const parsed = yamlLoad(output) as { steps: Array<Record<string, unknown>> };
    const triggerStep = parsed.steps.find((step) => step.key === 'kibana-evals-trigger');
    expect(triggerStep).toMatchObject({ soft_fail: true, depends_on: ['build'] });
  });

  it('does not emit an evals trigger when no eval labels match', async () => {
    mockGetEvalTriggerStep.mockReturnValue(null);
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).not.toContain('kibana-evals-trigger');
  });

  it('includes FIPS verification step when FIPS label is present', async () => {
    process.env.GITHUB_PR_LABELS = FIPS_GH_LABELS[FIPS_VERSION.TWO];
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).toContain('Verify FIPS Enabled');
  });

  it('does not emit pipeline and exits when pre-build fails', async () => {
    mockRunPreBuild.mockRejectedValue(new Error('pre-build failed'));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation();
    const logSpy = jest.spyOn(console, 'log');
    const exited = waitForExit();

    await importPipelineModule();
    const exitCode = await exited;

    expect(exitCode).toBe(1);
    expect(logSpy).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('Error while generating the pipeline steps:'),
      expect.any(Error)
    );
  });

  it('does not trigger Cypress suites for a Scout-tests-only diff', async () => {
    const changes = [
      {
        filename:
          'x-pack/platform/plugins/shared/triggers_actions_ui/test/scout/connectors/ui/tests/connector_jsm.spec.ts',
      },
      {
        filename:
          'x-pack/platform/plugins/shared/triggers_actions_ui/test/scout/connectors/ui/tests/connector_tines.spec.ts',
        previous_filename:
          'x-pack/platform/plugins/shared/triggers_actions_ui/test/scout/connectors/ui/tests/tines.spec.ts',
      },
    ];
    mockGetPrChangesCached.mockResolvedValue(changes);
    mockDoAnyChangesMatch.mockImplementation((paths, scopedChanges) =>
      realDoAnyChangesMatch(paths, scopedChanges ?? changes)
    );
    jest.spyOn(console, 'warn').mockImplementation();
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).not.toContain('security_serverless_explore.sh');
    expect(output).not.toContain('security_solution_explore.sh');
    expect(output).not.toContain('security_solution_investigations.sh');
  });

  it('triggers Cypress suites for product changes in the same plugin', async () => {
    const changes = [
      { filename: 'x-pack/platform/plugins/shared/triggers_actions_ui/public/application/app.tsx' },
    ];
    mockGetPrChangesCached.mockResolvedValue(changes);
    mockDoAnyChangesMatch.mockImplementation((paths, scopedChanges) =>
      realDoAnyChangesMatch(paths, scopedChanges ?? changes)
    );
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).toContain('security_serverless_explore.sh');
  });

  it.each([
    'x-pack/platform/plugins/shared/fleet/server/tasks/version_specific_policy_assignment_task.ts',
    'x-pack/platform/plugins/shared/fleet/server/services/agent_policy_update.ts',
    'x-pack/platform/plugins/shared/fleet/server/services/package_policy.ts',
    'x-pack/platform/plugins/shared/fleet/server/services/package_policies/experimental_datastream_features.ts',
    'x-pack/platform/plugins/shared/fleet/server/services/epm/packages/install.ts',
    'x-pack/platform/plugins/shared/fleet/server/services/epm/packages/rollback.ts',
    'x-pack/platform/plugins/shared/fleet/server/services/spaces/agent_policy.ts',
    'x-pack/platform/plugins/shared/fleet/server/services/backfill_policy_base_id.ts',
    'x-pack/platform/plugins/shared/fleet/server/tasks/setup/run_backfill_policy_base_id.ts',
    'x-pack/platform/plugins/shared/fleet/server/tasks/fleet_policy_revisions_cleanup/sweep_orphaned_fleet_policies.ts',
    'x-pack/platform/plugins/shared/fleet/server/services/agents/reassign.ts',
    'x-pack/platform/plugins/shared/fleet/server/services/utils/sentinel_policy_version.ts',
    'x-pack/platform/plugins/shared/fleet/common/services/version_specific_policies_utils.ts',
    'x-pack/platform/plugins/shared/fleet/test/scout_fleet_real_agent/api/tests/sentinel_policy_version.spec.ts',
    'src/platform/packages/shared/kbn-scout/src/servers/configs/config_sets/fleet_real_agent/stateful/classic.stateful.config.ts',
  ])('triggers Scout Fleet real agent for %s', async (filename) => {
    const changes = [{ filename }];
    mockGetPrChangesCached.mockResolvedValue(changes);
    mockDoAnyChangesMatch.mockImplementation((paths, scopedChanges) =>
      realDoAnyChangesMatch(paths, scopedChanges ?? changes)
    );
    jest.spyOn(console, 'warn').mockImplementation();
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).toContain('scout-fleet-real-agent');
  });

  it('does not trigger Scout Fleet real agent for an unrelated Fleet plugin change', async () => {
    const changes = [
      { filename: 'x-pack/platform/plugins/shared/fleet/server/services/agents/agent.ts' },
    ];
    mockGetPrChangesCached.mockResolvedValue(changes);
    mockDoAnyChangesMatch.mockImplementation((paths, scopedChanges) =>
      realDoAnyChangesMatch(paths, scopedChanges ?? changes)
    );
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).not.toContain('scout-fleet-real-agent');
  });

  it('does not trigger Scout Fleet real agent for a unit test change', async () => {
    const changes = [
      { filename: 'x-pack/platform/plugins/shared/fleet/server/services/package_policy.test.ts' },
      { filename: 'x-pack/platform/plugins/shared/fleet/server/services/agents/reassign.test.ts' },
    ];
    mockGetPrChangesCached.mockResolvedValue(changes);
    mockDoAnyChangesMatch.mockImplementation((paths, scopedChanges) =>
      realDoAnyChangesMatch(paths, scopedChanges ?? changes)
    );
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).not.toContain('scout-fleet-real-agent');
  });

  it('does not trigger Scout EDR real Fleet for a Fleet plugin-only change', async () => {
    const changes = [
      { filename: 'x-pack/platform/plugins/shared/fleet/server/services/agents/agent.ts' },
    ];
    mockGetPrChangesCached.mockResolvedValue(changes);
    mockDoAnyChangesMatch.mockImplementation((paths, scopedChanges) =>
      realDoAnyChangesMatch(paths, scopedChanges ?? changes)
    );
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).not.toContain('scout-edr-real-fleet');
  });

  it('triggers Scout EDR real Fleet for a fleet_packages.json change', async () => {
    const changes = [{ filename: 'fleet_packages.json' }];
    mockGetPrChangesCached.mockResolvedValue(changes);
    mockDoAnyChangesMatch.mockImplementation((paths, scopedChanges) =>
      realDoAnyChangesMatch(paths, scopedChanges ?? changes)
    );
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).toContain('scout-edr-real-fleet');
  });

  it('triggers Scout EDR real Fleet for a flyout Response section change', async () => {
    const changes = [
      {
        filename:
          'x-pack/solutions/security/plugins/security_solution/public/flyout_v2/document/main/components/response_section_content.tsx',
      },
    ];
    mockGetPrChangesCached.mockResolvedValue(changes);
    mockDoAnyChangesMatch.mockImplementation((paths, scopedChanges) =>
      realDoAnyChangesMatch(paths, scopedChanges ?? changes)
    );
    jest.spyOn(console, 'warn').mockImplementation();
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).toContain('scout-edr-real-fleet');
  });

  it.each([
    'x-pack/solutions/security/plugins/security_solution/server/fleet_integration/fleet_integration.ts',
    'x-pack/solutions/security/plugins/security_solution/server/lib/detection_engine/prebuilt_rules/logic/integrations/install_endpoint_security_prebuilt_rule.ts',
  ])(
    'triggers Scout EDR real Fleet for an Endpoint Security rule install change: %s',
    async (filename) => {
      const changes = [{ filename }];
      mockGetPrChangesCached.mockResolvedValue(changes);
      mockDoAnyChangesMatch.mockImplementation((paths, scopedChanges) =>
        realDoAnyChangesMatch(paths, scopedChanges ?? changes)
      );
      jest.spyOn(console, 'warn').mockImplementation();
      const emitted = waitForEmission();

      await importPipelineModule();
      const output = await emitted;

      expect(output).toContain('scout-edr-real-fleet');
    }
  );

  it('triggers Scout EDR real Fleet for a suite-only diff', async () => {
    const changes = [
      {
        filename:
          'x-pack/solutions/security/plugins/security_solution/test/scout_edr_real_fleet/shared_host/ui/tests/automated_response_actions.spec.ts',
      },
    ];
    mockGetPrChangesCached.mockResolvedValue(changes);
    mockDoAnyChangesMatch.mockImplementation((paths, scopedChanges) =>
      realDoAnyChangesMatch(paths, scopedChanges ?? changes)
    );
    jest.spyOn(console, 'warn').mockImplementation();
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).toContain('scout-edr-real-fleet');
  });

  it.each([
    'x-pack/solutions/security/plugins/security_solution/test/scout/edr_response_actions/ui/fixtures/page_objects/endpoint_list_page.ts',
    'x-pack/solutions/security/plugins/security_solution/test/scout/edr_policy/ui/fixtures/page_objects/policy_settings.ts',
  ])(
    'triggers Scout EDR real Fleet for a default-root page object it imports: %s',
    async (filename) => {
      const changes = [{ filename }];
      mockGetPrChangesCached.mockResolvedValue(changes);
      mockDoAnyChangesMatch.mockImplementation((paths, scopedChanges) =>
        realDoAnyChangesMatch(paths, scopedChanges ?? changes)
      );
      jest.spyOn(console, 'warn').mockImplementation();
      const emitted = waitForEmission();

      await importPipelineModule();
      const output = await emitted;

      expect(output).toContain('scout-edr-real-fleet');
    }
  );

  it('does not trigger Scout EDR real Fleet for an unrelated Security Scout change', async () => {
    const changes = [
      {
        filename:
          'x-pack/solutions/security/plugins/security_solution/test/scout/timelines/ui/parallel_tests/timeline_creation.spec.ts',
      },
    ];
    mockGetPrChangesCached.mockResolvedValue(changes);
    mockDoAnyChangesMatch.mockImplementation((paths, scopedChanges) =>
      realDoAnyChangesMatch(paths, scopedChanges ?? changes)
    );
    jest.spyOn(console, 'warn').mockImplementation();
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).not.toContain('scout-edr-real-fleet');
  });

  it('still triggers Scout suites for a Scout-tests-only diff', async () => {
    const changes = [
      {
        filename:
          'x-pack/platform/plugins/shared/agent_builder/test/scout_agent_builder_smoke/api/tests/chat.spec.ts',
      },
    ];
    mockGetPrChangesCached.mockResolvedValue(changes);
    mockDoAnyChangesMatch.mockImplementation((paths, scopedChanges) =>
      realDoAnyChangesMatch(paths, scopedChanges ?? changes)
    );
    jest.spyOn(console, 'warn').mockImplementation();
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).toContain('scout-agent-builder-smoke-tests');
  });

  it('emits empty pipeline for automated version bump PRs from kibanamachine', async () => {
    mockIsAutomatedVersionBumpPR.mockResolvedValueOnce(true);
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    const parsed = yamlLoad(output) as Record<string, unknown>;
    expect(parsed).toEqual({ steps: [] });
    expect(mockRunPreBuild).not.toHaveBeenCalled();
    expect(mockAreChangesSkippable).not.toHaveBeenCalled();
  });

  it('emits storybooks when pnpm-lock.yaml changes', async () => {
    const changes = [{ filename: 'pnpm-lock.yaml' }];
    mockGetPrChangesCached.mockResolvedValue(changes);
    mockDoAnyChangesMatch.mockImplementation((paths, scopedChanges) =>
      realDoAnyChangesMatch(paths, scopedChanges ?? changes)
    );
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).toContain('Build Storybooks');
    expect(mockGetAffectedPackages).not.toHaveBeenCalled();
  });

  it('emits storybooks when @kbn/storybook is in the affected set', async () => {
    mockGetAffectedPackages.mockResolvedValue(new Set(['@kbn/storybook']));
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).toContain('Build Storybooks');
    expect(mockGetAffectedPackages).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        changedFiles: expect.any(Array),
        ignorePatterns: expect.arrayContaining(['packages/kbn-rspack-optimizer/limits.yml']),
      })
    );
  });

  it('does not emit storybooks for an unrelated affected set', async () => {
    mockGetAffectedPackages.mockResolvedValue(new Set(['@kbn/unified-search-plugin']));
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).not.toContain('Build Storybooks');
  });

  it('emits storybooks when affected-package detection fails', async () => {
    mockGetAffectedPackages.mockRejectedValue(new Error('git merge-base failed'));
    jest.spyOn(console, 'error').mockImplementation();
    const emitted = waitForEmission();

    await importPipelineModule();
    const output = await emitted;

    expect(output).toContain('Build Storybooks');
  });
});
