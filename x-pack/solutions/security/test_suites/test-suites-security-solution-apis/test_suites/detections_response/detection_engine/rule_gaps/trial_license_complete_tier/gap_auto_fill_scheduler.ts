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
const INTERNAL_SCHEDULER_URL = '/internal/alerting/rules/gaps/auto_fill_scheduler';
const schedulerIdFor = (spaceId: string) => `security-solution-gap-auto-fill-scheduler-${spaceId}`;
const inSpace = (spaceId: string, path: string) => `/s/${spaceId}${path}`;
const EXPECTED_RULE_TYPES = SECURITY_SOLUTION_RULE_TYPE_IDS.map((type) => ({
  type,
  consumer: SERVER_APP_ID,
}));

export default ({ getService }: FtrProviderContext) => {
  const supertest = getService('supertest');
  const detectionsApi = getService('detectionsApi');
  const es = getService('es');
  const retry = getService('retry');
  const spaces = getService('spaces');

  const getScheduler = (
    agent: SuperTest.Agent = supertest,
    path: string = DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL
  ) => agent.get(path).set(ELASTIC_HTTP_VERSION_HEADER, API_VERSION);

  const upsertScheduler = (
    body: Record<string, unknown>,
    agent: SuperTest.Agent = supertest,
    path: string = DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL
  ) =>
    agent
      .put(path)
      .set('kbn-xsrf', 'true')
      .set(ELASTIC_HTTP_VERSION_HEADER, API_VERSION)
      .send(body);

  const patchScheduler = (
    body: Record<string, unknown>,
    agent: SuperTest.Agent = supertest,
    path: string = DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL
  ) =>
    agent
      .patch(path)
      .set('kbn-xsrf', 'true')
      .set(ELASTIC_HTTP_VERSION_HEADER, API_VERSION)
      .send(body);

  const deleteScheduler = (
    agent: SuperTest.Agent = supertest,
    path: string = DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL
  ) => agent.delete(path).set('kbn-xsrf', 'true').set(ELASTIC_HTTP_VERSION_HEADER, API_VERSION);

  const getSchedulerTaskById = async (schedulerId: string) => {
    const result = await es.get<{
      task: { runAt: string; scheduledAt: string; status: string; schedule?: { interval: string } };
    }>({ index: '.kibana_task_manager', id: `task:${schedulerId}` }, { ignore: [404] });
    return result.found ? result._source?.task : undefined;
  };
  const getSchedulerTask = () => getSchedulerTaskById(EXPECTED_SCHEDULER_ID);

  const customSettings = {
    schedule: { interval: '10m' },
    gap_fill_range: 'now-7d',
    excluded_reasons: [],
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

    it('derives id and rule_types and rejects them in the request', async () => {
      const { body: error } = await upsertScheduler({
        enabled: true,
        id: 'caller-provided-id',
        name: 'caller provided name',
        scope: ['caller-scope'],
        rule_types: [{ type: 'siem.queryRule', consumer: 'alerts' }],
      }).expect(400);
      expect(error.message).toContain('Unrecognized keys');
      await getScheduler().expect(404);

      const { body } = await upsertScheduler({ enabled: true }).expect(200);
      const scheduler = body as GapAutoFillScheduler;

      expect(scheduler.id).toEqual(EXPECTED_SCHEDULER_ID);
      expect(scheduler.name).toEqual('Security Solution Gap Auto Fill Scheduler');
      expect(scheduler.scope).toEqual(['security_solution']);
      expect(scheduler.rule_types).toEqual(expect.arrayContaining(EXPECTED_RULE_TYPES));
      expect(scheduler.rule_types).toHaveLength(EXPECTED_RULE_TYPES.length);
    });

    it('applies caller-provided optional fields', async () => {
      const { body } = await upsertScheduler({ enabled: true, ...customSettings }).expect(200);

      expect(body).toEqual(expect.objectContaining({ enabled: true, ...customSettings }));
    });

    it('rejects unknown properties on both verbs, so a misspelled key cannot reset the real field', async () => {
      await upsertScheduler({ enabled: true, ...customSettings }).expect(200);

      const { body: putError } = await upsertScheduler({
        enabled: true,
        gapFillRange: 'now-7d',
      }).expect(400);
      expect(putError.message).toContain('gapFillRange');

      // The backfill limits are managed by the Security Solution and are not part of the API
      const { body: limitsError } = await upsertScheduler({
        enabled: true,
        max_backfills: 1,
        num_retries: 10,
      }).expect(400);
      expect(limitsError.message).toContain('max_backfills');

      const { body: patchError } = await patchScheduler({
        enabled: true,
        gapFillRange: 'now-7d',
      }).expect(400);
      expect(patchError.message).toContain('gapFillRange');

      // Nothing was reset by the rejected requests
      const { body: fetched } = await getScheduler().expect(200);
      expect(fetched).toEqual(expect.objectContaining({ enabled: true, ...customSettings }));
    });

    it('rejects an empty schedule object on both verbs, so it cannot silently reset the interval', async () => {
      await upsertScheduler({ enabled: true, ...customSettings }).expect(200);

      const { body: putError } = await upsertScheduler({ enabled: true, schedule: {} }).expect(400);
      expect(putError.message).toContain('schedule.interval');

      const { body: patchError } = await patchScheduler({ schedule: {} }).expect(400);
      expect(patchError.message).toContain('schedule.interval');

      const { body: fetched } = await getScheduler().expect(200);
      expect(fetched).toEqual(expect.objectContaining({ enabled: true, ...customSettings }));
    });

    it('PUT replaces a customized scheduler, resetting every omitted setting to its default', async () => {
      await upsertScheduler({ enabled: true, ...customSettings }).expect(200);

      const { body } = await upsertScheduler({ enabled: false }).expect(200);

      expect(body).toEqual(
        expect.objectContaining({
          enabled: false,
          schedule: { interval: '2m' },
          gap_fill_range: 'now-90d',
          max_backfills: 100,
          num_retries: 3,
          excluded_reasons: ['rule_disabled'],
        })
      );
      expect(await getSchedulerTask()).toBeUndefined();
      const { body: fetched } = await getScheduler().expect(200);
      expect(fetched).toEqual(body);
    });

    it('PATCH disables a customized scheduler with only `enabled` and keeps every other setting', async () => {
      await upsertScheduler({ enabled: true, ...customSettings }).expect(200);

      const { body } = await patchScheduler({ enabled: false }).expect(200);

      expect(body).toEqual(expect.objectContaining({ enabled: false, ...customSettings }));
      expect(await getSchedulerTask()).toBeUndefined();
      const { body: fetched } = await getScheduler().expect(200);
      expect(fetched).toEqual(expect.objectContaining({ enabled: false, ...customSettings }));
    });

    it('PATCH changes only the setting the request sets and leaves the scheduler enabled', async () => {
      await upsertScheduler({ enabled: true, ...customSettings }).expect(200);

      const { body } = await patchScheduler({ schedule: { interval: '30m' } }).expect(200);

      expect(body).toEqual(
        expect.objectContaining({ ...customSettings, enabled: true, schedule: { interval: '30m' } })
      );
      const task = await getSchedulerTask();
      expect(task?.schedule?.interval).toEqual('30m');
    });

    it('PATCH returns 404 and creates nothing when the space has no scheduler', async () => {
      const { body } = await patchScheduler({ enabled: true }).expect(404);

      expect(body).toEqual({ message: 'Gap auto fill scheduler not found', status_code: 404 });
      await getScheduler().expect(404);
      expect(await getSchedulerTask()).toBeUndefined();
    });

    it('PATCH rejects a body that sets nothing, so an accidental no-op does not rewrite the scheduler', async () => {
      const { body: created } = await upsertScheduler({ enabled: true }).expect(200);

      const { body: error } = await patchScheduler({}).expect(400);
      expect(error.message).toEqual('The request body must set at least one parameter');
      const { body: fetched } = await getScheduler().expect(200);
      expect(fetched.updated_at).toEqual(created.updated_at);
    });

    it('PATCH validates the values it sets and re-validates the stored ones on re-enable', async () => {
      await upsertScheduler({ enabled: true, ...customSettings }).expect(200);

      const { body: interval } = await patchScheduler({ schedule: { interval: '30s' } }).expect(
        400
      );
      expect(interval.message).toEqual('schedule.interval must be at least 1 minute');
      const { body: range } = await patchScheduler({ gap_fill_range: 'now' }).expect(400);
      expect(range.message).toEqual('gap_fill_range must be in the past');
      await patchScheduler({ excluded_reasons: ['unknown'] }).expect(400);

      const { body: fetched } = await getScheduler().expect(200);
      expect(fetched).toEqual(expect.objectContaining({ enabled: true, ...customSettings }));
    });

    // Writes are serialized within one Kibana process. MKI load-balances requests across
    // several, where a write overtaken by another node correctly returns 409
    describe('@skipInServerlessMKI concurrent writes on one Kibana node', () => {
      it('applies concurrent writes one after another: every response reflects its own write and the task matches the stored state', async () => {
        // Writes to a space's scheduler are serialized within a Kibana node, so on the single
        // node of this suite every request succeeds in turn and none is overtaken. The 409 for a
        // write overtaken from another node cannot be produced here and is covered by the route
        // unit tests. The interleaving is still timing dependent, so drive it several rounds.
        await upsertScheduler({ enabled: false }).expect(200);

        for (let round = 0; round < 5; round++) {
          const sent = [
            { enabled: true, schedule: { interval: '1m' } },
            { enabled: false },
            { enabled: true, schedule: { interval: '3m' } },
            { enabled: false },
          ];
          // PUT and PATCH share the write path, so mix both verbs
          const responses = await Promise.all(
            sent.map((body, index) =>
              index % 2 === 0 ? upsertScheduler(body) : patchScheduler(body)
            )
          );

          responses.forEach((response, index) => {
            expect(response.status).toEqual(200);
            expect(response.body.enabled).toEqual(sent[index].enabled);
          });

          // The last write to be applied is the stored state, and the task agrees with it: no
          // task for a disabled scheduler, and the task of an enabled one on the stored interval
          const { body: fetched } = await getScheduler().expect(200);
          const lastApplied = responses.reduce((latest, response) =>
            response.body.updated_at > latest.body.updated_at ? response : latest
          );
          expect(fetched.enabled).toEqual(lastApplied.body.enabled);
          expect(fetched.schedule).toEqual(lastApplied.body.schedule);
          const task = await getSchedulerTask();
          if (fetched.enabled) {
            expect(task?.schedule?.interval).toEqual(fetched.schedule.interval);
          } else {
            expect(task).toBeUndefined();
          }
        }
      });
    });

    it('returns 409 with recovery guidance when a scheduler created through the internal API covers Security rule types', async () => {
      // Serverless restricts internal APIs to requests that declare an internal origin
      const { body: internalScheduler } = await supertest
        .post(INTERNAL_SCHEDULER_URL)
        .set('kbn-xsrf', 'true')
        .set('x-elastic-internal-origin', 'Kibana')
        .send({
          name: 'internal scheduler',
          enabled: false,
          schedule: { interval: '5m' },
          gap_fill_range: 'now-1d',
          max_backfills: 10,
          num_retries: 1,
          scope: ['security_solution'],
          rule_types: [{ type: 'siem.queryRule', consumer: SERVER_APP_ID }],
        })
        .expect(200);

      try {
        await getScheduler().expect(404);

        for (const body of [{ enabled: false }, { enabled: true }]) {
          const { body: conflict } = await upsertScheduler(body).expect(409);
          expect(conflict.message).toContain('cannot be managed here');
          expect(conflict.message).toContain('internal alerting gap auto fill scheduler API');
        }
        await getScheduler().expect(404);
      } finally {
        await supertest
          .delete(`${INTERNAL_SCHEDULER_URL}/${internalScheduler.id}`)
          .set('kbn-xsrf', 'true')
          .set('x-elastic-internal-origin', 'Kibana')
          .expect(204);
      }

      // Once that scheduler is gone the Security scheduler can be created
      await upsertScheduler({ enabled: false }).expect(200);
    });

    it('rejects an invalid body', async () => {
      await upsertScheduler({}).expect(400);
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
      const { body: zeroLookback } = await upsertScheduler({
        enabled: true,
        gap_fill_range: 'now',
      }).expect(400);
      expect(zeroLookback.message).toEqual('gap_fill_range must be in the past');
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

    describe('spaces', () => {
      const spaceA = 'gap-auto-fill-space-a';
      const spaceB = 'gap-auto-fill-space-b';

      before(async () => {
        for (const spaceId of [spaceA, spaceB]) {
          await spaces.delete(spaceId);
          await spaces.create({ id: spaceId, name: spaceId });
        }
      });

      after(async () => {
        for (const spaceId of [spaceA, spaceB]) {
          await deleteScheduler(
            supertest,
            inSpace(spaceId, DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL)
          );
          await spaces.delete(spaceId);
        }
      });

      it('manages the scheduler of a non-default space under a space-derived id', async () => {
        const url = inSpace(spaceA, DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL);

        const { body } = await upsertScheduler({ enabled: true }, supertest, url).expect(200);

        expect(body.id).toEqual(schedulerIdFor(spaceA));
        expect(await getSchedulerTaskById(schedulerIdFor(spaceA))).toBeDefined();
        const { body: fetched } = await getScheduler(supertest, url).expect(200);
        expect(fetched.id).toEqual(schedulerIdFor(spaceA));
        // The default space is untouched
        await getScheduler().expect(404);

        const { body: deleted } = await deleteScheduler(supertest, url).expect(200);
        expect(deleted.id).toEqual(schedulerIdFor(spaceA));
        await getScheduler(supertest, url).expect(404);
        expect(await getSchedulerTaskById(schedulerIdFor(spaceA))).toBeUndefined();
      });

      it('keeps the schedulers of two spaces independent', async () => {
        const urlA = inSpace(spaceA, DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL);
        const urlB = inSpace(spaceB, DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL);

        await upsertScheduler(
          { enabled: true, schedule: { interval: '10m' } },
          supertest,
          urlA
        ).expect(200);
        await upsertScheduler(
          { enabled: true, schedule: { interval: '5m' } },
          supertest,
          urlB
        ).expect(200);

        // Disabling A through PATCH leaves B running and keeps A's interval
        await patchScheduler({ enabled: false }, supertest, urlA).expect(200);
        expect(await getSchedulerTaskById(schedulerIdFor(spaceA))).toBeUndefined();
        expect(await getSchedulerTaskById(schedulerIdFor(spaceB))).toBeDefined();
        const { body: schedulerB } = await getScheduler(supertest, urlB).expect(200);
        expect(schedulerB).toEqual(
          expect.objectContaining({ enabled: true, schedule: { interval: '5m' } })
        );

        // Deleting B leaves A with its own settings
        await deleteScheduler(supertest, urlB).expect(200);
        await getScheduler(supertest, urlB).expect(404);
        const { body: schedulerA } = await getScheduler(supertest, urlA).expect(200);
        expect(schedulerA).toEqual(
          expect.objectContaining({ enabled: false, schedule: { interval: '10m' } })
        );
      });
    });

    describe('@skipInServerless privileges', () => {
      const noSettingsRole = ROLES.rules_all_rules_management_settings_none;
      const readPlusSettingsRole = ROLES.rules_read_rules_management_settings_all;
      const noRulesReadRole = ROLES.exceptions_all_no_rules_read;

      before(async () => {
        await createUserAndRole(getService, noSettingsRole);
        await createUserAndRole(getService, readPlusSettingsRole);
        await createUserAndRole(getService, noRulesReadRole);
      });

      after(async () => {
        await deleteUserAndRole(getService, noSettingsRole);
        await deleteUserAndRole(getService, readPlusSettingsRole);
        await deleteUserAndRole(getService, noRulesReadRole);
      });

      it('rejects GET, PUT, PATCH and DELETE for a user without rules read', async () => {
        await upsertScheduler({ enabled: true }).expect(200);
        const noRulesApi = detectionsApi.withUser({ username: noRulesReadRole });

        await noRulesApi.getGapAutoFillScheduler().expect(403);
        await noRulesApi.upsertGapAutoFillScheduler({ body: { enabled: false } }).expect(403);
        await noRulesApi.patchGapAutoFillScheduler({ body: { enabled: false } }).expect(403);
        await noRulesApi.deleteGapAutoFillScheduler().expect(403);

        // Nothing changed
        const { body } = await getScheduler().expect(200);
        expect(body.enabled).toBe(true);
      });

      it('rejects PUT, PATCH and DELETE without the rule management settings privilege', async () => {
        await upsertScheduler({ enabled: true }).expect(200);
        const restrictedApi = detectionsApi.withUser({ username: noSettingsRole });

        const { body: putBody } = await restrictedApi
          .upsertGapAutoFillScheduler({ body: { enabled: false } })
          .expect(403);
        expect(putBody.message).toContain('rules-management-settings-privilege');
        const { body: patchBody } = await restrictedApi
          .patchGapAutoFillScheduler({ body: { enabled: false } })
          .expect(403);
        expect(patchBody.message).toContain('rules-management-settings-privilege');

        await restrictedApi.deleteGapAutoFillScheduler().expect(403);

        // Rules "all" still allows reading the scheduler
        const { body } = await restrictedApi.getGapAutoFillScheduler().expect(200);
        expect(body.enabled).toBe(true);
      });

      it('allows GET, PUT, PATCH and DELETE with rules read plus the rule management settings privilege', async () => {
        const settingsApi = detectionsApi.withUser({ username: readPlusSettingsRole });

        const { body: created } = await settingsApi
          .upsertGapAutoFillScheduler({ body: { enabled: true } })
          .expect(200);
        expect(created.id).toEqual(EXPECTED_SCHEDULER_ID);

        await settingsApi.getGapAutoFillScheduler().expect(200);
        await settingsApi.patchGapAutoFillScheduler({ body: { enabled: false } }).expect(200);
        await settingsApi.deleteGapAutoFillScheduler().expect(200);
      });
    });
  });
};
