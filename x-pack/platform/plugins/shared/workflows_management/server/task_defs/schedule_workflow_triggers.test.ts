/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { WorkflowYaml } from '@kbn/workflows';

import { scheduleWorkflowTriggers } from './schedule_workflow_triggers';
import type { WorkflowTaskScheduler } from '../tasks/workflow_task_scheduler';

const logger = loggerMock.create();
const mockRequest = {} as any;

const makeMockScheduler = (): jest.Mocked<WorkflowTaskScheduler> =>
  ({
    scheduleWorkflowTask: jest.fn().mockResolvedValue('task-1'),
  }) as any;

const baseDefinition: WorkflowYaml = {
  triggers: [{ type: 'scheduled', with: { every: '5m' } }, { type: 'manual' }],
  steps: [],
  name: 'Test',
  enabled: true,
  version: '1',
};

describe('scheduleWorkflowTriggers', () => {
  beforeEach(() => jest.clearAllMocks());

  it('schedules only triggers with type "scheduled"', async () => {
    const scheduler = makeMockScheduler();

    await scheduleWorkflowTriggers({
      workflowId: 'wf-1',
      definition: baseDefinition,
      definitionHash: 'binding-of-the-definition',
      enabled: true,
      valid: true,
      spaceId: 'default',
      request: mockRequest,
      taskScheduler: scheduler,
      logger,
    });

    expect(scheduler.scheduleWorkflowTask).toHaveBeenCalledTimes(1);
    expect(scheduler.scheduleWorkflowTask).toHaveBeenCalledWith(
      'wf-1',
      'default',
      expect.objectContaining({ type: 'scheduled' }),
      { request: mockRequest, definitionHash: 'binding-of-the-definition' }
    );
  });

  it('binds a newly created Owner schedule without the creating request', async () => {
    const scheduler = makeMockScheduler();
    await scheduleWorkflowTriggers({
      workflowId: 'wf-1',
      workflowUid: 'uid',
      run_as_activation_id: 'activation',
      definition: { ...baseDefinition, settings: { run_as: 'owner' } },
      definitionHash: 'hash',
      enabled: true,
      valid: true,
      spaceId: 'default',
      request: mockRequest,
      taskScheduler: scheduler,
      logger,
    });

    expect(scheduler.scheduleWorkflowTask).toHaveBeenCalledWith(
      'wf-1',
      'default',
      expect.objectContaining({ type: 'scheduled' }),
      { definitionHash: 'hash', workflowUid: 'uid', activationId: 'activation' }
    );
  });

  it('does not schedule when workflow is disabled', async () => {
    const scheduler = makeMockScheduler();

    await scheduleWorkflowTriggers({
      workflowId: 'wf-1',
      definition: baseDefinition,
      definitionHash: 'binding-of-the-definition',
      enabled: false,
      valid: true,
      spaceId: 'default',
      request: mockRequest,
      taskScheduler: scheduler,
      logger,
    });

    expect(scheduler.scheduleWorkflowTask).not.toHaveBeenCalled();
  });

  it('does not schedule when workflow is invalid', async () => {
    const scheduler = makeMockScheduler();

    await scheduleWorkflowTriggers({
      workflowId: 'wf-1',
      definition: baseDefinition,
      definitionHash: 'binding-of-the-definition',
      enabled: true,
      valid: false,
      spaceId: 'default',
      request: mockRequest,
      taskScheduler: scheduler,
      logger,
    });

    expect(scheduler.scheduleWorkflowTask).not.toHaveBeenCalled();
  });

  it('does nothing when taskScheduler is null', async () => {
    await scheduleWorkflowTriggers({
      workflowId: 'wf-1',
      definition: baseDefinition,
      definitionHash: 'binding-of-the-definition',
      enabled: true,
      valid: true,
      spaceId: 'default',
      request: mockRequest,
      taskScheduler: null,
      logger,
    });

    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('does nothing when definition is undefined', async () => {
    const scheduler = makeMockScheduler();

    await scheduleWorkflowTriggers({
      workflowId: 'wf-1',
      definition: undefined,
      definitionHash: 'binding-of-the-definition',
      enabled: true,
      valid: true,
      spaceId: 'default',
      request: mockRequest,
      taskScheduler: scheduler,
      logger,
    });

    expect(scheduler.scheduleWorkflowTask).not.toHaveBeenCalled();
  });

  it('does nothing when definition has no triggers', async () => {
    const scheduler = makeMockScheduler();

    await scheduleWorkflowTriggers({
      workflowId: 'wf-1',
      definition: { ...baseDefinition, triggers: undefined } as any,
      definitionHash: 'binding-of-the-definition',
      enabled: true,
      valid: true,
      spaceId: 'default',
      request: mockRequest,
      taskScheduler: scheduler,
      logger,
    });

    expect(scheduler.scheduleWorkflowTask).not.toHaveBeenCalled();
  });

  it('logs warning but does not throw when a trigger scheduling fails', async () => {
    const scheduler = makeMockScheduler();
    scheduler.scheduleWorkflowTask.mockRejectedValueOnce(new Error('task manager down'));

    await scheduleWorkflowTriggers({
      workflowId: 'wf-1',
      definition: baseDefinition,
      definitionHash: 'binding-of-the-definition',
      enabled: true,
      valid: true,
      spaceId: 'default',
      request: mockRequest,
      taskScheduler: scheduler,
      logger,
    });

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to schedule trigger for workflow wf-1')
    );
  });

  it('schedules multiple scheduled triggers in parallel', async () => {
    const scheduler = makeMockScheduler();
    const definition: WorkflowYaml = {
      ...baseDefinition,
      triggers: [
        { type: 'scheduled', with: { every: '5m' } },
        { type: 'scheduled', with: { every: '1h' } },
      ],
    };

    await scheduleWorkflowTriggers({
      workflowId: 'wf-1',
      definition,
      definitionHash: 'binding-of-the-definition',
      enabled: true,
      valid: true,
      spaceId: 'default',
      request: mockRequest,
      taskScheduler: scheduler,
      logger,
    });

    expect(scheduler.scheduleWorkflowTask).toHaveBeenCalledTimes(2);
  });

  it('continues scheduling remaining triggers when one fails', async () => {
    const scheduler = makeMockScheduler();
    scheduler.scheduleWorkflowTask
      .mockRejectedValueOnce(new Error('first failed'))
      .mockResolvedValueOnce('task-2');
    const definition: WorkflowYaml = {
      ...baseDefinition,
      triggers: [
        { type: 'scheduled', with: { every: '5m' } },
        { type: 'scheduled', with: { every: '1h' } },
      ],
    };

    await scheduleWorkflowTriggers({
      workflowId: 'wf-1',
      definition,
      definitionHash: 'binding-of-the-definition',
      enabled: true,
      valid: true,
      spaceId: 'default',
      request: mockRequest,
      taskScheduler: scheduler,
      logger,
    });

    expect(scheduler.scheduleWorkflowTask).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
