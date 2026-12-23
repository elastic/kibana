/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Scalar } from 'yaml';
import type { LineCounter } from 'yaml';
import { validateDeprecatedStepTypes } from './validate_deprecated_step_types';
import type { StepPropInfo } from '../../../entities/workflows/store/workflow_detail/utils/build_workflow_lookup';
import { createStepInfo, createWorkflowLookup } from '../../../shared/test_utils';

const mockLineCounter: LineCounter = {
  linePos: (offset: number) => ({ line: offset + 1, col: 1 }),
  lineStarts: [],
  addNewLine(offset: number): number {
    return offset + 1;
  },
};

function createPropInfo(
  path: string[],
  value: unknown,
  valueRange: [number, number, number]
): StepPropInfo {
  const keyNode = new Scalar(path[path.length - 1]);
  keyNode.range = [0, 4, 4];

  const valueNode = new Scalar(value);
  valueNode.range = valueRange;

  return {
    path,
    keyNode,
    valueNode,
  };
}

describe('validateDeprecatedStepTypes', () => {
  it('returns a warning for deprecated step types with replacements', () => {
    const deprecatedStep = createStepInfo({
      stepId: 'create_case',
      stepType: 'kibana.createCase',
      propInfos: {
        type: createPropInfo(['type'], 'kibana.createCase', [10, 20, 20]),
      },
    });

    const results = validateDeprecatedStepTypes(
      createWorkflowLookup([deprecatedStep]),
      mockLineCounter
    );

    expect(results).toEqual([
      expect.objectContaining({
        owner: 'deprecated-step-validation',
        ruleId: 'deprecatedStepType',
        severity: 'warning',
        hoverMessage: null,
        message: 'Step type "kibana.createCase" is deprecated. Use "cases.createCase" instead.',
        startLineNumber: 11,
        endLineNumber: 21,
      }),
    ]);
  });

  it('returns a warning for prefix-matched deprecated step types (AI connectors)', () => {
    const aiStep = createStepInfo({
      stepId: 'ai_call',
      stepType: 'inference.completion',
      propInfos: {
        type: createPropInfo(['type'], 'inference.completion', [10, 20, 20]),
      },
    });

    const results = validateDeprecatedStepTypes(createWorkflowLookup([aiStep]), mockLineCounter);

    expect(results).toEqual([
      expect.objectContaining({
        owner: 'deprecated-step-validation',
        ruleId: 'deprecatedStepType',
        severity: 'warning',
        message: 'Step type "inference.completion" is deprecated. Use "ai.prompt" instead.',
      }),
    ]);
  });

  it.each(['slack', 'slack_api.postMessage'])(
    'returns a migration warning for deprecated Slack V1 step type %s',
    (stepType) => {
      const slackStep = createStepInfo({
        stepId: 'send_slack',
        stepType,
        propInfos: {
          type: createPropInfo(['type'], stepType, [10, 20, 20]),
        },
      });

      const results = validateDeprecatedStepTypes(
        createWorkflowLookup([slackStep]),
        mockLineCounter
      );

      expect(results[0]).toMatchObject({
        owner: 'deprecated-step-validation',
        severity: 'warning',
        message:
          'This step uses a legacy Slack connector. Use the current Slack connector instead.',
      });
    }
  );

  it.each([
    ['crowdstrike.getAgentDetails', 'CrowdStrike', 'CrowdStrike Falcon'],
    ['sentinelone.isolateHost', 'SentinelOne', 'SentinelOne (v2)'],
    [
      'microsoft_defender_endpoint.isolateHost',
      'Microsoft Defender for Endpoint',
      'Microsoft Defender for Endpoint (v2)',
    ],
    ['teams', 'Microsoft Teams', 'Microsoft Teams (v2)'],
    ['pagerduty', 'PagerDuty', 'PagerDuty (MCP)'],
    ['servicenow-itsm.pushToService', 'ServiceNow', 'current ServiceNow'],
  ])('returns a migration warning for legacy step type %s', (stepType, legacyName, name) => {
    const step = createStepInfo({
      stepId: 'respond',
      stepType,
      propInfos: { type: createPropInfo(['type'], stepType, [10, 20, 20]) },
    });

    const results = validateDeprecatedStepTypes(createWorkflowLookup([step]), mockLineCounter);

    expect(results).toEqual([
      expect.objectContaining({
        severity: 'warning',
        message: `This step uses a legacy ${legacyName} connector. Use the ${name} connector instead.`,
      }),
    ]);
  });

  it('returns no warnings for non-deprecated step types', () => {
    const currentStep = createStepInfo({
      stepId: 'create_case',
      stepType: 'cases.createCase',
      propInfos: {
        type: createPropInfo(['type'], 'cases.createCase', [10, 20, 20]),
      },
    });

    const results = validateDeprecatedStepTypes(
      createWorkflowLookup([currentStep]),
      mockLineCounter
    );

    expect(results).toEqual([]);
  });
});
