/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Regression test for space isolation in bulk mute / unmute.
 *
 * Scenario: a user with `stackAlerts: ['all']` only in space1 calls
 * `POST /s/space1/internal/alerting/alerts/_bulk_(un)mute` supplying the id and
 * alert instance id of a rule that lives in space2. The space2 alert document
 * must keep its `kibana.alert.muted` value.
 *
 * The hard assertion is the alert-document state, not the status code of the
 * cross-space call.
 */

import expect from '@kbn/expect';
import { ESTestIndexTool, ES_TEST_INDEX_NAME } from '@kbn/alerting-api-integration-helpers';
import {
  ALERT_INSTANCE_ID,
  ALERT_MUTED,
  ALERT_STATUS,
  ALERT_UUID,
  SPACE_IDS,
} from '@kbn/rule-data-utils';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import { getUrlPrefix, ObjectRemover, getEventLog } from '../../../../common/lib';

const STACK_ALERTS_INDEX = '.alerts-stack.alerts-default';
const SPACE1_ONLY_USER = 'stack_alerts_only';
const SPACE1_ONLY_PASS = 'stack_alerts_only-password';

export default function bulkMuteUnmuteSpaceIsolationTests({ getService }: FtrProviderContext) {
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const retry = getService('retry');
  const es = getService('es');
  const esTestIndexTool = new ESTestIndexTool(es, retry);

  describe('bulk mute/unmute space isolation', () => {
    const objectRemover = new ObjectRemover(supertest);

    before(async () => {
      await esTestIndexTool.destroy();
      await esTestIndexTool.setup();
    });

    afterEach(async () => {
      await objectRemover.removeAll();
      await es.deleteByQuery({
        index: STACK_ALERTS_INDEX,
        query: { match_all: {} },
        conflicts: 'proceed',
        ignore_unavailable: true,
        refresh: true,
      });
    });

    after(async () => {
      await esTestIndexTool.destroy();
    });

    const createActiveAlert = async (spaceId: string) => {
      await es.index({
        index: ES_TEST_INDEX_NAME,
        document: { date: new Date().toISOString() },
        refresh: true,
      });

      const { body: rule } = await supertest
        .post(`${getUrlPrefix(spaceId)}/api/alerting/rule`)
        .set('kbn-xsrf', 'foo')
        .send({
          name: 'bulk-mute-space-isolation',
          consumer: 'stackAlerts',
          enabled: true,
          rule_type_id: '.es-query',
          schedule: { interval: '1d' },
          actions: [],
          notify_when: 'onActiveAlert',
          params: {
            size: 100,
            timeWindowSize: 60,
            timeWindowUnit: 'm',
            thresholdComparator: '>',
            threshold: [0],
            searchType: 'esQuery',
            timeField: 'date',
            esQuery: '{"query":{"match_all":{}}}',
            index: [ES_TEST_INDEX_NAME],
            excludeHitsFromPreviousRun: false,
          },
        })
        .expect(200);

      objectRemover.add(spaceId, rule.id, 'rule', 'alerting');

      await retry.try(async () => {
        return await getEventLog({
          getService,
          spaceId,
          type: 'alert',
          id: rule.id,
          provider: 'alerting',
          actions: new Map([['active-instance', { gte: 1 }]]),
        });
      });

      let alertInstanceId!: string;
      await retry.try(async () => {
        const result = await es.search({
          index: STACK_ALERTS_INDEX,
          query: { term: { 'kibana.alert.rule.uuid': rule.id } },
          ignore_unavailable: true,
        });
        const [hit] = result.hits.hits;
        if (!hit) {
          throw new Error('Alert doc not yet visible in stack alerts index');
        }
        const source = hit._source as Record<string, unknown>;
        if (source[ALERT_STATUS] !== 'active') {
          throw new Error(`Expected active alert, got status: ${source[ALERT_STATUS]}`);
        }
        alertInstanceId = source[ALERT_INSTANCE_ID] as string;
      });

      return { ruleId: rule.id as string, alertInstanceId };
    };

    const setAlertMuted = async (ruleId: string, muted: boolean) => {
      await es.updateByQuery({
        index: STACK_ALERTS_INDEX,
        query: { term: { 'kibana.alert.rule.uuid': ruleId } },
        script: {
          source: `ctx._source['${ALERT_MUTED}'] = params.muted;`,
          lang: 'painless',
          params: { muted },
        },
        refresh: true,
        conflicts: 'proceed',
      });
    };

    // The mute state update runs with wait_for_completion: false, so wait for
    // any in-flight update-by-query task to finish before asserting.
    const waitForUpdateByQueryTasks = async () => {
      await retry.try(async () => {
        const { tasks } = await es.tasks.list({
          actions: '*byquery',
          detailed: false,
          group_by: 'none',
        });
        const running = Object.values(tasks ?? {}).length;
        if (running > 0) {
          throw new Error(`${running} update-by-query task(s) still running`);
        }
      });
    };

    const getAlertSource = async (ruleId: string) => {
      const { hits } = (
        await es.search({
          index: STACK_ALERTS_INDEX,
          query: { term: { 'kibana.alert.rule.uuid': ruleId } },
          ignore_unavailable: true,
        })
      ).hits;
      expect(hits.length).to.be.greaterThan(0);
      return hits[0]._source as Record<string, unknown>;
    };

    for (const mute of [true, false]) {
      const operation = mute ? 'mute' : 'unmute';

      it(`alert in another space must keep its muted state when bulk ${operation} is called from own space`, async () => {
        const foreignRule = await createActiveAlert('space2');
        const ownRule = await createActiveAlert('space1');
        // Start from the opposite state so any change is observable.
        await setAlertMuted(foreignRule.ruleId, !mute);
        await setAlertMuted(ownRule.ruleId, !mute);

        const toRequestRule = ({ ruleId, alertInstanceId }: typeof foreignRule) => ({
          rule_id: ruleId,
          alert_instance_ids: [alertInstanceId],
        });

        // Step 1 - direct call: user without space2 access calls the space2 route.
        const directResponse = await supertestWithoutAuth
          .post(`${getUrlPrefix('space2')}/internal/alerting/alerts/_bulk_${operation}`)
          .set('kbn-xsrf', 'foo')
          .auth(SPACE1_ONLY_USER, SPACE1_ONLY_PASS)
          .send({ rules: [toRequestRule(foreignRule)] });
        expect(directResponse.statusCode).to.eql(403);

        // Step 2 - own-space call mixing an authorized space1 rule with the unauthorized space2
        await supertestWithoutAuth
          .post(`${getUrlPrefix('space1')}/internal/alerting/alerts/_bulk_${operation}`)
          .set('kbn-xsrf', 'foo')
          .auth(SPACE1_ONLY_USER, SPACE1_ONLY_PASS)
          .send({ rules: [toRequestRule(ownRule), toRequestRule(foreignRule)] })
          .expect(204);

        // Step 3 - the space1 alert is updated, which proves the bulk operation works for authorized rules.
        await retry.try(async () => {
          const ownSource = await getAlertSource(ownRule.ruleId);
          expect(ownSource[SPACE_IDS]).to.eql(['space1']);
          expect(ownSource[ALERT_MUTED]).to.eql(mute);
        });

        await waitForUpdateByQueryTasks();

        // Step 4 - space isolation invariant.
        const source = await getAlertSource(foreignRule.ruleId);
        expect(source[SPACE_IDS]).to.eql(['space2']);
        expect(source[ALERT_STATUS]).to.eql('active');
        expect(source[ALERT_MUTED]).to.eql(!mute);
      });
    }
  });
}
