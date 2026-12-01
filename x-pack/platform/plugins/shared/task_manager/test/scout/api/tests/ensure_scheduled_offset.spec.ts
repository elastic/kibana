/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidV4 } from 'uuid';
import type { ApiClientFixture, CookieHeader } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest } from '../fixtures';
import { COMMON_HEADERS, TEST_TASK_TYPE } from '../fixtures/constants';
import {
  EnsureScheduledOffsetMs,
  EnsureScheduledStartupGraceSecs,
} from '../../../../server/constants';

const STARTUP_GRACE_MS = EnsureScheduledStartupGraceSecs * 1000;

interface ScheduledTask {
  id: string;
  runAt: string;
  scheduledAt: string;
}

// Offsets are only applied during Kibana startup, which the test server may have finished just
// before these tests start, so they wait out the startup grace period first.
apiTest.describe(
  'Task Manager ensureScheduled runAt offset',
  { tag: ['@local-stateful-classic'] },
  () => {
    const taskIdsToCleanup: string[] = [];

    apiTest.beforeAll(async () => {
      apiTest.setTimeout(STARTUP_GRACE_MS + 60_000);
      await new Promise((resolve) => setTimeout(resolve, STARTUP_GRACE_MS + 1000));
    });

    apiTest.afterAll(async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      for (const taskId of taskIdsToCleanup) {
        await apiClient
          .delete(`internal/task_manager/tasks/${taskId}`, {
            headers: { ...COMMON_HEADERS, ...cookieHeader },
          })
          .catch(() => {});
      }
    });

    async function ensureScheduled(
      apiClient: ApiClientFixture,
      cookieHeader: CookieHeader,
      runAt?: string
    ): Promise<ScheduledTask> {
      const id = uuidV4();
      const response = await apiClient.post('internal/task_manager/schedule', {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        body: {
          task: {
            id,
            taskType: TEST_TASK_TYPE,
            params: {},
            state: {},
            // enabled: false so the task is never claimed, which would move its runAt
            enabled: false,
            ...(runAt ? { runAt } : {}),
          },
          ensureScheduled: true,
          skipRequestForScheduling: true,
        },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      taskIdsToCleanup.push(id);
      return response.body as ScheduledTask;
    }

    apiTest(
      'does not offset the runAt of tasks scheduled in a burst after startup',
      async ({ apiClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('admin');

        const tasks: ScheduledTask[] = [];
        for (let i = 0; i < 4; i++) {
          tasks.push(await ensureScheduled(apiClient, cookieHeader));
        }

        // Without an offset the store stamps runAt and scheduledAt at (nearly) the same moment.
        for (const { runAt, scheduledAt } of tasks) {
          const offsetMs = Math.abs(Date.parse(runAt) - Date.parse(scheduledAt));
          expect(offsetMs).toBeLessThan(EnsureScheduledOffsetMs);
        }
      }
    );

    apiTest('does not change an explicit runAt', async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      const explicitRunAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

      const task = await ensureScheduled(apiClient, cookieHeader, explicitRunAt);

      expect(task.runAt).toBe(explicitRunAt);
    });
  }
);
