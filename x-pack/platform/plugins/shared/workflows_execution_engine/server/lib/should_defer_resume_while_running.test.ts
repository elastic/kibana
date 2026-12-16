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
  trackActiveInlineExecution,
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

  it('defers a cancelled execution while its workflow:run task is runnable', async () => {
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

  it.each([TaskStatus.Failed, TaskStatus.DeadLetter, TaskStatus.ShouldDelete])(
    'does not defer when the workflow:run task is retained in non-runnable status %s',
    async (status) => {
      const taskManager = createTaskManager();
      taskManager.get.mockResolvedValue({
        ...taskManagerMock.createTask(),
        id: 'workflow:exec-failed-task:manual',
        status,
      });

      const result = await shouldDeferResumeWhileRunning(
        {
          id: 'exec-failed-task',
          workflowId: 'wf-1',
          triggeredBy: 'manual',
          cancelRequested: true,
          cancelledAt: staleCancelledAt,
        },
        taskManager,
        nowMs
      );

      expect(result).toBe(false);
    }
  );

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

  it('defers while an inline execution is actively tracked in-process even past the grace window', async () => {
    const taskManager = createTaskManager();
    taskManager.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());

    const release = trackActiveInlineExecution('exec-inline-stalled');
    try {
      const whileActive = await shouldDeferResumeWhileRunning(
        {
          id: 'exec-inline-stalled',
          workflowId: 'wf-1',
          triggeredBy: 'manual',
          cancelRequested: true,
          cancelledAt: staleCancelledAt,
        },
        taskManager,
        nowMs
      );
      expect(whileActive).toBe(true);
      expect(taskManager.get).not.toHaveBeenCalled();
    } finally {
      release();
    }

    const afterRelease = await shouldDeferResumeWhileRunning(
      {
        id: 'exec-inline-stalled',
        workflowId: 'wf-1',
        triggeredBy: 'manual',
        cancelRequested: true,
        cancelledAt: staleCancelledAt,
      },
      taskManager,
      nowMs
    );
    expect(afterRelease).toBe(false);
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

  it('defers a promoted queued scheduled execution while its execution-scoped task is active even if recurring task is idle', async () => {
    const taskManager = createTaskManager();
    taskManager.get.mockImplementation(async (id) => {
      if (id === 'workflow:exec-promoted:scheduled') {
        return {
          ...taskManagerMock.createTask(),
          id,
          status: TaskStatus.Running,
        };
      }
      return {
        ...taskManagerMock.createTask(),
        id,
        status: TaskStatus.Idle,
      };
    });

    const result = await shouldDeferResumeWhileRunning(
      {
        id: 'exec-promoted',
        workflowId: 'wf-alertzero',
        triggeredBy: 'scheduled',
        cancelRequested: true,
        cancelledAt: staleCancelledAt,
        taskRunAt: '2026-12-16T07:00:00.000Z',
      },
      taskManager,
      nowMs
    );

    expect(result).toBe(true);
    expect(taskManager.get).toHaveBeenCalledWith('workflow:exec-promoted:scheduled');
  });

  it('defers a cancelled scheduled execution while workflow:scheduled is running the matching tick', async () => {
    const tickRunAt = new Date('2026-12-16T07:55:00.000Z');
    const taskManager = createTaskManager();
    taskManager.get.mockImplementation(async (id) => {
      if (id === 'workflow:wf-alertzero:scheduled') {
        return {
          ...taskManagerMock.createTask(),
          id,
          status: TaskStatus.Running,
          runAt: tickRunAt,
        };
      }
      throw SavedObjectsErrorHelpers.createGenericNotFoundError();
    });

    const result = await shouldDeferResumeWhileRunning(
      {
        id: 'exec-sched-1',
        workflowId: 'wf-alertzero',
        triggeredBy: 'scheduled',
        cancelRequested: true,
        cancelledAt: staleCancelledAt,
        taskRunAt: tickRunAt.toISOString(),
      },
      taskManager,
      nowMs
    );

    expect(result).toBe(true);
    expect(taskManager.get).toHaveBeenCalledWith('workflow:exec-sched-1:scheduled');
    expect(taskManager.get).toHaveBeenCalledWith('workflow:wf-alertzero:scheduled');
  });

  it('does not defer an older orphaned scheduled execution when workflow:scheduled is running a newer tick', async () => {
    const olderTick = '2026-12-16T07:00:00.000Z';
    const newerTick = new Date('2026-12-16T07:59:00.000Z');
    const taskManager = createTaskManager();
    taskManager.get.mockImplementation(async (id) => {
      if (id === 'workflow:wf-alertzero:scheduled') {
        return {
          ...taskManagerMock.createTask(),
          id,
          status: TaskStatus.Running,
          runAt: newerTick,
        };
      }
      throw SavedObjectsErrorHelpers.createGenericNotFoundError();
    });

    const result = await shouldDeferResumeWhileRunning(
      {
        id: 'exec-sched-old-orphan',
        workflowId: 'wf-alertzero',
        triggeredBy: 'scheduled',
        cancelRequested: true,
        cancelledAt: staleCancelledAt,
        taskRunAt: olderTick,
      },
      taskManager,
      nowMs
    );

    expect(result).toBe(false);
  });

  it('does not defer an orphaned cancelled scheduled execution when workflow:scheduled is idle past grace window', async () => {
    const taskManager = createTaskManager();
    taskManager.get.mockImplementation(async (id) => {
      if (id === 'workflow:wf-alertzero:scheduled') {
        return {
          ...taskManagerMock.createTask(),
          id,
          status: TaskStatus.Idle,
        };
      }
      throw SavedObjectsErrorHelpers.createGenericNotFoundError();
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
