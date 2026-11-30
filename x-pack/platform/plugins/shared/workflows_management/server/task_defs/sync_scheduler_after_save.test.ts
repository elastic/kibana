/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { EsWorkflow } from '@kbn/workflows';

import { syncSchedulerAfterSave } from './sync_scheduler_after_save';
import type { WorkflowTaskScheduler } from '../tasks/workflow_task_scheduler';

const logger = loggerMock.create();

const mockTaskScheduler = {
  unscheduleWorkflowTasks: jest.fn().mockResolvedValue(undefined),
  updateWorkflowTasks: jest.fn().mockResolvedValue(undefined),
} as unknown as WorkflowTaskScheduler;

const baseWorkflow: EsWorkflow = {
  id: 'wf-1',
  scheduledRevision: 'saved-revision',
  name: 'Test',
  description: '',
  enabled: true,
  tags: [],
  yaml: 'name: Test',
  definition: {
    triggers: [{ type: 'scheduled', schedule: { interval: '5m' } }],
  } as any,
  createdBy: 'user1',
  lastUpdatedBy: 'user1',
  valid: true,
  deleted_at: null,
  createdAt: new Date('2024-01-01T00:00:00.000Z'),
  lastUpdatedAt: new Date('2024-01-01T00:00:00.000Z'),
};

const mockRequest = {} as any;

const makeGetWorkflow = (workflow: EsWorkflow | null) => jest.fn().mockResolvedValue(workflow);

describe('syncSchedulerAfterSave', () => {
  const shouldUpdate = jest.fn().mockResolvedValue(true);

  beforeEach(() => jest.clearAllMocks());

  it('re-reads the workflow from storage via getWorkflow', async () => {
    const getWorkflow = makeGetWorkflow(baseWorkflow);

    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      scheduledRevision: 'saved-revision',
      spaceId: 'default',
      request: mockRequest,
      getWorkflow,
      shouldUpdate,
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(getWorkflow).toHaveBeenCalledWith('wf-1', 'default');
  });

  it('logs a warning and returns when the workflow disappears after save', async () => {
    const getWorkflow = makeGetWorkflow(null);

    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      scheduledRevision: 'saved-revision',
      spaceId: 'default',
      request: mockRequest,
      getWorkflow,
      shouldUpdate,
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('not found after save'));
    expect(mockTaskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
  });

  it('leaves the scheduler alone when a later save supersedes this request', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      scheduledRevision: 'previous-revision',
      spaceId: 'default',
      request: mockRequest,
      getWorkflow: makeGetWorkflow(baseWorkflow),
      shouldUpdate,
      taskScheduler: mockTaskScheduler,
      logger,
    });
    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
    expect(mockTaskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
  });

  it('unschedules when workflow has no definition', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      scheduledRevision: 'saved-revision',
      spaceId: 'default',
      request: mockRequest,
      getWorkflow: makeGetWorkflow({ ...baseWorkflow, definition: undefined }),
      shouldUpdate,
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1', shouldUpdate);
    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
  });

  it('unschedules when workflow is invalid', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      scheduledRevision: 'saved-revision',
      spaceId: 'default',
      request: mockRequest,
      getWorkflow: makeGetWorkflow({ ...baseWorkflow, valid: false }),
      shouldUpdate,
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1', shouldUpdate);
  });

  it('unschedules when workflow is disabled', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      scheduledRevision: 'saved-revision',
      spaceId: 'default',
      request: mockRequest,
      getWorkflow: makeGetWorkflow({ ...baseWorkflow, enabled: false }),
      shouldUpdate,
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1', shouldUpdate);
  });

  it('unschedules when workflow has no scheduled triggers', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      scheduledRevision: 'saved-revision',
      spaceId: 'default',
      request: mockRequest,
      getWorkflow: makeGetWorkflow({
        ...baseWorkflow,
        definition: { triggers: [{ type: 'manual' }] } as any,
      }),
      shouldUpdate,
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1', shouldUpdate);
    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
  });

  it('updates tasks with the persisted workflow when schedulable', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      scheduledRevision: 'saved-revision',
      spaceId: 'default',
      request: mockRequest,
      getWorkflow: makeGetWorkflow(baseWorkflow),
      shouldUpdate,
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
    expect(mockTaskScheduler.updateWorkflowTasks).toHaveBeenCalledWith(
      baseWorkflow,
      'default',
      mockRequest,
      expect.any(Function)
    );
  });

  it('does not schedule an enabled global workflow with scheduled triggers', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      scheduledRevision: 'saved-revision',
      spaceId: '*',
      request: mockRequest,
      getWorkflow: makeGetWorkflow(baseWorkflow),
      shouldUpdate,
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
    expect(mockTaskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      'Skipping scheduled triggers for global workflow wf-1: scheduling global workflows is not supported yet (elastic/security-team#17380)'
    );
  });

  it('still unschedules a disabled global workflow', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      scheduledRevision: 'saved-revision',
      spaceId: '*',
      request: mockRequest,
      getWorkflow: makeGetWorkflow({ ...baseWorkflow, enabled: false }),
      shouldUpdate,
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1', shouldUpdate);
    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
  });
});
