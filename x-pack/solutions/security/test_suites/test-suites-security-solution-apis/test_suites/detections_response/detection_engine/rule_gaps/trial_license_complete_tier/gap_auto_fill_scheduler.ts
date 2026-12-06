/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from 'expect';
import type SuperTest from 'supertest';
import { ELASTIC_HTTP_VERSION_HEADER } from '@kbn/core-http-common';
import { SECURITY_SOLUTION_RULE_TYPE_IDS } from '@kbn/securitysolution-rules';
import { ROLES } from '@kbn/security-solution-plugin/common/test';
import {
  DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL,
  SERVER_APP_ID,
} from '@kbn/security-solution-plugin/common/constants';
import type { GapAutoFillScheduler } from '@kbn/security-solution-plugin/common/api/detection_engine/rule_gaps';
import type { FtrProviderContext } from '../../../../../ftr_provider_context';
import { createUserAndRole, deleteUserAndRole } from '../../../../../config/services/common';

const API_VERSION = '2023-10-31';
const EXPECTED_SCHEDULER_ID = 'security-solution-gap-auto-fill-scheduler-default';
const EXPECTED_RULE_TYPES = SECURITY_SOLUTION_RULE_TYPE_IDS.map((type) => ({
  type,
  consumer: SERVER_APP_ID,
}));

