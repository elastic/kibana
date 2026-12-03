/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import moment from 'moment';
import { INTERNAL_ALERTING_GAPS_AUTO_FILL_SCHEDULER_API_PATH } from '@kbn/alerting-plugin/common';
import {
  UserAtSpaceScenarios,
  ManageRuleSettingsOnlyUserAtSpace1,
  AllWithoutManageRuleSettingsUserAtSpace1,
  SuperuserAtSpace1,
  Space1,
} from '../../../../scenarios';
import type { FtrProviderContext } from '../../../../../common/ftr_provider_context';
import type { TaskManagerDoc } from '../../../../../common/lib';
import { getUrlPrefix, ObjectRemover, getTestRuleData } from '../../../../../common/lib';
import { getFindGaps } from '../../../../rule_gaps_utils';

export default function updateGapAutoFillSchedulerTests({ getService }: FtrProviderContext) {
  const supertest = getService('supertest');
  const es = getService('es');
  const getSchedulerTaskSpaceId = async (id: string) => {
    const doc = await es.get<TaskManagerDoc>({ id: `task:${id}`, index: '.kibana_task_manager' });
    return JSON.parse(doc._source!.task.params).spaceId;
  };
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const logger = getService('log');
  const retry = getService('retry');
  const findGaps = getFindGaps({ supertest, logger });

  describe('gap auto fill scheduler - update', () => {
    const objectRemover = new ObjectRemover(supertest);
    const gapStart = moment().subtract(30, 'days').startOf('day').toISOString();
    const gapEnd = moment().subtract(1, 'day').startOf('day').toISOString();

    function getRule(overwrites: Record<string, unknown> = {}) {
      return getTestRuleData({
        rule_type_id: 'test.patternFiringAutoRecoverFalse',
        params: {
          pattern: {
            instance: [true, false, true],
          },
        },
        schedule: { interval: '6h' },
        ...overwrites,
      });
    }

    const ScenariosToTest = [...UserAtSpaceScenarios, ManageRuleSettingsOnlyUserAtSpace1];

    for (const scenario of ScenariosToTest) {
      const { user, space } = scenario;
      describe(scenario.id, () => {
        const apiOptions = {
          spaceId: space.id,
          username: user.username,
          password: user.password,
        };

        afterEach(async () => {
          await objectRemover.removeAll();
          await supertest
            .post(`${getUrlPrefix(apiOptions.spaceId)}/_test/gap_auto_fill_scheduler/_delete_all`)
            .set('kbn-xsrf', 'foo')
            .send({});
        });

        it('updates scheduler attributes when authorized', async () => {
          const url = `${getUrlPrefix(
            apiOptions.spaceId
          )}/internal/alerting/rules/gaps/auto_fill_scheduler`;

          const schedulerBody = {
            name: `update-scheduler-${Date.now()}`,
            schedule: { interval: '1m' },
            gap_fill_range: 'now-90d',
            max_backfills: 100,
            num_retries: 1,
            scope: ['test-scope'],
            rule_types: [{ type: 'test.patternFiringAutoRecoverFalse', consumer: 'alertsFixture' }],
          };

          // Create as superuser so the update authorization check runs against a real scheduler
          const createResp = await supertest.post(url).set('kbn-xsrf', 'foo').send(schedulerBody);
          expect(createResp.statusCode).to.eql(200);
          const schedulerId = createResp.body.id ?? createResp.body?.body?.id;
          expect(typeof schedulerId).to.be('string');

          const updateResp = await supertestWithoutAuth
            .put(`${url}/${schedulerId}`)
            .set('kbn-xsrf', 'foo')
            .auth(apiOptions.username, apiOptions.password)
            .send({
              name: `${schedulerBody.name}-updated`,
              enabled: true,
              schedule: { interval: '5m' },
              gap_fill_range: 'now-45d',
              max_backfills: 250,
              num_retries: 3,
              scope: ['test-scope'],
              rule_types: schedulerBody.rule_types,
            });

          switch (scenario.id) {
            case 'no_kibana_privileges at space1':
            case 'space_1_all at space2':
            case 'global_read at space1':
              expect(updateResp.statusCode).to.eql(403);
              break;

            case 'superuser at space1':
            case 'space_1_all at space1':
            case 'space_1_all_alerts_none_actions at space1':
            case 'space_1_all_with_restricted_fixture at space1':
            case 'manage_rule_settings_only at space1':
              expect(updateResp.statusCode).to.eql(200);
              expect(updateResp.body.name ?? updateResp.body?.body?.name).to.eql(
                `${schedulerBody.name}-updated`
              );
              break;

            default:
              throw new Error(`Scenario untested: ${JSON.stringify(scenario)}`);
          }
        });
      });
    }

    // Backfill removal on disable does not vary by role, so it runs once.
    describe(`${SuperuserAtSpace1.id} (runs once)`, () => {
      const { user, space } = SuperuserAtSpace1;
      const apiOptions = {
        spaceId: space.id,
        username: user.username,
        password: user.password,
      };

      afterEach(async () => {
        await objectRemover.removeAll();
        await supertest
          .post(`${getUrlPrefix(apiOptions.spaceId)}/_test/gap_auto_fill_scheduler/_delete_all`)
          .set('kbn-xsrf', 'foo')
          .send({});
      });

      it('disables scheduler and removes system backfills synchronously', async () => {
        // Create a rule
        const ruleResp = await supertest
          .post(`${getUrlPrefix(apiOptions.spaceId)}/api/alerting/rule`)
          .set('kbn-xsrf', 'foo')
          .send(getRule())
          .expect(200);
        const ruleId = ruleResp.body.id;
        objectRemover.add(apiOptions.spaceId, ruleId, 'rule', 'alerting');

        // Report a gap
        await supertest
          .post(`${getUrlPrefix(apiOptions.spaceId)}/_test/report_gap`)
          .set('kbn-xsrf', 'foo')
          .send({
            ruleId,
            start: gapStart,
            end: gapEnd,
            spaceId: apiOptions.spaceId,
          })
          .expect(200);

        // Create the scheduler
        const schedulerBody = {
          name: `disable-update-${Date.now()}`,
          schedule: { interval: '1m' },
          gap_fill_range: 'now-60d',
          max_backfills: 1000,
          num_retries: 1,
          scope: ['test-scope'],
          rule_types: [{ type: 'test.patternFiringAutoRecoverFalse', consumer: 'alertsFixture' }],
        };

        const createResp = await supertestWithoutAuth
          .post(
            `${getUrlPrefix(apiOptions.spaceId)}/internal/alerting/rules/gaps/auto_fill_scheduler`
          )
          .set('kbn-xsrf', 'foo')
          .auth(apiOptions.username, apiOptions.password)
          .send(schedulerBody)
          .expect(200);

        const schedulerId = createResp.body.id ?? createResp.body?.body?.id;
        expect(typeof schedulerId).to.be('string');

        // Wait for a system backfill to appear
        let capturedBackfillIds: string[] = [];
        await retry.try(async () => {
          const resp = await supertestWithoutAuth
            .post(`${getUrlPrefix(apiOptions.spaceId)}/internal/alerting/rules/backfill/_find`)
            .set('kbn-xsrf', 'foo')
            .auth(apiOptions.username, apiOptions.password)
            .query({
              rule_ids: ruleId,
              page: 1,
              per_page: 100,
              initiator: 'system',
            });
          expect(resp.statusCode).to.eql(200);
          const data = resp.body?.data ?? [];
          expect(Array.isArray(data)).to.be(true);
          expect(data.length > 0).to.be(true);
          capturedBackfillIds = data.map((d: any) => d.id).filter(Boolean);
        });
        expect(capturedBackfillIds.length > 0).to.be(true);

        // Put to disable the scheduler
        const putResp = await supertestWithoutAuth
          .put(
            `${getUrlPrefix(
              apiOptions.spaceId
            )}/internal/alerting/rules/gaps/auto_fill_scheduler/${schedulerId}`
          )
          .set('kbn-xsrf', 'foo')
          .auth(apiOptions.username, apiOptions.password)
          .send({
            enabled: false,
            name: schedulerBody.name,
            schedule: schedulerBody.schedule,
            gap_fill_range: schedulerBody.gap_fill_range,
            max_backfills: schedulerBody.max_backfills,
            num_retries: schedulerBody.num_retries,
            rule_types: schedulerBody.rule_types,
            scope: schedulerBody.scope,
          })
          .expect(200);

        expect(putResp.body.enabled ?? putResp.body?.body?.enabled).to.be(false);

        // Ensure system backfills are removed
        await retry.try(async () => {
          const resp = await supertestWithoutAuth
            .post(`${getUrlPrefix(apiOptions.spaceId)}/internal/alerting/rules/backfill/_find`)
            .set('kbn-xsrf', 'foo')
            .auth(apiOptions.username, apiOptions.password)
            .query({
              rule_ids: ruleId,
              page: 1,
              per_page: 100,
              initiator: 'system',
            });
          expect(resp.statusCode).to.eql(200);
          const data = resp.body?.data ?? [];
          expect(data.length).to.eql(0);
        });

        // Verify gaps no longer have in-progress intervals
        await retry.try(async () => {
          await supertest
            .post(`${getUrlPrefix(apiOptions.spaceId)}/_test/event_log/refresh`)
            .set('kbn-xsrf', 'foo')
            .send({});
          const gapsResp = await findGaps({
            ruleId,
            start: gapStart,
            end: gapEnd,
            spaceId: apiOptions.spaceId,
          });
          expect(gapsResp.statusCode).to.eql(200);
          const gap = gapsResp.body.data[0];
          expect(gap?.in_progress_intervals?.length ?? 0).to.eql(0);
        });
      });
    });

    // Task ids are global while scheduler saved objects are space-scoped, so a scheduler in another
    // space can share an id with this space's scheduler. These paths depend on task manager state the
    // unit tests mock, so they run once against the real task store.
    describe('cross-space task ownership (runs once)', () => {
      const otherSpaceId = 'default';
      const ownerSpaceId = Space1.id;
      let schedulerId: string;

      const schedulerBody = (overrides: Record<string, unknown> = {}) => ({
        name: 'cross-space-update',
        schedule: { interval: '1m' },
        gap_fill_range: 'now-30d',
        max_backfills: 10,
        num_retries: 1,
        scope: ['test-scope'],
        rule_types: [{ type: 'test.patternFiringAutoRecoverFalse', consumer: 'alertsFixture' }],
        ...overrides,
      });

      beforeEach(async () => {
        schedulerId = `cross-space-update-${Date.now()}`;

        // A disabled scheduler in the other space has no task of its own
        await supertest
          .post(
            `${getUrlPrefix(otherSpaceId)}${INTERNAL_ALERTING_GAPS_AUTO_FILL_SCHEDULER_API_PATH}`
          )
          .set('kbn-xsrf', 'foo')
          .send(schedulerBody({ id: schedulerId, enabled: false }))
          .expect(200);

        // The enabled scheduler in the owner space creates the task with that id
        await supertest
          .post(
            `${getUrlPrefix(ownerSpaceId)}${INTERNAL_ALERTING_GAPS_AUTO_FILL_SCHEDULER_API_PATH}`
          )
          .set('kbn-xsrf', 'foo')
          .send(schedulerBody({ id: schedulerId, enabled: true }))
          .expect(200);

        expect(await getSchedulerTaskSpaceId(schedulerId)).to.eql(ownerSpaceId);
      });

      afterEach(async () => {
        // Delete through the API first so each space removes the task it owns
        for (const spaceId of [ownerSpaceId, otherSpaceId]) {
          await supertest
            .delete(
              `${getUrlPrefix(spaceId)}${INTERNAL_ALERTING_GAPS_AUTO_FILL_SCHEDULER_API_PATH}/${schedulerId}`
            )
            .set('kbn-xsrf', 'foo');
          await supertest
            .post(`${getUrlPrefix(spaceId)}/_test/gap_auto_fill_scheduler/_delete_all`)
            .set('kbn-xsrf', 'foo')
            .send({});
        }
      });

      it('returns 409 when enabling and the task belongs to a scheduler in another space', async () => {
        const updateResp = await supertest
          .put(
            `${getUrlPrefix(otherSpaceId)}${INTERNAL_ALERTING_GAPS_AUTO_FILL_SCHEDULER_API_PATH}/${schedulerId}`
          )
          .set('kbn-xsrf', 'foo')
          .send(schedulerBody({ enabled: true }));
        expect(updateResp.statusCode).to.eql(409);

        // The other space's scheduler is unchanged and its task was not re-pointed
        const getResp = await supertest
          .get(
            `${getUrlPrefix(ownerSpaceId)}${INTERNAL_ALERTING_GAPS_AUTO_FILL_SCHEDULER_API_PATH}/${schedulerId}`
          )
          .expect(200);
        expect(getResp.body.enabled).to.eql(true);
        expect(await getSchedulerTaskSpaceId(schedulerId)).to.eql(ownerSpaceId);
      });

      it('does not remove the task of a scheduler in another space when disabling', async () => {
        const updateResp = await supertest
          .put(
            `${getUrlPrefix(otherSpaceId)}${INTERNAL_ALERTING_GAPS_AUTO_FILL_SCHEDULER_API_PATH}/${schedulerId}`
          )
          .set('kbn-xsrf', 'foo')
          .send(schedulerBody({ enabled: false, name: 'cross-space-update-disabled' }));
        expect(updateResp.statusCode).to.eql(200);
        expect(updateResp.body.enabled).to.eql(false);
        expect(updateResp.body.name).to.eql('cross-space-update-disabled');

        // The other space's task still exists and still belongs to that space
        expect(await getSchedulerTaskSpaceId(schedulerId)).to.eql(ownerSpaceId);
        const getResp = await supertest
          .get(
            `${getUrlPrefix(ownerSpaceId)}${INTERNAL_ALERTING_GAPS_AUTO_FILL_SCHEDULER_API_PATH}/${schedulerId}`
          )
          .expect(200);
        expect(getResp.body.enabled).to.eql(true);
      });
    });

    describe(AllWithoutManageRuleSettingsUserAtSpace1.id, () => {
      const { user, space } = AllWithoutManageRuleSettingsUserAtSpace1;

      afterEach(async () => {
        await objectRemover.removeAll();
        await supertest
          .post(`${getUrlPrefix(space.id)}/_test/gap_auto_fill_scheduler/_delete_all`)
          .set('kbn-xsrf', 'foo')
          .send({});
      });

      it('denies scheduler management when manage_rule_settings sub-feature is disabled', async () => {
        const url = `${getUrlPrefix(space.id)}/internal/alerting/rules/gaps/auto_fill_scheduler`;

        const createResp = await supertest
          .post(url)
          .set('kbn-xsrf', 'foo')
          .send({
            name: `update-scheduler-no-manage-settings-${Date.now()}`,
            schedule: { interval: '1m' },
            gap_fill_range: 'now-90d',
            max_backfills: 100,
            num_retries: 1,
            scope: ['test-scope'],
            rule_types: [{ type: 'test.patternFiringAutoRecoverFalse', consumer: 'alertsFixture' }],
          });
        expect(createResp.statusCode).to.eql(200);
        const schedulerId = createResp.body.id ?? createResp.body?.body?.id;

        const updateResp = await supertestWithoutAuth
          .put(`${url}/${schedulerId}`)
          .set('kbn-xsrf', 'foo')
          .auth(user.username, user.password)
          .send({
            name: 'updated-name',
            enabled: true,
            schedule: { interval: '5m' },
            gap_fill_range: 'now-45d',
            max_backfills: 250,
            num_retries: 3,
            scope: ['test-scope'],
            rule_types: [{ type: 'test.patternFiringAutoRecoverFalse', consumer: 'alertsFixture' }],
          });

        expect(updateResp.statusCode).to.eql(403);
      });
    });
  });
}
