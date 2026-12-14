/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Proves the dispatcher matches `routing.tags` on the latest event after the
 * rule's routing tags have changed. The event is left as written; the rule is
 * disabled before the change so a later execution cannot replace it.
 *
 * `beforeAll` and `afterAll` only seed and remove fixtures, so they have no
 * `apiClient` call for `@kbn/eslint/scout_require_api_client_in_api_test`.
 */

/* eslint-disable @kbn/eslint/scout_require_api_client_in_api_test */

import { expect } from '@kbn/scout/api';
import { tags } from '@kbn/scout';
import {
  ALERTING_V2_ACTION_POLICY_CONNECTOR_DISPATCH_ROLE,
  apiTest,
  buildCreateActionPolicyData,
  buildCreateRuleData,
  buildWorkflowYaml,
  testData,
} from '../fixtures';

const SOURCE_INDEX = 'test-alerting-v2-event-routing-source';
const HOST = 'host-event-routing';
const RULE_NAME = 'event-routing-tags-rule';
const PAYMENTS_POLICY_ID = 'event-routing-payments';
const SRE_POLICY_ID = 'event-routing-sre';

apiTest.describe(
  'Dispatcher matches event routing tags',
  { tag: [...tags.stateful.all, '@cloud-serverless-observability_complete'] },
  () => {
    let workflowId: string | undefined;
    let ruleId: string | undefined;

    apiTest.beforeAll(async ({ apiServices }) => {
      await apiServices.alertingV2.rules.deleteByQuery({
        filter: `metadata.name: "${RULE_NAME}"`,
        force: true,
      });
      await apiServices.alertingV2.actionPolicies.delete(PAYMENTS_POLICY_ID);
      await apiServices.alertingV2.actionPolicies.delete(SRE_POLICY_ID);

      await apiServices.alertingV2.sourceIndex.create({
        index: SOURCE_INDEX,
        mappings: {
          'host.name': { type: 'keyword' },
          value: { type: 'long' },
        },
      });

      const workflow = await apiServices.alertingV2.workflows.create(
        buildWorkflowYaml('scout-event-routing-tags')
      );
      workflowId = workflow.id;
    });

    apiTest.afterAll(async ({ apiServices }) => {
      await apiServices.alertingV2.rules.deleteByQuery({
        filter: `metadata.name: "${RULE_NAME}"`,
        force: true,
      });
      await apiServices.alertingV2.actionPolicies.delete(PAYMENTS_POLICY_ID);
      await apiServices.alertingV2.actionPolicies.delete(SRE_POLICY_ID);
      if (workflowId) {
        await apiServices.alertingV2.workflows.bulkDelete([workflowId]);
      }
      if (ruleId) {
        await apiServices.alertingV2.ruleEvents.cleanUp({ ruleId });
        await apiServices.alertingV2.alertActionsEvents.cleanUp({ ruleId });
      }
      await apiServices.alertingV2.sourceIndex.delete({ index: SOURCE_INDEX });
    });

    apiTest(
      'keeps matching the event routing tags after the rule routing tags change',
      async ({ apiClient, apiServices, samlAuth }) => {
        await apiServices.alertingV2.sourceIndex.indexDocs({
          index: SOURCE_INDEX,
          docs: [
            {
              '@timestamp': new Date().toISOString(),
              'host.name': HOST,
              value: 1,
            },
          ],
        });

        // One execution writes `payments`. A day-long schedule plus disable keeps
        // a later run from replacing that event after the rule changes to `sre`.
        const rule = await apiServices.alertingV2.rules.create(
          buildCreateRuleData({
            metadata: { name: RULE_NAME, routing_tags: ['payments'] },
            schedule: { every: '1d', lookback: '1d' },
            query: {
              base: `FROM ${SOURCE_INDEX} | WHERE host.name == "${HOST}" | STATS count = COUNT(*) BY host.name`,
            },
          })
        );
        ruleId = rule.id;

        await apiServices.alertingV2.ruleRunner.waitForEvents(rule.id, 1, { status: 'breached' });
        await apiServices.alertingV2.rules.disable(rule.id);
        const updated = await apiServices.alertingV2.rules.update(rule.id, {
          metadata: { routing_tags: ['sre'] },
        });
        expect(updated.metadata.routing_tags).toStrictEqual(['sre']);

        const breachEvents = await apiServices.alertingV2.ruleEvents.find(rule.id, {
          status: 'breached',
        });
        expect(breachEvents.length).toBeGreaterThan(0);
        for (const event of breachEvents) {
          expect(event.routing).toStrictEqual({ tags: ['payments'] });
        }

        const { cookieHeader } = await samlAuth.asInteractiveUser(
          ALERTING_V2_ACTION_POLICY_CONNECTOR_DISPATCH_ROLE
        );
        for (const [id, tag] of [
          [PAYMENTS_POLICY_ID, 'payments'],
          [SRE_POLICY_ID, 'sre'],
        ] as const) {
          const response = await apiClient.put(`${testData.ACTION_POLICY_API_PATH}/${id}`, {
            headers: { ...testData.COMMON_HEADERS, ...cookieHeader },
            body: buildCreateActionPolicyData({
              name: id,
              description: `Matches routing tag ${tag}`,
              destinations: [{ type: 'workflow', id: workflowId }],
              matcher: { tags: [tag] },
            }),
          });
          expect(response).toHaveStatusCode(201);
        }

        await apiServices.alertingV2.alertActionsEvents.waitForAtLeast(1, {
          ruleId: rule.id,
          actionTypes: ['fire'],
        });
        // The first fire can land before both policies exist. One more tick
        // gives the `sre` policy a chance to match the rule's new tags.
        await apiServices.alertingV2.dispatcher.waitForDispatcherTick();

        const fires = await apiServices.alertingV2.alertActionsEvents.find({
          ruleId: rule.id,
          actionTypes: ['fire'],
        });
        expect(fires.map((fire) => fire.reason)).toStrictEqual([
          `dispatched by policy ${PAYMENTS_POLICY_ID}`,
        ]);
      }
    );
  }
);
