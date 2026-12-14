/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The Slack `/investigate` workflow as it ships, minus `run_as`, run by the real execution engine. The
 * investigation start is a recording stand-in with the real step's input schema, so the test
 * reads what the engine rendered from the slash command event.
 */

import { parse, stringify } from 'yaml';
import { evaluateKql } from '@kbn/eval-kql';
import { NIGHTSHIFT_SUPPORTED_SPACE_ID } from '@kbn/nightshift-shared';
import { ExecutionStatus } from '@kbn/workflows';
import {
  getManagedWorkflowDefinition,
  NIGHTSHIFT_BOUND_SLACK_COMMAND_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { WorkflowRunFixture } from '@kbn/workflows-execution-engine/test_helpers';
import { triggerInvestigationStepCommonDefinition } from '../common/workflows/steps/trigger_investigation';

const renderYaml = (): string => {
  const definition = getManagedWorkflowDefinition(NIGHTSHIFT_BOUND_SLACK_COMMAND_WORKFLOW_ID);
  if (!definition || !('yamlTemplate' in definition) || !definition.yamlTemplate) {
    throw new Error(
      `Managed definition ${NIGHTSHIFT_BOUND_SLACK_COMMAND_WORKFLOW_ID} has no template`
    );
  }
  return definition.yamlTemplate({ serviceAccountId: 'kibana/nightshift_agent' });
};
const yaml = renderYaml();
// The fixture engine has no service account execution; running as the account is the engine's
// concern, not this workflow's.
const {
  settings: { run_as: _runAs, ...settings },
  ...unbound
} = parse(yaml);
const unboundYaml = stringify({ ...unbound, settings });

const event = {
  connectorId: 'elastic-apps-slack',
  workspace: 'T1',
  channel: 'C1',
  channelName: 'incidents',
  user: 'U1',
  userName: 'ada',
  command: '/investigate',
  text: 'checkout is returning 500s',
};

const setup = (startResult: () => Promise<Record<string, unknown>>) => {
  const engine = new WorkflowRunFixture({ spaceId: NIGHTSHIFT_SUPPORTED_SPACE_ID });
  const start = jest.fn((_input: Record<string, unknown>) => startResult());
  const trigger = createServerStepDefinition({
    ...triggerInvestigationStepCommonDefinition,
    handler: async (context) => ({ output: await start(context.input) }),
  });
  engine.dependencies.workflowsExtensions.hasStepDefinition = jest.fn(
    (stepType: string) => stepType === trigger.id
  ) as never;
  engine.dependencies.workflowsExtensions.getStepDefinition = jest.fn((stepType: string) =>
    stepType === trigger.id ? trigger : undefined
  ) as never;
  const run = (triggeredBy: string) =>
    engine.runWorkflow({ workflowYaml: unboundYaml, event, triggeredBy });
  const status = () =>
    engine.workflowExecutionRepositoryMock.workflowExecutions.get('fake_workflow_execution_id')
      ?.status;
  const stepExecution = (stepId: string) =>
    [...engine.stepExecutionRepositoryMock.stepExecutions.values()].find(
      (candidate) => candidate.stepId === stepId
    );
  const ranStep = (stepId: string) => stepExecution(stepId) !== undefined;
  const stepInput = (stepId: string) =>
    stepExecution(stepId)?.input as Record<string, string> | undefined;
  return { start, run, status, ranStep, stepInput };
};

describe('Nightshift Slack /investigate workflow', () => {
  it('triggers on /investigate with text only', () => {
    const [{ on }] = parse(yaml).triggers;
    const matches = (payload: Record<string, unknown>) =>
      evaluateKql(on.condition, { event: payload });

    expect(matches(event)).toBe(true);
    expect(matches({ ...event, command: '/other' })).toBe(false);
    expect(matches({ ...event, text: undefined })).toBe(false);
  });

  it('starts a manual investigation that posts its progress to the channel', async () => {
    const { start, run, status, ranStep } = setup(async () => ({
      investigation_id: 'investigation-1',
    }));

    await run('slack2.slash_command');

    expect(status()).toBe(ExecutionStatus.COMPLETED);
    expect(start).toHaveBeenCalledTimes(1);
    const [input] = start.mock.calls[0];
    expect(input).toMatchObject({
      subject_type: 'manual',
      trigger_type: 'manual',
      summary: 'checkout is returning 500s',
      notificationDestinations: [
        { type: 'slack', connector_id: 'elastic-apps-slack', params: { channel: 'C1' } },
      ],
    });
    expect(input).not.toHaveProperty('subject_id');
    expect(input.message).toContain('<@U1>');
    expect(input.message).toContain('checkout is returning 500s');
    expect(ranStep('report_failure')).toBe(false);
  });

  it('tells the channel when the investigation cannot start', async () => {
    const { run, stepInput } = setup(async () => {
      throw new Error('no service account');
    });

    await run('slack2.slash_command');

    // The fixture has no connectors, so the post itself fails; what the engine sent is the point.
    expect(stepInput('report_failure')).toMatchObject({ channel: 'C1' });
    expect(stepInput('report_failure')?.text).toContain('<@U1>');
  });

  // A direct run takes its event from the caller, so it could post anywhere as the account.
  it('refuses a run its Slack trigger did not start', async () => {
    const { start, run, status } = setup(async () => ({ investigation_id: 'investigation-1' }));

    await run('manual');

    expect(status()).toBe(ExecutionStatus.FAILED);
    expect(start).not.toHaveBeenCalled();
  });
});
