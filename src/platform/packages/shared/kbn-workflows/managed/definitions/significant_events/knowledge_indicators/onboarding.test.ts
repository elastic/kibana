/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import ONBOARDING_YAML from './onboarding.yaml';
import { createWorkflowLiquidEngine } from '../../../../common/utils';

interface WorkflowStep {
  name: string;
  type: string;
  condition?: string;
  steps?: WorkflowStep[];
  else?: WorkflowStep[];
  status?: string;
  'on-failure'?: { continue?: boolean };
  with?: {
    path?: string;
    'workflow-id'?: string;
    metricsEntitiesExcludedSkipped?: string;
    metricsEntitiesDroppedOverflow?: string;
    metricsEntitiesHandled?: boolean;
    metricsEntitiesSkipReason?: string;
    reason?: string;
    detail?: string;
  };
}

const workflow = parse(ONBOARDING_YAML) as {
  steps: WorkflowStep[];
  triggers: Array<{ inputs?: Array<{ name: string; default?: unknown }> }>;
};
const metricsBranch = workflow.steps.find(({ name }) => name === 'run_metrics_source_onboarding');
const sourceBranch = workflow.steps.find(({ name }) => name === 'run_source_onboarding');

const conditionMatches = (
  step: WorkflowStep | undefined,
  {
    sourceType,
    metricsEntitiesHandled,
  }: {
    sourceType: string;
    metricsEntitiesHandled: boolean;
  }
): boolean => {
  expect(step?.condition).toBeDefined();
  const expression = step?.condition?.slice(3, -2).trim() ?? '';
  return Boolean(
    createWorkflowLiquidEngine().evalValueSync(expression, {
      inputs: { sourceType },
      variables: { metricsEntitiesHandled },
    })
  );
};

const sourceSteps = (metricsEntitiesHandled: boolean): WorkflowStep[] =>
  conditionMatches(sourceBranch, {
    sourceType: 'metrics',
    metricsEntitiesHandled,
  })
    ? (sourceBranch?.steps ?? [])
    : [];

const collectStepsByType = (steps: WorkflowStep[], type: string): WorkflowStep[] =>
  steps.flatMap((step) => [
    ...(step.type === type ? [step] : []),
    ...collectStepsByType(step.steps ?? [], type),
    ...collectStepsByType(step.else ?? [], type),
  ]);

describe('KI onboarding workflow metrics branch', () => {
  it('falls back to the features and queries path when metrics entities are not handled', () => {
    const steps = sourceSteps(false);

    expect(steps.map(({ name }) => name)).toEqual([
      'check_should_identify',
      'run_features',
      'check_should_generate_queries',
      'run_queries',
    ]);
    expect(
      collectStepsByType(steps, 'workflow.execute').map((step) => step.with?.['workflow-id'])
    ).toEqual([
      'system-streams-ki-features-identification',
      'system-streams-ki-queries-generation',
    ]);
  });

  it('skips the features and queries path when metrics entities are handled', () => {
    const steps = sourceSteps(true);

    expect(steps).toEqual([]);
    expect(metricsBranch?.steps?.find(({ name }) => name === 'run_metrics_entities')).toEqual(
      expect.objectContaining({
        with: expect.objectContaining({
          path: '/s/{{ workflow.spaceId }}/internal/streams/{{ inputs.sourceId }}/features/_identify/metrics_entities',
        }),
      })
    );
    expect(
      metricsBranch?.steps?.find(({ name }) => name === 'save_metrics_entities_output')?.with
    ).toMatchObject({
      metricsEntitiesExcludedSkipped:
        '${{ steps.run_metrics_entities.output.excludedSkippedCount | default: 0 }}',
      metricsEntitiesDroppedOverflow:
        '${{ steps.run_metrics_entities.output.droppedOverflowRowsCount | default: 0 }}',
    });
    expect(workflow.steps.find(({ name }) => name === 'output_result')?.with).toMatchObject({
      metricsEntitiesExcludedSkipped: '${{ variables.metricsEntitiesExcludedSkipped }}',
      metricsEntitiesDroppedOverflow: '${{ variables.metricsEntitiesDroppedOverflow }}',
    });
    expect(workflow.steps.find(({ name }) => name === 'keep_alive_persistent')).toMatchObject({
      'on-failure': { continue: true },
    });
    expect(
      conditionMatches(metricsBranch, {
        sourceType: 'metrics',
        metricsEntitiesHandled: true,
      })
    ).toBe(true);
  });

  it('fails after keep-alive when the metrics request fails', () => {
    const keepAliveIndex = workflow.steps.findIndex(({ name }) => name === 'keep_alive_persistent');
    const failureIndex = workflow.steps.findIndex(
      ({ name }) => name === 'exit_if_metrics_request_failed'
    );
    const failureOutput = workflow.steps[failureIndex]?.steps?.[0];

    expect(failureIndex).toBeGreaterThan(keepAliveIndex);
    expect(workflow.steps[failureIndex]?.condition).toBe(
      '${{ steps.run_metrics_entities.error != null }}'
    );
    expect(failureOutput).toMatchObject({
      type: 'workflow.output',
      status: 'failed',
      with: {
        metricsEntitiesHandled: true,
        metricsEntitiesSkipReason: 'request_failed',
      },
    });
  });
});

describe('KI onboarding workflow recency guard', () => {
  it('is off by default', () => {
    const input = workflow.triggers
      .flatMap(({ inputs }) => inputs ?? [])
      .find(({ name }) => name === 'featuresRecencyThresholdHours');

    expect(input?.default).toBe(0);
  });
});

describe('KI onboarding workflow source check', () => {
  it('checks the window the run samples', () => {
    const path = workflow.steps.find(({ name }) => name === 'check_source')?.with?.path ?? '';
    const render = (inputs: Record<string, unknown>): string =>
      createWorkflowLiquidEngine().parseAndRenderSync(path, {
        workflow: { spaceId: 'default' },
        inputs: { sourceId: 'source-a', ...inputs },
      });

    expect(render({ featuresStart: 1000, featuresEnd: 2000 })).toBe(
      '/s/default/internal/streams/source-a/onboarding/_can_onboard?start=1000&end=2000'
    );
    expect(render({ featuresStart: 1000 })).toBe(
      '/s/default/internal/streams/source-a/onboarding/_can_onboard?start=1000'
    );
    expect(render({ featuresEnd: 2000 })).toBe(
      '/s/default/internal/streams/source-a/onboarding/_can_onboard?end=2000'
    );
    expect(render({})).toBe('/s/default/internal/streams/source-a/onboarding/_can_onboard');
  });

  it('cancels with the code, only on an explicit refusal', () => {
    const exit = workflow.steps.find(({ name }) => name === 'exit_if_cannot_onboard');
    const matches = (output?: { canOnboard: boolean }): boolean =>
      Boolean(
        createWorkflowLiquidEngine().evalValueSync(exit?.condition?.slice(3, -2).trim() ?? '', {
          steps: { check_source: { output } },
        })
      );

    expect(exit?.steps?.map(({ type }) => type)).toEqual(['kibana.request', 'workflow.output']);
    expect(exit?.steps?.[1]).toMatchObject({
      status: 'cancelled',
      with: {
        reason: '{{ steps.check_source.output.code }}',
        detail: '{{ steps.check_source.output.reason }}',
      },
    });
    expect(matches({ canOnboard: false })).toBe(true);
    expect(matches()).toBe(false);
  });
});
