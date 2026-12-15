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
import {
  mergeQueueEnv,
  mergeQueueSteps,
  renderSteps,
  spoofStatusChecks,
} from '#pipeline-utils/step-library';

const mockEmitPipeline = jest.fn();
const mockGetAgentImageConfig = jest.fn();

jest.mock('#pipeline-utils', () => ({
  emitPipeline: mockEmitPipeline,
  getAgentImageConfig: mockGetAgentImageConfig,
}));

const AGENTS_YAML = 'agents:\n  provider: gcp\n  image: family/test-image\n';

// The steps of `.buildkite/pipelines/merge_queue.yml`, in order, by key, label or wait.
const YAML_STEP_IDS = [
  'pre_build',
  'pick_test_group_run_order',
  'check_types',
  'wait',
  'Spoof Status Checks',
  'build',
  'check_oas_snapshot',
  'quick_checks',
  'checks',
  'linting',
  'linting_with_types',
  'Mark CI Stats as ready',
  'wait',
  'Post-Build',
];

interface ParsedStep {
  key?: string;
  label?: string;
  wait?: null;
  depends_on?: unknown;
}

const stepId = ({ key, label, wait }: ParsedStep) =>
  key ?? label ?? (wait === null ? 'wait' : undefined);

const emitMergeQueuePipeline = async () => {
  await jest.isolateModulesAsync(async () => {
    await import('./pipeline.ts');
  });
  expect(mockEmitPipeline).toHaveBeenCalledTimes(1);
  const [chunks] = mockEmitPipeline.mock.calls[0];
  return parse(chunks.join('\n'));
};

describe('merge_queue pipeline generation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAgentImageConfig.mockReturnValue(AGENTS_YAML);
  });

  it('emits the steps of the old YAML in the same order', async () => {
    const { steps } = await emitMergeQueuePipeline();

    expect(steps.map(stepId)).toEqual(YAML_STEP_IDS);
  });

  it('takes the pipeline-level agents from getAgentImageConfig and sets the commit status env', async () => {
    const pipeline = await emitMergeQueuePipeline();

    expect(mockGetAgentImageConfig).toHaveBeenCalledWith({ returnYaml: true });
    expect(pipeline.agents).toEqual(parse(AGENTS_YAML).agents);
    expect(pipeline.env).toEqual({
      GITHUB_COMMIT_STATUS_ENABLED: 'true',
      GITHUB_COMMIT_STATUS_CONTEXT: 'kibana-ci',
    });
  });

  // The pipeline definition still points at the YAML until the new definition is applied from main.
  it('renders the same document as merge_queue.yml, after the semantic normalization', () => {
    const fragment = yamlFragment('merge_queue');

    expect(
      loadFragmentDocument({
        ...fragment,
        steps: mergeQueueSteps,
        env: mergeQueueEnv,
        agents: DEFAULT_AGENT_IMAGE_CONFIG,
      })
    ).toEqual(loadFragmentDocument(fragment));
  });

  it('renders Spoof Status Checks alone, with no dependency on other steps', () => {
    const { steps } = parse(renderSteps(spoofStatusChecks(), { header: true }));

    expect(steps.map(stepId)).toEqual(['Spoof Status Checks']);
    expect(steps[0].depends_on).toBeUndefined();
  });
});
