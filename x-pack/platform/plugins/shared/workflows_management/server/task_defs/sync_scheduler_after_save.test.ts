/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { EsWorkflow } from '@kbn/workflows';

import { syncSchedulerAfterSave } from './sync_scheduler_after_save';
import { ConcurrentScheduleUpdateError } from '../tasks/concurrent_schedule_update_error';
import type { WorkflowTaskScheduler } from '../tasks/workflow_task_scheduler';

const logger = loggerMock.create();

const mockTaskScheduler = {
  unscheduleWorkflowTasks: jest.fn().mockResolvedValue(undefined),
  updateWorkflowTasks: jest.fn().mockResolvedValue(undefined),
} as unknown as WorkflowTaskScheduler;

const baseWorkflow: EsWorkflow = {
  id: 'wf-1',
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
  beforeEach(() => jest.clearAllMocks());

  it('re-reads the workflow from storage via getWorkflow', async () => {
    const getWorkflow = makeGetWorkflow(baseWorkflow);

    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow,
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(getWorkflow).toHaveBeenCalledWith('wf-1', 'default');
  });

  it('logs a warning and returns when the workflow disappears after save', async () => {
    const getWorkflow = makeGetWorkflow(null);

    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow,
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('not found after save'));
    expect(mockTaskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
  });

  it('leaves the scheduler to a newer save when the stored yaml is no longer the saved one', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: 'name: Older save',
      request: mockRequest,
      getWorkflow: makeGetWorkflow(baseWorkflow),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
  });

  it('schedules the stored workflow when it still has the saved yaml', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow: makeGetWorkflow(baseWorkflow),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.updateWorkflowTasks).toHaveBeenCalledWith(
      baseWorkflow,
      'default',
      mockRequest
    );
  });

  describe('when another save created the task first', () => {
    const conflict = () => new ConcurrentScheduleUpdateError('wf-1');

    it('replaces the task again when this save is still the latest', async () => {
      (mockTaskScheduler.updateWorkflowTasks as jest.Mock).mockRejectedValueOnce(conflict());
      const getWorkflow = makeGetWorkflow(baseWorkflow);

      await syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: baseWorkflow.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: mockTaskScheduler,
        logger,
      });

      expect(getWorkflow).toHaveBeenCalledTimes(2);
      expect(mockTaskScheduler.updateWorkflowTasks).toHaveBeenCalledTimes(2);
    });

    it('leaves the schedule to the newer save when the stored yaml has changed', async () => {
      (mockTaskScheduler.updateWorkflowTasks as jest.Mock).mockRejectedValueOnce(conflict());
      const getWorkflow = jest
        .fn()
        .mockResolvedValueOnce(baseWorkflow)
        .mockResolvedValueOnce({ ...baseWorkflow, yaml: 'name: Newer save' });

      await syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: baseWorkflow.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: mockTaskScheduler,
        logger,
      });

      expect(mockTaskScheduler.updateWorkflowTasks).toHaveBeenCalledTimes(1);
    });

    it('does not recreate the task if a concurrent save disabled the same YAML', async () => {
      (mockTaskScheduler.updateWorkflowTasks as jest.Mock).mockRejectedValueOnce(conflict());
      const getWorkflow = jest
        .fn()
        .mockResolvedValueOnce(baseWorkflow)
        .mockResolvedValueOnce({ ...baseWorkflow, enabled: false });
      await syncSchedulerAfterSave({
        workflowId: 'wf-1',
        spaceId: 'default',
        savedYaml: baseWorkflow.yaml,
        request: mockRequest,
        getWorkflow,
        taskScheduler: mockTaskScheduler,
        logger,
      });
      expect(mockTaskScheduler.updateWorkflowTasks).toHaveBeenCalledTimes(1);
    });

    it('tries again only once', async () => {
      (mockTaskScheduler.updateWorkflowTasks as jest.Mock)
        .mockRejectedValueOnce(conflict())
        .mockRejectedValueOnce(conflict());

      await expect(
        syncSchedulerAfterSave({
          workflowId: 'wf-1',
          spaceId: 'default',
          savedYaml: baseWorkflow.yaml,
          request: mockRequest,
          getWorkflow: makeGetWorkflow(baseWorkflow),
          taskScheduler: mockTaskScheduler,
          logger,
        })
      ).rejects.toBeInstanceOf(ConcurrentScheduleUpdateError);
      expect(mockTaskScheduler.updateWorkflowTasks).toHaveBeenCalledTimes(2);
    });

    it('reports any other error without trying again', async () => {
      (mockTaskScheduler.updateWorkflowTasks as jest.Mock).mockRejectedValueOnce(
        new Error('task manager down')
      );

      await expect(
        syncSchedulerAfterSave({
          workflowId: 'wf-1',
          spaceId: 'default',
          savedYaml: baseWorkflow.yaml,
          request: mockRequest,
          getWorkflow: makeGetWorkflow(baseWorkflow),
          taskScheduler: mockTaskScheduler,
          logger,
        })
      ).rejects.toThrow('task manager down');
      expect(mockTaskScheduler.updateWorkflowTasks).toHaveBeenCalledTimes(1);
    });
  });

  it('unschedules when workflow has no definition', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow: makeGetWorkflow({ ...baseWorkflow, definition: undefined }),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1');
    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
  });

  it('unschedules when workflow is invalid', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow: makeGetWorkflow({ ...baseWorkflow, valid: false }),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1');
  });

  it('unschedules when workflow is disabled', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow: makeGetWorkflow({ ...baseWorkflow, enabled: false }),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1');
  });

  it('unschedules when workflow has no scheduled triggers', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow: makeGetWorkflow({
        ...baseWorkflow,
        definition: { triggers: [{ type: 'manual' }] } as any,
      }),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1');
    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
  });

  it('updates tasks with the persisted workflow when schedulable', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: 'default',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow: makeGetWorkflow(baseWorkflow),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
    expect(mockTaskScheduler.updateWorkflowTasks).toHaveBeenCalledWith(
      baseWorkflow,
      'default',
      mockRequest
    );
  });

  it('does not schedule an enabled global workflow with scheduled triggers', async () => {
    await syncSchedulerAfterSave({
      workflowId: 'wf-1',
      spaceId: '*',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow: makeGetWorkflow(baseWorkflow),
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
      spaceId: '*',
      savedYaml: baseWorkflow.yaml,
      request: mockRequest,
      getWorkflow: makeGetWorkflow({ ...baseWorkflow, enabled: false }),
      taskScheduler: mockTaskScheduler,
      logger,
    });

    expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('wf-1');
    expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
  });
});
