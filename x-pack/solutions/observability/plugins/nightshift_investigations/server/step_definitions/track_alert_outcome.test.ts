/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { AGENT_BUILDER_HOOK_TRIGGER_SOURCE } from '@kbn/workflows';
import {
  getNightshiftBoundHookWorkflowId,
  NIGHTSHIFT_AGENT_OPTIMIZE_WORKFLOW_ID,
  NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { NIGHTSHIFT_ASSISTANT_AGENT_ID, NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../common';
import { readAutomationIdFromAttachments, type AlertOutcomeServices } from '../alert_outcomes/deps';
import { trackInvestigationAlertOutcome } from '../alert_outcomes/track_investigation';
import { isAuthorizedTrackOrigin, trackAlertOutcomeStepDefinition } from './track_alert_outcome';

jest.mock('../alert_outcomes/track_investigation', () => ({
  trackInvestigationAlertOutcome: jest.fn(),
}));

const mockedTrack = trackInvestigationAlertOutcome as jest.Mock;

const DEFAULT_PARENT = {
  workflowId: getNightshiftBoundHookWorkflowId(
    NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID,
    'default'
  ),
  executionId: 'parent-exec-1',
};

const createStepContext = (
  overrides: {
    input?: Record<string, unknown>;
    workflow?: Record<string, unknown>;
    execution?: Record<string, unknown>;
    parent?: { workflowId: string; executionId: string } | undefined;
  } = {}
) => {
  const input = overrides.input ?? {
    prompt: 'Alert High error rate',
    conversation_id: 'inv-1',
    round_id: 'round-1',
    agent_id: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
    round_connector_id: 'model-1',
    tool_calls: [],
    tool_results: [],
  };
  const workflow = overrides.workflow ?? {
    id: NIGHTSHIFT_AGENT_OPTIMIZE_WORKFLOW_ID,
    name: 'Nightshift Agent Optimize',
    enabled: true,
    spaceId: 'default',
  };
  const execution = overrides.execution ?? {
    id: 'exec-1',
    isTestRun: false,
    startedAt: new Date('2026-11-24T10:05:00.000Z'),
    url: 'https://kibana/exec-1',
    triggeredBy: 'workflow-step',
  };
  const parent = 'parent' in overrides ? overrides.parent : DEFAULT_PARENT;
  return {
    input,
    logger: loggingSystemMock.createLogger(),
    contextManager: {
      getContext: () => ({ workflow, execution, parent }),
      getFakeRequest: () => ({ headers: {} }),
    },
  };
};

describe('isAuthorizedTrackOrigin', () => {
  const baseWorkflow = {
    id: NIGHTSHIFT_AGENT_OPTIMIZE_WORKFLOW_ID,
    name: 'Nightshift Agent Optimize',
    enabled: true,
    spaceId: 'ops',
  };
  const baseExecution = {
    id: 'exec-1',
    isTestRun: false,
    startedAt: new Date(),
    url: 'https://kibana',
  };

  it('allows runs from the space bound agent optimize hook', () => {
    expect(
      isAuthorizedTrackOrigin({
        workflow: baseWorkflow,
        execution: { ...baseExecution, triggeredBy: 'workflow-step' },
        parent: {
          workflowId: getNightshiftBoundHookWorkflowId(
            NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID,
            'ops'
          ),
          executionId: 'parent-1',
        },
      })
    ).toBe(true);
  });

  it('allows direct Agent Builder hook runs of agent_optimize', () => {
    expect(
      isAuthorizedTrackOrigin({
        workflow: baseWorkflow,
        execution: { ...baseExecution, triggeredBy: AGENT_BUILDER_HOOK_TRIGGER_SOURCE },
        parent: undefined,
      })
    ).toBe(true);
  });

  it.each([
    [
      'a custom user workflow calling the step directly',
      {
        workflow: { ...baseWorkflow, id: 'user-custom-workflow' },
        execution: { ...baseExecution, triggeredBy: 'manual' },
        parent: undefined,
      },
    ],
    [
      'a manual API run of agent_optimize',
      {
        workflow: baseWorkflow,
        execution: { ...baseExecution, triggeredBy: 'manual' },
        parent: undefined,
      },
    ],
    [
      'another workflow calling agent_optimize as a child',
      {
        workflow: baseWorkflow,
        execution: { ...baseExecution, triggeredBy: 'workflow-step' },
        parent: { workflowId: 'attacker-workflow', executionId: 'p-1' },
      },
    ],
    [
      'a bound hook from a different space',
      {
        workflow: baseWorkflow,
        execution: { ...baseExecution, triggeredBy: 'workflow-step' },
        parent: {
          workflowId: getNightshiftBoundHookWorkflowId(
            NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID,
            'default'
          ),
          executionId: 'p-1',
        },
      },
    ],
  ])('rejects %s', (_, ctx) => {
    expect(isAuthorizedTrackOrigin(ctx)).toBe(false);
  });
});

describe('trackAlertOutcomeStepDefinition', () => {
  beforeEach(() => {
    mockedTrack.mockReset().mockResolvedValue({ state: 'tracking', source: 'elastic' });
  });

  it('checks isEnabled before constructing track deps', async () => {
    const getTrackDeps = jest.fn();
    const services: AlertOutcomeServices = {
      isEnabled: () => false,
      getTrackDeps,
    };
    const step = trackAlertOutcomeStepDefinition(() => services);

    await expect(step.handler(createStepContext() as never)).resolves.toEqual({
      output: { skip_reason: 'disabled' },
    });
    expect(getTrackDeps).not.toHaveBeenCalled();
    expect(mockedTrack).not.toHaveBeenCalled();
  });

  it('rejects unauthorized callers before building deps', async () => {
    const getTrackDeps = jest.fn();
    const services: AlertOutcomeServices = {
      isEnabled: () => true,
      getTrackDeps,
    };
    const step = trackAlertOutcomeStepDefinition(() => services);

    await expect(
      step.handler(
        createStepContext({
          execution: {
            id: 'exec-1',
            isTestRun: false,
            startedAt: new Date(),
            url: 'https://kibana',
            triggeredBy: 'manual',
          },
          parent: undefined,
        }) as never
      )
    ).resolves.toEqual({
      output: { skip_reason: 'unauthorized' },
    });
    expect(getTrackDeps).not.toHaveBeenCalled();
  });

  it.each([
    ['replay runs', { replay: true }, 'replay'],
    ['non-investigator agents', { agent_id: NIGHTSHIFT_ASSISTANT_AGENT_ID }, 'unsupported_agent'],
    ['missing conversation_id', { conversation_id: '' }, 'no_round'],
    ['missing round_id', { round_id: '' }, 'no_round'],
  ])('skips %s before building deps', async (_, overrides, expectedSkip) => {
    const getTrackDeps = jest.fn();
    const services: AlertOutcomeServices = {
      isEnabled: () => true,
      getTrackDeps,
    };
    const step = trackAlertOutcomeStepDefinition(() => services);

    await expect(
      step.handler(
        createStepContext({
          input: {
            prompt: 'Alert',
            conversation_id: 'inv-1',
            round_id: 'round-1',
            agent_id: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
            ...overrides,
          },
        }) as never
      )
    ).resolves.toEqual({ output: { skip_reason: expectedSkip } });
    expect(getTrackDeps).not.toHaveBeenCalled();
  });

  it('runs tracking for an authorized investigator first round', async () => {
    const deps = { fake: true };
    const getTrackDeps = jest.fn().mockResolvedValue(deps);
    const services: AlertOutcomeServices = {
      isEnabled: () => true,
      getTrackDeps,
    };
    const step = trackAlertOutcomeStepDefinition(() => services);

    await expect(step.handler(createStepContext() as never)).resolves.toEqual({
      output: { state: 'tracking', source: 'elastic' },
    });
    expect(getTrackDeps).toHaveBeenCalledWith(expect.anything(), {
      investigationId: 'inv-1',
      connectorId: undefined,
      roundConnectorId: 'model-1',
    });
    expect(mockedTrack).toHaveBeenCalledWith(
      deps,
      expect.objectContaining({
        spaceId: 'default',
        investigationId: 'inv-1',
        roundId: 'round-1',
        prompt: 'Alert High error rate',
      })
    );
  });
});

describe('readAutomationIdFromAttachments', () => {
  it('reads nightshift_automation_id from the first version of investigation_context', () => {
    expect(
      readAutomationIdFromAttachments([
        {
          id: 'investigation_context',
          type: 'text',
          versions: [
            { data: { content: JSON.stringify({ nightshift_automation_id: 'auto-123' }) } },
            { data: { content: JSON.stringify({ nightshift_automation_id: 'later' }) } },
          ],
        },
      ])
    ).toBe('auto-123');
    expect(readAutomationIdFromAttachments([])).toBeUndefined();
    expect(
      readAutomationIdFromAttachments([
        {
          id: 'investigation_context',
          type: 'text',
          versions: [{ data: { content: 'not json' } }],
        },
      ])
    ).toBeUndefined();
  });
});
