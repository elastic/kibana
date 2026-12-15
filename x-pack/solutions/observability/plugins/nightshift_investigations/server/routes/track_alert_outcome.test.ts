/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import {
  AGENT_BUILDER_HOOK_TRIGGER_SOURCE,
  ExecutionStatus,
  WORKFLOW_STEP_TRIGGER_SOURCE,
  type WorkflowExecutionDto,
} from '@kbn/workflows';
import {
  getNightshiftBoundHookWorkflowId,
  NIGHTSHIFT_AGENT_OPTIMIZE_WORKFLOW_ID,
  NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../common';
import type { AlertOutcomeServices } from '../alert_outcomes/deps';
import { trackInvestigationAlertOutcome } from '../alert_outcomes/track_investigation';
import { isAuthorizedTrackExecution, trackAlertOutcomeRoute } from './track_alert_outcome';

jest.mock('../alert_outcomes/track_investigation', () => ({
  trackInvestigationAlertOutcome: jest.fn(),
}));

const endpoint = 'POST /internal/nightshift/alert_outcomes/_track' as const;
const { handler } = trackAlertOutcomeRoute[endpoint];

const boundHookId = getNightshiftBoundHookWorkflowId(
  NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID,
  'default'
);

const defaultContext = (): Record<string, unknown> => ({
  parentWorkflowId: boundHookId,
  parentWorkflowExecutionId: 'parent-1',
  executionChain: [{ executionId: 'parent-1', invocation: 'sync', workflowId: boundHookId }],
  inputs: {
    prompt: 'Alert fired on overview-prod',
    conversation_id: 'inv-1',
    round_id: 'round-1',
    agent_id: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
    round_connector_id: 'anthropic-claude-4-5-haiku',
    tool_calls: [{ tool_id: 'sandbox_bash', tool_call_id: 'tc-1', params: { command: 'ls' } }],
    tool_results: [{ tool_call_id: 'tc-1', results: [{ type: 'text', data: 'ok' }] }],
  },
});

const makeExecution = (overrides: Partial<WorkflowExecutionDto> = {}): WorkflowExecutionDto =>
  ({
    id: 'exec-1',
    spaceId: 'default',
    workflowId: NIGHTSHIFT_AGENT_OPTIMIZE_WORKFLOW_ID,
    status: ExecutionStatus.RUNNING,
    isTestRun: false,
    triggeredBy: WORKFLOW_STEP_TRIGGER_SOURCE,
    startedAt: '2026-11-24T10:00:00.000Z',
    context: defaultContext(),
    ...overrides,
  }) as WorkflowExecutionDto;

const makeWorkflowRequest = (executionId = 'exec-1'): KibanaRequest =>
  ({
    spaceId: 'default',
    isInternalApiRequest: true,
    headers: { 'x-kibana-workflow-execution-id': executionId },
  }) as unknown as KibanaRequest;

const makeResources = ({
  enabled = true,
  request = makeWorkflowRequest(),
  body = { execution_id: 'exec-1' },
  execution = makeExecution(),
  getTrackDeps = jest.fn().mockResolvedValue({ fake: 'deps' }),
}: {
  enabled?: boolean;
  request?: KibanaRequest;
  body?: Record<string, unknown> | null;
  execution?: WorkflowExecutionDto | null;
  getTrackDeps?: jest.Mock;
} = {}) => {
  const logger = loggerMock.create();
  const getWorkflowExecution = jest.fn().mockResolvedValue(execution);
  const services: AlertOutcomeServices = {
    isEnabled: () => enabled,
    getTrackDeps,
    getPollDeps: jest.fn(),
  };
  return {
    logger,
    getWorkflowExecution,
    getTrackDeps,
    resources: {
      request,
      params: { body },
      logger,
      getSpaceId: () => 'default',
      getWorkflowsManagement: () => ({ management: { getWorkflowExecution } }),
      getAlertOutcomeServices: () => services,
    },
  };
};

describe('isAuthorizedTrackExecution', () => {
  it('allows an in-flight agent_optimize run triggered directly by an agent-builder hook', () => {
    expect(
      isAuthorizedTrackExecution(
        makeExecution({
          triggeredBy: AGENT_BUILDER_HOOK_TRIGGER_SOURCE,
          context: { inputs: {} },
        })
      )
    ).toBe(true);
  });

  it('allows an in-flight agent_optimize run invoked by the space bound hook wrapper', () => {
    expect(isAuthorizedTrackExecution(makeExecution())).toBe(true);
  });

  it('falls back to context.executionChain when parentWorkflowId is absent', () => {
    expect(
      isAuthorizedTrackExecution(
        makeExecution({
          context: {
            executionChain: [{ executionId: 'p1', invocation: 'sync', workflowId: boundHookId }],
          },
        })
      )
    ).toBe(true);
  });

  it.each<[string, Partial<WorkflowExecutionDto>]>([
    ['manual run of agent_optimize', { triggeredBy: 'manual', context: { inputs: {} } }],
    [
      'manual run carrying spoofed parentWorkflowId',
      { triggeredBy: 'manual', context: { parentWorkflowId: boundHookId } },
    ],
    [
      'wrong workflow id',
      { workflowId: 'other-workflow', triggeredBy: AGENT_BUILDER_HOOK_TRIGGER_SOURCE },
    ],
    [
      'wrong parent workflow',
      {
        context: {
          parentWorkflowId: 'user-workflow',
          executionChain: [{ executionId: 'p1', invocation: 'sync', workflowId: 'user-workflow' }],
        },
      },
    ],
    [
      'bound wrapper from another space',
      {
        context: {
          parentWorkflowId: getNightshiftBoundHookWorkflowId(
            NIGHTSHIFT_BOUND_AGENT_OPTIMIZE_WORKFLOW_ID,
            'other'
          ),
        },
      },
    ],
    ['test run', { isTestRun: true }],
    ['completed execution (replay guard)', { status: ExecutionStatus.COMPLETED }],
    ['failed execution', { status: ExecutionStatus.FAILED }],
  ])('rejects %s', (_, overrides) => {
    expect(isAuthorizedTrackExecution(makeExecution(overrides))).toBe(false);
  });
});

describe('POST /internal/nightshift/alert_outcomes/_track', () => {
  beforeEach(() => {
    jest.mocked(trackInvestigationAlertOutcome).mockReset();
  });

  it('short-circuits before reading ES when the feature flag is off', async () => {
    const { resources, getWorkflowExecution } = makeResources({ enabled: false });
    await expect(handler(resources as never)).resolves.toEqual({ skip_reason: 'disabled' });
    expect(getWorkflowExecution).not.toHaveBeenCalled();
  });

  it('rejects external requests without internal workflow headers', async () => {
    const request = {
      spaceId: 'default',
      isInternalApiRequest: false,
      headers: {},
    } as unknown as KibanaRequest;
    const { resources, getWorkflowExecution } = makeResources({ request });
    await expect(handler(resources as never)).resolves.toEqual({ skip_reason: 'unauthorized' });
    expect(getWorkflowExecution).not.toHaveBeenCalled();
  });

  it('rejects requests whose body execution_id disagrees with the workflow header', async () => {
    const { resources, getWorkflowExecution } = makeResources({
      body: { execution_id: 'different-exec' },
    });
    await expect(handler(resources as never)).resolves.toEqual({ skip_reason: 'unauthorized' });
    expect(getWorkflowExecution).not.toHaveBeenCalled();
  });

  it('rejects unauthorized or terminal executions', async () => {
    const { resources } = makeResources({
      execution: makeExecution({ triggeredBy: 'manual', context: { inputs: {} } }),
    });
    await expect(handler(resources as never)).resolves.toEqual({ skip_reason: 'unauthorized' });
    expect(trackInvestigationAlertOutcome).not.toHaveBeenCalled();
  });

  it('returns disabled for test runs', async () => {
    const { resources } = makeResources({
      execution: makeExecution({ isTestRun: true }),
    });
    await expect(handler(resources as never)).resolves.toEqual({ skip_reason: 'disabled' });
  });

  it('skips replay runs, unsupported agents, and missing rounds', async () => {
    const replayCase = makeResources({
      execution: makeExecution({
        context: {
          parentWorkflowId: boundHookId,
          inputs: {
            conversation_id: 'inv-1',
            round_id: 'r1',
            agent_id: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
            replay: true,
          },
        },
      }),
    });
    await expect(handler(replayCase.resources as never)).resolves.toEqual({
      skip_reason: 'replay',
    });

    const wrongAgent = makeResources({
      execution: makeExecution({
        context: {
          parentWorkflowId: boundHookId,
          inputs: { conversation_id: 'inv-1', round_id: 'r1', agent_id: 'other.agent' },
        },
      }),
    });
    await expect(handler(wrongAgent.resources as never)).resolves.toEqual({
      skip_reason: 'unsupported_agent',
    });

    const noRound = makeResources({
      execution: makeExecution({
        context: {
          parentWorkflowId: boundHookId,
          inputs: { agent_id: NIGHTSHIFT_INVESTIGATION_AGENT_ID },
        },
      }),
    });
    await expect(handler(noRound.resources as never)).resolves.toEqual({ skip_reason: 'no_round' });
  });

  it('reads trusted round inputs from the execution document and tracks the alert outcome', async () => {
    jest
      .mocked(trackInvestigationAlertOutcome)
      .mockResolvedValue({ state: 'tracking', source: 'elastic' });
    const { resources, getWorkflowExecution, getTrackDeps } = makeResources();

    await expect(handler(resources as never)).resolves.toEqual({
      state: 'tracking',
      source: 'elastic',
    });

    expect(getWorkflowExecution).toHaveBeenCalledWith('exec-1', 'default', {
      includeInput: true,
      includeOutput: false,
      omitStepExecutions: true,
      request: resources.request,
    });
    expect(getTrackDeps).toHaveBeenCalledWith(resources.request, {
      investigationId: 'inv-1',
      connectorId: undefined,
      roundConnectorId: 'anthropic-claude-4-5-haiku',
    });
    expect(trackInvestigationAlertOutcome).toHaveBeenCalledWith(
      { fake: 'deps' },
      expect.objectContaining({
        spaceId: 'default',
        investigationId: 'inv-1',
        roundId: 'round-1',
        prompt: 'Alert fired on overview-prod',
        executionStartedAt: '2026-11-24T10:00:00.000Z',
        toolCalls: [
          expect.objectContaining({
            tool_id: 'sandbox_bash',
            results: [{ type: 'text', data: 'ok' }],
          }),
        ],
      })
    );
  });

  it('catches errors, logs a warning, and returns skip_reason=failed instead of throwing', async () => {
    jest.mocked(trackInvestigationAlertOutcome).mockRejectedValue(new Error('boom'));
    const { resources, logger } = makeResources();

    await expect(handler(resources as never)).resolves.toEqual({ skip_reason: 'failed' });
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });
});
