/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import Path from 'path';
import { REPO_ROOT } from '@kbn/repo-info';
import { ALERTZERO_FRONTIER_RECOMMENDED_ENDPOINTS } from '@kbn/alertzero-common';
import { getManagedWorkflowDefinition } from '@kbn/workflows/managed';
import { parse } from 'yaml';

const SUITE_ID = 'security-attack-discovery-worker';
const GENERATION_WORKFLOW_ID = 'system-security-attack-discovery-batched-generation';
const REVIEW_ANALYSIS_WORKFLOW_ID = 'system-security-attack-discovery-fp-tp-analysis';
const SUITES_CONFIG = Path.resolve(REPO_ROOT, '.buildkite/pipelines/evals/evals.suites.json');

interface EvalsSuiteEntry {
  id: string;
  defaultModelGroups?: string[];
}

type Step = Record<string, unknown>;

const asList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : typeof value === 'string'
      ? [value]
      : [];

const asSteps = (value: unknown): Step[] =>
  Array.isArray(value) ? value.filter((item): item is Step => typeof item === 'object') : [];

/** Every step in the list, including steps nested in any container the step schema allows. */
const flattenSteps = (steps: Step[]): Step[] =>
  steps.flatMap((step) => {
    const branches = [...asSteps(step.cases), ...asSteps(step.branches)];
    const nested = [
      step.steps,
      step.else,
      step.default,
      (step['on-failure'] as Step | undefined)?.fallback,
      (step['iteration-on-failure'] as Step | undefined)?.fallback,
      ...branches.map((branch) => branch.steps),
    ].flatMap(asSteps);
    return [step, ...flattenSteps(nested)];
  });

/** Feature ids a step resolves its model from: `with.feature_id`, then `connector-id-by-feature`. */
const stepFeatureIds = (step: Step): string[] => [
  ...asList((step.with as Step | undefined)?.feature_id),
  ...asList(step['connector-id-by-feature']),
];

/** `.openai-gpt-6-sol-chat_completion` -> `eis/openai-gpt-6-sol`, the form the CI fanout matches. */
const endpointToModelGroup = (endpoint: string): string =>
  `eis/${endpoint.replace(/^\./, '').replace(/-chat_completion$/, '')}`;

describe('model coverage', () => {
  const { suites } = JSON.parse(Fs.readFileSync(SUITES_CONFIG, 'utf-8')) as {
    suites: EvalsSuiteEntry[];
  };
  const suite = suites.find(({ id }) => id === SUITE_ID);

  const workerWorkflows = [GENERATION_WORKFLOW_ID, REVIEW_ANALYSIS_WORKFLOW_ID].map((id) => {
    const definition = getManagedWorkflowDefinition(id) as { yaml?: string } | undefined;
    if (!definition?.yaml)
      throw new Error(`${id} is not a static workflow in the managed registry`);
    const parsed = parse(definition.yaml) as {
      steps?: unknown;
      'on-failure'?: { fallback?: unknown };
    };
    return {
      id,
      steps: flattenSteps([...asSteps(parsed.steps), ...asSteps(parsed['on-failure']?.fallback)]),
    };
  });

  // The default models only stand for the worker if the worker resolves its models from Frontier.
  it.each([
    [GENERATION_WORKFLOW_ID, 'run_batch'],
    [REVIEW_ANALYSIS_WORKFLOW_ID, 'analyze'],
  ])('%s step %s resolves template models, then Frontier', (workflowId, stepName) => {
    const step = workerWorkflows
      .find(({ id }) => id === workflowId)
      ?.steps.find(({ name }) => name === stepName);
    if (!step) throw new Error(`${workflowId} has no step "${stepName}"`);

    expect(stepFeatureIds(step)).toEqual(['alertzero_template_models', 'alertzero_frontier']);
  });

  it('uses no other tier feature in the worker workflows', () => {
    const tierUses = workerWorkflows.flatMap(({ id, steps }) =>
      steps.flatMap((step) =>
        stepFeatureIds(step)
          .filter((featureId) => ['alertzero_efficient', 'alertzero_balanced'].includes(featureId))
          .map((featureId) => `${id}: step "${String(step.name)}" uses ${featureId}`)
      )
    );

    expect(tierUses).toEqual([]);
  });

  // A change to the Frontier tier has to update the suite's defaults in the same PR.
  it('defaults the CI suite to the Frontier tier models', () => {
    expect([...(suite?.defaultModelGroups ?? [])].sort()).toEqual(
      ALERTZERO_FRONTIER_RECOMMENDED_ENDPOINTS.map(endpointToModelGroup).sort()
    );
  });
});
