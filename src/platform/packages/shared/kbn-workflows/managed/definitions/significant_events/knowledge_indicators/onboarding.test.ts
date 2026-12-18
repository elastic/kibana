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
      'run_visualizations',
    ]);
    expect(
      collectStepsByType(steps, 'workflow.execute').map((step) => step.with?.['workflow-id'])
    ).toEqual([
      'system-streams-ki-features-identification',
      'system-streams-ki-queries-generation',
      'system-streams-ki-visualizations-generation',
    ]);
  });

  it('without new features, skips visualizations only for a source that already has them', () => {
    const skipGate = sourceSteps(false).find(
      ({ name }) => name === 'check_should_generate_queries'
    );
    const gateSteps = skipGate?.steps ?? [];

    expect(gateSteps.find(({ name }) => name === 'set_skip_queries')?.with).toEqual({
      skipQueries: true,
    });
    expect(gateSteps.find(({ name }) => name === 'count_visualizations')).toMatchObject({
      'on-failure': { continue: true },
      with: {
        path: '/s/{{ workflow.spaceId }}/internal/streams/{{ inputs.sourceId }}/visualizations',
      },
    });

    const skipIfPresent = gateSteps.find(({ name }) => name === 'skip_visualizations_if_present');
    const skips = (countVisualizations: { error?: unknown; output?: { total: number } }) =>
      Boolean(
        createWorkflowLiquidEngine().evalValueSync(
          skipIfPresent?.condition?.slice(3, -2).trim() ?? '',
          { steps: { count_visualizations: { error: null, ...countVisualizations } } }
        )
      );
    expect(skips({ output: { total: 0 } })).toBe(false);
    expect(skips({ output: { total: 3 } })).toBe(true);
    expect(skips({ error: { message: 'unavailable' } })).toBe(true);
    expect(skipIfPresent?.steps?.[0]?.with).toEqual({ skipVisualizations: true });
  });

  it('never fails the run on visualization generation', () => {
    const steps = sourceSteps(false);
    expect(
      steps
        .find(({ name }) => name === 'run_visualizations')
        ?.steps?.find(({ name }) => name === 'generate_visualizations')
    ).toMatchObject({ 'on-failure': { continue: true } });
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
  it('cancels only on an explicit refusal', () => {
    const exit = workflow.steps.find(({ name }) => name === 'exit_if_cannot_onboard');
    const matches = (output?: { canOnboard: boolean }): boolean =>
      Boolean(
        createWorkflowLiquidEngine().evalValueSync(exit?.condition?.slice(3, -2).trim() ?? '', {
          steps: { check_source: { output } },
        })
      );

    expect(exit?.steps).toEqual([
      expect.objectContaining({ type: 'workflow.output', status: 'cancelled' }),
    ]);
    expect(matches({ canOnboard: false })).toBe(true);
    expect(matches()).toBe(false);
  });

  it('cancels with the blocker code as reason, which becomes cancellationReason', () => {
    const exit = workflow.steps.find(({ name }) => name === 'exit_if_cannot_onboard');

    expect(exit?.steps?.[0]).toEqual(
      expect.objectContaining({
        with: expect.objectContaining({ reason: '{{ steps.check_source.output.code }}' }),
      })
    );
  });
});