export default ({ getService }: FtrProviderContext) => {
  const supertest = getService('supertest');
  const detectionsApi = getService('detectionsApi');
  const es = getService('es');
  const retry = getService('retry');

  const getScheduler = (agent: SuperTest.Agent = supertest) =>
    agent
      .get(DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL)
      .set(ELASTIC_HTTP_VERSION_HEADER, API_VERSION);

  const upsertScheduler = (body: Record<string, unknown>, agent: SuperTest.Agent = supertest) =>
    agent
      .put(DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL)
      .set('kbn-xsrf', 'true')
      .set(ELASTIC_HTTP_VERSION_HEADER, API_VERSION)
      .send(body);

  const deleteScheduler = (agent: SuperTest.Agent = supertest) =>
    agent
      .delete(DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL)
      .set('kbn-xsrf', 'true')
      .set(ELASTIC_HTTP_VERSION_HEADER, API_VERSION);

  const getSchedulerTask = async () => {
    const result = await es.get<{ task: { runAt: string; scheduledAt: string; status: string } }>(
      { index: '.kibana_task_manager', id: `task:${EXPECTED_SCHEDULER_ID}` },
      { ignore: [404] }
    );
    return result.found ? result._source?.task : undefined;
  };

  describe('@ess @serverless gap auto fill scheduler', () => {
    beforeEach(async () => {
      await deleteScheduler().expect((res) => {
        if (res.status !== 200 && res.status !== 404) {
          throw new Error(`Unexpected cleanup status ${res.status}: ${JSON.stringify(res.body)}`);
        }
      });
    });

    after(async () => {
      await deleteScheduler();
    });

    it('returns 404 before the scheduler is created', async () => {
      const { body } = await getScheduler().expect(404);

      expect(body).toEqual({ message: 'Gap auto fill scheduler not found', status_code: 404 });
    });

    it('returns 404 when deleting a scheduler that does not exist', async () => {
      await deleteScheduler().expect(404);
    });

    it('creates the scheduler with Security defaults', async () => {
      const { body } = await upsertScheduler({ enabled: true }).expect(200);
      const scheduler = body as GapAutoFillScheduler;

      expect(scheduler).toEqual(
        expect.objectContaining({
          id: EXPECTED_SCHEDULER_ID,
          name: 'Security Solution Gap Auto Fill Scheduler',
          enabled: true,
          schedule: { interval: '2m' },
          gap_fill_range: 'now-90d',
          max_backfills: 100,
          num_retries: 3,
          scope: ['security_solution'],
          excluded_reasons: ['rule_disabled'],
        })
      );
      expect(scheduler.rule_types).toEqual(expect.arrayContaining(EXPECTED_RULE_TYPES));
      expect(scheduler.rule_types).toHaveLength(EXPECTED_RULE_TYPES.length);

      const { body: fetched } = await getScheduler().expect(200);
      expect(fetched).toEqual(scheduler);

      const task = await getSchedulerTask();
      expect(task).toBeDefined();
    });

    it('derives id and rule_types instead of taking them from the request', async () => {
      const { body } = await upsertScheduler({
        enabled: true,
        id: 'caller-provided-id',
        name: 'caller provided name',
        scope: ['caller-scope'],
        rule_types: [{ type: 'siem.queryRule', consumer: 'alerts' }],
      }).expect(200);
      const scheduler = body as GapAutoFillScheduler;

      expect(scheduler.id).toEqual(EXPECTED_SCHEDULER_ID);
      expect(scheduler.name).toEqual('Security Solution Gap Auto Fill Scheduler');
      expect(scheduler.scope).toEqual(['security_solution']);
      expect(scheduler.rule_types).toEqual(expect.arrayContaining(EXPECTED_RULE_TYPES));
      expect(scheduler.rule_types).toHaveLength(EXPECTED_RULE_TYPES.length);
    });

    it('applies caller-provided optional fields', async () => {
      const { body } = await upsertScheduler({
        enabled: true,
        schedule: { interval: '10m' },
        gap_fill_range: 'now-7d',
        max_backfills: 25,
        num_retries: 5,
        excluded_reasons: [],
      }).expect(200);

      expect(body).toEqual(
        expect.objectContaining({
          enabled: true,
          schedule: { interval: '10m' },
          gap_fill_range: 'now-7d',
          max_backfills: 25,
          num_retries: 5,
          excluded_reasons: [],
        })
      );
    });

    it('rejects an invalid body', async () => {
      await upsertScheduler({}).expect(400);
      await upsertScheduler({ enabled: true, max_backfills: 0 }).expect(400);
      await upsertScheduler({ enabled: true, excluded_reasons: ['unknown'] }).expect(400);
      await upsertScheduler({ enabled: true, schedule: { interval: 'm'.repeat(101) } }).expect(400);
    });

    it('rejects a schedule interval under one minute or an out-of-range gap fill range', async () => {
      const { body: interval } = await upsertScheduler({
        enabled: true,
        schedule: { interval: '30s' },
      }).expect(400);
      expect(interval.message).toEqual('schedule.interval must be at least 1 minute');

      const { body: range } = await upsertScheduler({
        enabled: true,
        gap_fill_range: 'now-91d',
      }).expect(400);
      expect(range.message).toEqual('gap_fill_range cannot look back more than 90 days');

      await upsertScheduler({ enabled: true, gap_fill_range: 'yesterday' }).expect(400);
      await getScheduler().expect(404);
    });

    it('keeps the task schedule when the state is unchanged', async () => {
      const { body: created } = await upsertScheduler({ enabled: true }).expect(200);

      // A new task is due immediately; wait for that first run to finish so task manager's own
      // rescheduling cannot change the timestamps between the two reads below.
      const taskBefore = await retry
        .waitForWithTimeout('first gap auto fill scheduler run to complete', 60_000, async () => {
          const task = await getSchedulerTask();
          return (
            task !== undefined &&
            task.status === 'idle' &&
            Date.parse(task.runAt) >= Date.parse(created.created_at) + 60_000
          );
        })
        .then(getSchedulerTask);
      expect(taskBefore).toBeDefined();

      const { body: repeated } = await upsertScheduler({ enabled: true }).expect(200);
      const taskAfter = await getSchedulerTask();

      // Alerting rewrites the scheduler (and refreshes the task's API key) but keeps the task
      expect({ ...repeated, updated_at: created.updated_at }).toEqual(created);
      expect(taskAfter?.scheduledAt).toEqual(taskBefore?.scheduledAt);
      expect(taskAfter?.runAt).toEqual(taskBefore?.runAt);
    });

    it('disables the scheduler with enabled=false and removes its task', async () => {
      await upsertScheduler({ enabled: true }).expect(200);
      expect(await getSchedulerTask()).toBeDefined();

      const { body } = await upsertScheduler({ enabled: false }).expect(200);

      expect(body.enabled).toBe(false);
      expect(body.id).toEqual(EXPECTED_SCHEDULER_ID);
      expect(await getSchedulerTask()).toBeUndefined();

      const { body: fetched } = await getScheduler().expect(200);
      expect(fetched.enabled).toBe(false);

      // Repeating the disable rewrites the scheduler (new updated_at) but changes nothing else
      const { body: repeated } = await upsertScheduler({ enabled: false }).expect(200);
      expect({ ...repeated, updated_at: body.updated_at }).toEqual(body);
      expect(await getSchedulerTask()).toBeUndefined();
    });

    it('re-enables a disabled scheduler', async () => {
      await upsertScheduler({ enabled: false }).expect(200);
      expect(await getSchedulerTask()).toBeUndefined();

      const { body } = await upsertScheduler({ enabled: true }).expect(200);

      expect(body.enabled).toBe(true);
      expect(await getSchedulerTask()).toBeDefined();
    });

    it('deletes the scheduler and its task', async () => {
      await upsertScheduler({ enabled: true }).expect(200);

      const { body } = await deleteScheduler().expect(200);

      expect(body.id).toEqual(EXPECTED_SCHEDULER_ID);
      await getScheduler().expect(404);
      expect(await getSchedulerTask()).toBeUndefined();
    });

    describe('@skipInServerless privileges', () => {
      const noSettingsRole = ROLES.rules_all_rules_management_settings_none;
      const readPlusSettingsRole = ROLES.rules_read_rules_management_settings_all;

      before(async () => {
        await createUserAndRole(getService, noSettingsRole);
        await createUserAndRole(getService, readPlusSettingsRole);
      });

      after(async () => {
        await deleteUserAndRole(getService, noSettingsRole);
        await deleteUserAndRole(getService, readPlusSettingsRole);
      });

      it('rejects PUT and DELETE without the rule management settings privilege', async () => {
        await upsertScheduler({ enabled: true }).expect(200);
        const restrictedApi = detectionsApi.withUser({ username: noSettingsRole });

        const { body: putBody } = await restrictedApi
          .upsertGapAutoFillScheduler({ body: { enabled: false } })
          .expect(403);
        expect(putBody.message).toContain('rules-management-settings-privilege');

        await restrictedApi.deleteGapAutoFillScheduler().expect(403);

        // Rules "all" still allows reading the scheduler
        const { body } = await restrictedApi.getGapAutoFillScheduler().expect(200);
        expect(body.enabled).toBe(true);
      });

      it('allows GET, PUT and DELETE with rules read plus the rule management settings privilege', async () => {
        const settingsApi = detectionsApi.withUser({ username: readPlusSettingsRole });

        const { body: created } = await settingsApi
          .upsertGapAutoFillScheduler({ body: { enabled: true } })
          .expect(200);
        expect(created.id).toEqual(EXPECTED_SCHEDULER_ID);

        await settingsApi.getGapAutoFillScheduler().expect(200);
        await settingsApi.deleteGapAutoFillScheduler().expect(200);
      });
    });
  });
};
