/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { DEFAULT_AGENT_IMAGE_CONFIG } from '../../../pipeline-utils/agent_images.ts';
import {
  loadFragmentDocument,
  yamlFragment,
} from '../../../pipeline-utils/step-library/fragments.ts';
import { onMergeEnv, onMergeSteps } from '#pipeline-utils/step-library';

const mockEmitPipeline = jest.fn();
const mockGetAgentImageConfig = jest.fn();

jest.mock('#pipeline-utils', () => ({
  emitPipeline: mockEmitPipeline,
  getAgentImageConfig: mockGetAgentImageConfig,
}));

const AGENTS_YAML = 'agents:\n  provider: gcp\n  image: family/test-image\n';

// The steps of `.buildkite/pipelines/on_merge.yml`, in order, by key, label or wait.
const YAML_STEP_IDS = [
  'pre_build',
  'pick_test_group_run_order',
  'wait',
  'build',
  'quick_checks',
  'checks',
  'linting',
  'linting_with_types',
  'check_types',
  'check_oas_snapshot',
  'report_package_metrics',
  'Mark CI Stats as ready',
  'build_scout_tests',
  'Trigger Security Solution on-merge tests',
  'storybooks',
  'Extract Saved Object migration plugin types',
  'wait',
  'Post-Build',
  'wait',
  'Trigger container image build',
];

type ParsedStep = string | { key?: string; label?: string; wait?: null };

const stepId = (step: ParsedStep) =>
  typeof step === 'string' ? step : (step.key ?? step.label ?? (step.wait === null ? 'wait' : ''));

const emitOnMergePipeline = async () => {
  await jest.isolateModulesAsync(async () => {
    await import('./pipeline.ts');
  });
  expect(mockEmitPipeline).toHaveBeenCalledTimes(1);
  const [chunks] = mockEmitPipeline.mock.calls[0];
  return parse(chunks.join('\n'));
};

describe('on_merge pipeline generation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAgentImageConfig.mockReturnValue(AGENTS_YAML);
  });

  it('emits the steps of the YAML in the same order', async () => {
    const { steps } = await emitOnMergePipeline();

    expect(steps.map(stepId)).toEqual(YAML_STEP_IDS);
  });

  it('takes the pipeline-level agents from getAgentImageConfig and sets the env', async () => {
    const pipeline = await emitOnMergePipeline();

    expect(mockGetAgentImageConfig).toHaveBeenCalledWith({ returnYaml: true });
    expect(pipeline.agents).toEqual(parse(AGENTS_YAML).agents);
    expect(pipeline.env).toEqual({
      GITHUB_COMMIT_STATUS_ENABLED: 'true',
      GITHUB_COMMIT_STATUS_CONTEXT: 'buildkite/on-merge',
      ON_MERGE_SELECTIVE_MODE: 'shadow',
    });
  });

  // The pipeline definition still points at the YAML until the cutover.
  it('renders the same document as on_merge.yml, after the semantic normalization', () => {
    const fragment = yamlFragment('on_merge');

    expect(
      loadFragmentDocument({
        ...fragment,
        steps: onMergeSteps,
        env: onMergeEnv,
        agents: DEFAULT_AGENT_IMAGE_CONFIG,
      })
    ).toEqual(loadFragmentDocument(fragment));
  });

  it('has no step that sets provider, image project or a gate', async () => {
    const { steps } = await emitOnMergePipeline();
    const pinned = steps.filter(
      (step: { agents?: Record<string, unknown>; env?: Record<string, unknown> }) =>
        typeof step === 'object' &&
        (step.agents?.provider === 'gcp' ||
          step.agents?.imageProject !== undefined ||
          step.env?.CHECK_GATE !== undefined)
    );

    expect(pinned).toEqual([]);
  });
});
