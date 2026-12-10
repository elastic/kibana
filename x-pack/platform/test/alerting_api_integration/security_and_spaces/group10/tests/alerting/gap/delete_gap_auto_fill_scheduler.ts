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

export default function deleteGapAutoFillSchedulerTests({ getService }: FtrProviderContext) {
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const logger = getService('log');
  const retry = getService('retry');
  const es = getService('es');
  const getSchedulerTaskSpaceId = async (id: string) => {
    const doc = await es.get<TaskManagerDoc>({ id: `task:${id}`, index: '.kibana_task_manager' });
    return JSON.parse(doc._source!.task.params).spaceId;
  };

  describe('gap auto fill scheduler - delete and cleanup backfills', () => {
    const objectRemover = new ObjectRemover(supertest);
    const findGaps = getFindGaps({ supertest, logger });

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

        it('deletes scheduler when authorized', async () => {
          // Create as superuser so the delete authorization check runs against a real scheduler
          const createSchedulerResp = await supertest
            .post(
              `${getUrlPrefix(apiOptions.spaceId)}/internal/alerting/rules/gaps/auto_fill_scheduler`
            )
            .set('kbn-xsrf', 'foo')
            .send({
              name: `it-delete-scheduler-${Date.now()}`,
              schedule: { interval: '1m' },
              gap_fill_range: 'now-60d',
              max_backfills: 1000,
              num_retries: 1,
              scope: ['test-scope'],
              rule_types: [
                { type: 'test.patternFiringAutoRecoverFalse', consumer: 'alertsFixture' },
              ],
            });
          expect(createSchedulerResp.statusCode).to.eql(200);
          const schedulerId = createSchedulerResp.body.id;
          expect(typeof schedulerId).to.be('string');

          const deleteResp = await supertestWithoutAuth
            .delete(
              `${getUrlPrefix(
                apiOptions.spaceId
              )}/internal/alerting/rules/gaps/auto_fill_scheduler/${schedulerId}`
            )
            .set('kbn-xsrf', 'foo')
            .auth(apiOptions.username, apiOptions.password);

          switch (scenario.id) {
            case 'no_kibana_privileges at space1':
            case 'space_1_all at space2':
            case 'global_read at space1':
              expect(deleteResp.statusCode).to.eql(403);
              break;

            case 'superuser at space1':
            case 'space_1_all at space1':
            case 'space_1_all_alerts_none_actions at space1':
            case 'space_1_all_with_restricted_fixture at space1':
            case 'manage_rule_settings_only at space1':
              expect(deleteResp.statusCode).to.eql(204);
              break;

            default:
              throw new Error(`Scenario untested: ${JSON.stringify(scenario)}`);
          }
        });
      });
    }

    // Backfill scheduling and gap cleanup on delete do not vary by role, so they run once.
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

      it('deletes scheduler and removes system backfills', async () => {
        // Create a rule
        const ruleResp = await supertest
          .post(`${getUrlPrefix(apiOptions.spaceId)}/api/alerting/rule`)
          .set('kbn-xsrf', 'foo')
          .send(getRule())
          .expect(200);
        const ruleId = ruleResp.body.id;
        objectRemover.add(apiOptions.spaceId, ruleId, 'rule', 'alerting');

        // Report a very long gap (60 days) to generate a large schedule in a system backfill
        const gapStart = moment().subtract(60, 'days').startOf('day').toISOString();
        const gapEnd = moment().subtract(1, 'day').startOf('day').toISOString();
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
        const createSchedulerResp = await supertestWithoutAuth
          .post(
            `${getUrlPrefix(apiOptions.spaceId)}/internal/alerting/rules/gaps/auto_fill_scheduler`
          )
          .set('kbn-xsrf', 'foo')
          .auth(apiOptions.username, apiOptions.password)
          .send({
            name: `it-delete-scheduler-${Date.now()}`,
            schedule: { interval: '1m' },
            gap_fill_range: 'now-60d',
            max_backfills: 1000,
            num_retries: 1,
            scope: ['test-scope'],
            rule_types: [{ type: 'test.patternFiringAutoRecoverFalse', consumer: 'alertsFixture' }],
          });
        expect(createSchedulerResp.statusCode).to.eql(200);
        const schedulerId = createSchedulerResp.body.id;
        expect(typeof schedulerId).to.be('string');

        // Verify that at least one system backfill exists and has a large schedule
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
          const schedules = data[0]?.schedule ?? [];
          expect(schedules.length >= 10).to.be(true);
        });

        // Verify that in_progress intervals are present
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
          expect(gapsResp.body.total).to.eql(1);
          const gap = gapsResp.body.data[0];
          expect(gap.in_progress_intervals.length > 0).to.be(true);
        });

        // Delete the scheduler
        const deleteResp = await supertestWithoutAuth
          .delete(
            `${getUrlPrefix(
              apiOptions.spaceId
            )}/internal/alerting/rules/gaps/auto_fill_scheduler/${schedulerId}`
          )
          .set('kbn-xsrf', 'foo')
          .auth(apiOptions.username, apiOptions.password);
        expect(deleteResp.statusCode).to.eql(204);

        // Verify backfills are removed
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
          const total = resp.body?.total ?? 0;
          expect(total).to.eql(0);
        });

        // After deletion, gaps should be unfilled again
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
          expect(gapsResp.body.total).to.eql(1);
          const gap = gapsResp.body.data[0];
          expect(['partially_filled', 'unfilled']).to.contain(gap.status);

          expect(gap.in_progress_intervals.length).to.eql(0);
        });
      });
    });

    // Task ids are global while scheduler saved objects are space-scoped, so a scheduler in another
    // space can share an id with this space's scheduler. This path depends on task manager state the
    // unit tests mock, so it runs once against the real task store.
    describe('cross-space task ownership (runs once)', () => {
      const otherSpaceId = 'default';
      const ownerSpaceId = Space1.id;
      let schedulerId: string;

      const schedulerBody = (overrides: Record<string, unknown> = {}) => ({
        name: 'cross-space-delete',
        schedule: { interval: '1m' },
        gap_fill_range: 'now-30d',
        max_backfills: 10,
        num_retries: 1,
        scope: ['test-scope'],
        rule_types: [{ type: 'test.patternFiringAutoRecoverFalse', consumer: 'alertsFixture' }],
        ...overrides,
      });

      beforeEach(async () => {
        schedulerId = `cross-space-delete-${Date.now()}`;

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

      it('does not remove the task of a scheduler in another space', async () => {
        await supertest
          .delete(
            `${getUrlPrefix(otherSpaceId)}${INTERNAL_ALERTING_GAPS_AUTO_FILL_SCHEDULER_API_PATH}/${schedulerId}`
          )
          .set('kbn-xsrf', 'foo')
          .expect(204);

        // Only the other space's saved object is gone; the owner's scheduler and task remain
        await supertest
          .get(
            `${getUrlPrefix(otherSpaceId)}${INTERNAL_ALERTING_GAPS_AUTO_FILL_SCHEDULER_API_PATH}/${schedulerId}`
          )
          .expect(404);
        const getResp = await supertest
          .get(
            `${getUrlPrefix(ownerSpaceId)}${INTERNAL_ALERTING_GAPS_AUTO_FILL_SCHEDULER_API_PATH}/${schedulerId}`
          )
          .expect(200);
        expect(getResp.body.enabled).to.eql(true);
        expect(await getSchedulerTaskSpaceId(schedulerId)).to.eql(ownerSpaceId);

        // Deleting in the owner space removes the task
        await supertest
          .delete(
            `${getUrlPrefix(ownerSpaceId)}${INTERNAL_ALERTING_GAPS_AUTO_FILL_SCHEDULER_API_PATH}/${schedulerId}`
          )
          .set('kbn-xsrf', 'foo')
          .expect(204);
        const exists = await es.exists({
          id: `task:${schedulerId}`,
          index: '.kibana_task_manager',
        });
        expect(exists).to.be(false);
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
            name: `delete-scheduler-no-manage-settings-${Date.now()}`,
            schedule: { interval: '1m' },
            gap_fill_range: 'now-60d',
            max_backfills: 100,
            num_retries: 1,
            scope: ['test-scope'],
            rule_types: [{ type: 'test.patternFiringAutoRecoverFalse', consumer: 'alertsFixture' }],
          });
        expect(createResp.statusCode).to.eql(200);
        const schedulerId = createResp.body.id ?? createResp.body?.body?.id;

        const deleteResp = await supertestWithoutAuth
          .delete(`${url}/${schedulerId}`)
          .set('kbn-xsrf', 'foo')
          .auth(user.username, user.password);

        expect(deleteResp.statusCode).to.eql(403);
      });
    });
  });
}
