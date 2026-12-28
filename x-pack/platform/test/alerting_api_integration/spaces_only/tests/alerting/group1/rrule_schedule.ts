/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import expect from '@kbn/expect';
import { Frequency } from '@kbn/task-manager-plugin/server';
import { Spaces } from '../../../scenarios';
import type { TaskManagerDoc } from '../../../../common/lib';
import { getUrlPrefix, getTestRuleData, ObjectRemover } from '../../../../common/lib';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';

// 2099-01-05 is a Monday, so the first run is the dtstart itself
const RRULE_WITH_DTSTART = {
  freq: Frequency.WEEKLY,
  interval: 1,
  tzid: 'Europe/Rome',
  dtstart: '2099-01-05T08:00:00.000Z',
  byweekday: ['MO'],
  byhour: [9],
  byminute: [0],
};
const RESPONSE_RRULE_WITH_DTSTART = {
  expression: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=0',
  start: '2099-01-05T09:00:00',
  timezone: 'Europe/Rome',
};

const RRULE_WITHOUT_DTSTART = {
  freq: Frequency.DAILY,
  interval: 2,
  tzid: 'UTC',
  byhour: [6],
  byminute: [30],
};
const RESPONSE_RRULE_WITHOUT_DTSTART = {
  expression: 'FREQ=DAILY;INTERVAL=2;BYHOUR=6;BYMINUTE=30',
  timezone: 'UTC',
};

export default function rruleScheduleTests({ getService }: FtrProviderContext) {
  const supertest = getService('supertest');
  const es = getService('es');
  const retry = getService('retry');

  describe('rrule schedule', () => {
    const objectRemover = new ObjectRemover(supertest);
    const urlPrefix = getUrlPrefix(Spaces.space1.id);

    afterEach(() => objectRemover.removeAll());

    const getScheduledTask = async (id: string): Promise<TaskManagerDoc> => {
      const scheduledTask = await es.get<TaskManagerDoc>({
        id: `task:${id}`,
        index: '.kibana_task_manager',
      });
      return scheduledTask._source!;
    };

    // A new task is idle until task manager claims it, and only idle tasks get their schedule
    // updated. Waiting for a runAt in the future makes sure the first run is done.
    const waitForFirstRun = async (id: string) =>
      await retry.try(async () => {
        const { task } = await getScheduledTask(id);
        if (task.status !== 'idle' || Date.parse(task.runAt) <= Date.now()) {
          throw new Error(`Expected task:${id} to have finished its first run`);
        }
      });

    const getRuleData = (schedule: Record<string, unknown>) => ({
      enabled: true,
      name: 'rrule rule',
      tags: [],
      alertTypeId: 'test.noop',
      consumer: 'alertsFixture',
      schedule,
      actions: [],
      params: {},
    });

    // The rule APIs don't accept rrule schedules, so these go through the rules client
    const callRulesClient = (method: 'create' | 'update' | 'bulk_edit', body: object) =>
      supertest
        .post(`${urlPrefix}/api/alerts_fixture/rules_client/${method}`)
        .set('kbn-xsrf', 'foo')
        .send(body);

    const createRule = async (schedule: Record<string, unknown>) => {
      const { body } = await callRulesClient('create', { data: getRuleData(schedule) }).expect(200);
      objectRemover.add(Spaces.space1.id, body.id, 'rule', 'alerting');
      return body;
    };

    const getRule = async (id: string) => {
      const { body } = await supertest.get(`${urlPrefix}/api/alerting/rule/${id}`).expect(200);
      return body;
    };

    it('schedules the rule task with the dtstart and returns the rrule', async () => {
      const rule = await createRule({ rrule: RRULE_WITH_DTSTART });

      const { task } = await getScheduledTask(rule.scheduledTaskId);
      expect(task.schedule).to.eql({ rrule: RRULE_WITH_DTSTART });
      expect(task.runAt).to.eql('2099-01-05T08:00:00.000Z');

      expect((await getRule(rule.id)).schedule).to.eql({ rrule: RESPONSE_RRULE_WITH_DTSTART });
    });

    it('schedules the rule task without a dtstart at the next occurrence', async () => {
      const rule = await createRule({ rrule: RRULE_WITHOUT_DTSTART });

      const { task } = await getScheduledTask(rule.scheduledTaskId);
      expect(task.schedule).to.eql({ rrule: RRULE_WITHOUT_DTSTART });
      const runAt = new Date(task.runAt);
      expect(runAt.getTime()).to.be.greaterThan(Date.now());
      expect(runAt.getUTCHours()).to.eql(6);
      expect(runAt.getUTCMinutes()).to.eql(30);

      expect((await getRule(rule.id)).schedule).to.eql({
        rrule: RESPONSE_RRULE_WITHOUT_DTSTART,
      });
    });

    it('returns the rrule in the find APIs', async () => {
      const rule = await createRule({ rrule: RRULE_WITH_DTSTART });

      const { body: externalFind } = await supertest
        .get(`${urlPrefix}/api/alerting/rules/_find`)
        .query({ filter: `alert.id:"alert:${rule.id}"` })
        .expect(200);
      expect(externalFind.data[0].schedule).to.eql({ rrule: RESPONSE_RRULE_WITH_DTSTART });

      const { body: internalFind } = await supertest
        .post(`${urlPrefix}/internal/alerting/rules/_find`)
        .set('kbn-xsrf', 'foo')
        .send({ filter: `alert.id:"alert:${rule.id}"` })
        .expect(200);
      expect(internalFind.data[0].schedule).to.eql({ rrule: RESPONSE_RRULE_WITH_DTSTART });
    });

    it('reschedules the rule task when updating from an interval to an rrule', async () => {
      const rule = await createRule({ interval: '1m' });
      await waitForFirstRun(rule.scheduledTaskId);

      const { name, tags, params, actions } = getRuleData({});
      await callRulesClient('update', {
        id: rule.id,
        data: { name, tags, params, actions, schedule: { rrule: RRULE_WITH_DTSTART } },
      }).expect(200);

      const { task } = await getScheduledTask(rule.scheduledTaskId);
      expect(task.schedule).to.eql({ rrule: RRULE_WITH_DTSTART });
      expect((await getRule(rule.id)).schedule).to.eql({ rrule: RESPONSE_RRULE_WITH_DTSTART });
    });

    it('reschedules the rule task when bulk editing the schedule', async () => {
      const rule = await createRule({ interval: '1m' });
      await waitForFirstRun(rule.scheduledTaskId);

      await callRulesClient('bulk_edit', {
        ids: [rule.id],
        operations: [
          { operation: 'set', field: 'schedule', value: { rrule: RRULE_WITHOUT_DTSTART } },
        ],
      }).expect(200);

      const { task } = await getScheduledTask(rule.scheduledTaskId);
      expect(task.schedule).to.eql({ rrule: RRULE_WITHOUT_DTSTART });
    });

    it('rejects rrules task manager can not run as intended', async () => {
      const { body } = await callRulesClient('create', {
        data: getRuleData({
          rrule: { freq: Frequency.DAILY, interval: 1, tzid: 'UTC', byminute: [30] },
        }),
      }).expect(400);
      expect(body.message).to.contain('rRule byminute requires byhour');
    });

    it('does not accept rrule schedules in the create API', async () => {
      await supertest
        .post(`${urlPrefix}/api/alerting/rule`)
        .set('kbn-xsrf', 'foo')
        .send(getTestRuleData({ schedule: { rrule: RESPONSE_RRULE_WITH_DTSTART } }))
        .expect(400);
    });
  });
}
