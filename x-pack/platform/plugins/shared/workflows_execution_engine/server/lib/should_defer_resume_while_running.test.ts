/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { TaskStatus } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import {
  ORPHANED_RUNNING_CANCEL_GRACE_MS,
  shouldDeferResumeWhileRunning,
} from './should_defer_resume_while_running';

describe('shouldDeferResumeWhileRunning', () => {
  const nowMs = Date.parse('2026-12-16T08:00:00.000Z');
  const staleCancelledAt = new Date(nowMs - ORPHANED_RUNNING_CANCEL_GRACE_MS - 1000).toISOString();
  const recentCancelledAt = new Date(nowMs - 1000).toISOString();

  const createTaskManager = () => taskManagerMock.createStart();

  it('always defers when cancelRequested is not set without querying Task Manager', async () => {
    const taskManager = createTaskManager();

    const result = await shouldDeferResumeWhileRunning(
      {
        id: 'exec-1',
        workflowId: 'wf-1',
        triggeredBy: 'manual',
        cancelRequested: false,
      },
      taskManager,
      nowMs
    );

    expect(result).toBe(true);
    expect(taskManager.get).not.toHaveBeenCalled();
  });

  it('defers a cancelled execution while its workflow:run task still exists', async () => {
    const taskManager = createTaskManager();
    taskManager.get.mockResolvedValue({
      ...taskManagerMock.createTask(),
      id: 'workflow:exec-1:manual',
      status: TaskStatus.Running,
    });

    const result = await shouldDeferResumeWhileRunning(
      {
        id: 'exec-1',
        workflowId: 'wf-1',
        triggeredBy: 'manual',
        cancelRequested: true,
        cancelledAt: staleCancelledAt,
      },
      taskManager,
      nowMs
    );

    expect(result).toBe(true);
    expect(taskManager.get).toHaveBeenCalledWith('workflow:exec-1:manual');
  });

  it('defers a cancelled execution when workflow:run is missing but cancelledAt is within grace window', async () => {
    const taskManager = createTaskManager();
    taskManager.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());

    const result = await shouldDeferResumeWhileRunning(
      {
        id: 'exec-inline',
        workflowId: 'wf-1',
        triggeredBy: 'manual',
        cancelRequested: true,
        cancelledAt: recentCancelledAt,
      },
      taskManager,
      nowMs
    );

    expect(result).toBe(true);
  });

  it('does not defer an orphaned cancelled execution once workflow:run is missing and grace window elapsed', async () => {
    const taskManager = createTaskManager();
    taskManager.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());

    const result = await shouldDeferResumeWhileRunning(
      {
        id: 'exec-orphan',
        workflowId: 'wf-1',
        triggeredBy: 'manual',
        cancelRequested: true,
        cancelledAt: staleCancelledAt,
      },
      taskManager,
      nowMs
    );

    expect(result).toBe(false);
    expect(taskManager.get).toHaveBeenCalledWith('workflow:exec-orphan:manual');
  });

  it('defers a cancelled scheduled execution while workflow:scheduled is still running or claiming', async () => {
    const taskManager = createTaskManager();
    taskManager.get.mockResolvedValue({
      ...taskManagerMock.createTask(),
      id: 'workflow:wf-alertzero:scheduled',
      status: TaskStatus.Running,
    });

    const result = await shouldDeferResumeWhileRunning(
      {
        id: 'exec-sched-1',
        workflowId: 'wf-alertzero',
        triggeredBy: 'scheduled',
        cancelRequested: true,
        cancelledAt: staleCancelledAt,
      },
      taskManager,
      nowMs
    );

    expect(result).toBe(true);
    expect(taskManager.get).toHaveBeenCalledWith('workflow:wf-alertzero:scheduled');
  });

  it('does not defer an orphaned cancelled scheduled execution when workflow:scheduled is idle past grace window', async () => {
    const taskManager = createTaskManager();
    taskManager.get.mockResolvedValue({
      ...taskManagerMock.createTask(),
      id: 'workflow:wf-alertzero:scheduled',
      status: TaskStatus.Idle,
    });

    const result = await shouldDeferResumeWhileRunning(
      {
        id: 'exec-sched-orphan',
        workflowId: 'wf-alertzero',
        triggeredBy: 'scheduled',
        cancelRequested: true,
        cancelledAt: staleCancelledAt,
      },
      taskManager,
      nowMs
    );

    expect(result).toBe(false);
    expect(taskManager.get).toHaveBeenCalledWith('workflow:wf-alertzero:scheduled');
  });

  it('fails safe and defers when Task Manager get throws a non-404 error', async () => {
    const taskManager = createTaskManager();
    taskManager.get.mockRejectedValue(new Error('ES unavailable'));

    const result = await shouldDeferResumeWhileRunning(
      {
        id: 'exec-1',
        workflowId: 'wf-1',
        triggeredBy: 'manual',
        cancelRequested: true,
        cancelledAt: staleCancelledAt,
      },
      taskManager,
      nowMs
    );

    expect(result).toBe(true);
  });
});
