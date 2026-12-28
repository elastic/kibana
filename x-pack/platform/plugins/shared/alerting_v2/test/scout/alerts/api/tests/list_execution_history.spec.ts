/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import type { RoleApiCredentials } from '@kbn/scout';
import {
  EXECUTION_HISTORY_DEFAULT_PER_PAGE,
  EXECUTION_HISTORY_MAX_PER_PAGE,
  EXECUTION_HISTORY_MAX_RESULT_WINDOW,
  type ListPolicyExecutionHistoryResponse,
  type PolicyExecutionOutcome,
} from '@kbn/alerting-v2-schemas';
import { ALERTING_V2_ACTION_POLICY_EXECUTION_HISTORY_API_PATH } from '@kbn/alerting-v2-constants';
import type { SeedExecutionHistoryEventParams } from '../../../common/services';
import {
  ALERTING_V2_EXECUTION_HISTORY_ALL_ROLE,
  ALERTING_V2_EXECUTION_HISTORY_READ_ROLE,
  apiTest,
  getListExecutionHistoryUrl,
  NO_ACCESS_ROLE,
  testData,
} from '../fixtures';

// Seeded dispatch events use fixed timestamps, so every filter test passes an
// explicit `from` instead of relying on the rolling 24h default window.
const WINDOW_START = '2026-01-01T00:00:00.000Z';
const BEFORE_BOUND = '2026-01-01T10:00:00.000Z';
const ON_BOUND = '2026-01-01T11:00:00.000Z';
const AFTER_BOUND = '2026-01-01T12:00:00.000Z';

const POLICY_ID = 'list-execution-history-filters-policy';
// Unique alert ids scope each listing to the events its own test seeded.
const TO_ALERT_ID = `list-execution-history-to-${Date.now()}`;
const OUTCOMES_ALERT_ID = `list-execution-history-outcomes-${Date.now()}`;

const buildSeedEvent = (
  timestamp: string,
  action: SeedExecutionHistoryEventParams['action'],
  alertId: string
): SeedExecutionHistoryEventParams => ({ timestamp, action, alertId, policyId: POLICY_ID });

apiTest.describe(
  'List action policy execution history API',
  { tag: testData.API_ENGINE_TAG },
  () => {
    let readerCredentials: RoleApiCredentials;
    let readerHeaders: Record<string, string>;

    apiTest.beforeAll(async ({ requestAuth }) => {
      readerCredentials = await requestAuth.getApiKeyForCustomRole(
        ALERTING_V2_EXECUTION_HISTORY_READ_ROLE
      );
      readerHeaders = { ...testData.COMMON_HEADERS, ...readerCredentials.apiKeyHeader };
    });

    apiTest.afterAll(async ({ apiServices }) => {
      await apiServices.alertingV2.executionHistoryEvents.cleanUp([TO_ALERT_ID, OUTCOMES_ALERT_ID]);
    });

    apiTest('validation: rejects page=0', async ({ apiClient }) => {
      const response = await apiClient.get(getListExecutionHistoryUrl({ page: 0 }), {
        headers: readerHeaders,
      });
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    });

    apiTest('validation: rejects perPage=0', async ({ apiClient }) => {
      const response = await apiClient.get(getListExecutionHistoryUrl({ per_page: 0 }), {
        headers: readerHeaders,
      });
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    });

    apiTest('validation: accepts perPage at the maximum', async ({ apiClient }) => {
      const response = await apiClient.get(
        getListExecutionHistoryUrl({ per_page: EXECUTION_HISTORY_MAX_PER_PAGE }),
        { headers: readerHeaders }
      );
      expect(response).toHaveStatusCode(200);
      expect(response.body.per_page).toBe(EXECUTION_HISTORY_MAX_PER_PAGE);
    });

    apiTest('validation: rejects perPage above the maximum', async ({ apiClient }) => {
      const response = await apiClient.get(
        getListExecutionHistoryUrl({ per_page: EXECUTION_HISTORY_MAX_PER_PAGE + 1 }),
        { headers: readerHeaders }
      );
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    });

    apiTest('validation: rejects page * perPage above the result window', async ({ apiClient }) => {
      const perPage = EXECUTION_HISTORY_MAX_PER_PAGE;
      const page = Math.floor(EXECUTION_HISTORY_MAX_RESULT_WINDOW / perPage) + 1;
      const response = await apiClient.get(
        getListExecutionHistoryUrl({ page, per_page: perPage }),
        {
          headers: readerHeaders,
        }
      );
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    });

    apiTest('validation: rejects an unknown sort field', async ({ apiClient }) => {
      const response = await apiClient.get(
        `${ALERTING_V2_ACTION_POLICY_EXECUTION_HISTORY_API_PATH}?sort=started_at`,
        { headers: readerHeaders }
      );
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    });

    apiTest('returns the schema defaults for page, per_page and total', async ({ apiClient }) => {
      const response = await apiClient.get(getListExecutionHistoryUrl(), {
        headers: readerHeaders,
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body.page).toBe(1);
      expect(response.body.per_page).toBe(EXECUTION_HISTORY_DEFAULT_PER_PAGE);
      expect(typeof response.body.total).toBe('number');
    });

    apiTest(
      'filter: `to` drops events after the upper bound and keeps the one on it',
      async ({ apiClient, apiServices }) => {
        await apiServices.alertingV2.executionHistoryEvents.seed([
          buildSeedEvent(BEFORE_BOUND, 'dispatched', TO_ALERT_ID),
          buildSeedEvent(ON_BOUND, 'dispatched', TO_ALERT_ID),
          buildSeedEvent(AFTER_BOUND, 'dispatched', TO_ALERT_ID),
        ]);

        const response = await apiClient.get(
          getListExecutionHistoryUrl({
            alert_ids: [TO_ALERT_ID],
            from: WINDOW_START,
            to: ON_BOUND,
            sort_order: 'asc',
          }),
          { headers: readerHeaders }
        );

        expect(response).toHaveStatusCode(200);
        const body = response.body as ListPolicyExecutionHistoryResponse;
        expect(body.total).toBe(2);
        expect(body.items.map((item) => item.dispatched_at)).toStrictEqual([
          BEFORE_BOUND,
          ON_BOUND,
        ]);
      }
    );

    apiTest(
      'filter: `outcomes` returns only events with the requested outcomes',
      async ({ apiClient, apiServices }) => {
        await apiServices.alertingV2.executionHistoryEvents.seed([
          buildSeedEvent(BEFORE_BOUND, 'dispatched', OUTCOMES_ALERT_ID),
          buildSeedEvent(ON_BOUND, 'throttled', OUTCOMES_ALERT_ID),
          buildSeedEvent(AFTER_BOUND, 'dispatch_failed', OUTCOMES_ALERT_ID),
        ]);

        const getOutcomes = async (
          outcomes: PolicyExecutionOutcome[]
        ): Promise<PolicyExecutionOutcome[]> => {
          const response = await apiClient.get(
            getListExecutionHistoryUrl({
              alert_ids: [OUTCOMES_ALERT_ID],
              from: WINDOW_START,
              outcomes,
              sort_order: 'asc',
            }),
            { headers: readerHeaders }
          );
          expect(response).toHaveStatusCode(200);
          const body = response.body as ListPolicyExecutionHistoryResponse;
          return body.items.map((item) => item.outcome);
        };

        expect(await getOutcomes(['success', 'throttled'])).toStrictEqual(['success', 'throttled']);
        expect(await getOutcomes(['failure'])).toStrictEqual(['failure']);
        // No filter means every outcome, so the seeding itself is checked too.
        expect(await getOutcomes([])).toStrictEqual(['success', 'throttled', 'failure']);
      }
    );

    apiTest('validation: rejects an unknown outcome value', async ({ apiClient }) => {
      const response = await apiClient.get(
        `${ALERTING_V2_ACTION_POLICY_EXECUTION_HISTORY_API_PATH}?outcomes=nope`,
        { headers: readerHeaders }
      );
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    });

    apiTest('validation: rejects non-numeric perPage', async ({ apiClient }) => {
      const response = await apiClient.get(
        `${ALERTING_V2_ACTION_POLICY_EXECUTION_HISTORY_API_PATH}?per_page=banana`,
        { headers: readerHeaders }
      );
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    });

    apiTest('validation: rejects non-numeric page', async ({ apiClient }) => {
      const response = await apiClient.get(
        `${ALERTING_V2_ACTION_POLICY_EXECUTION_HISTORY_API_PATH}?page=banana`,
        { headers: readerHeaders }
      );
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    });

    apiTest(
      'authorization: 200 with alerting_v2_execution_history read privilege',
      async ({ apiClient }) => {
        const response = await apiClient.get(getListExecutionHistoryUrl(), {
          headers: readerHeaders,
        });
        expect(response).toHaveStatusCode(200);
      }
    );

    apiTest(
      'authorization: 200 with alerting_v2_execution_history all privilege',
      async ({ apiClient, requestAuth }) => {
        const writerCredentials = await requestAuth.getApiKeyForCustomRole(
          ALERTING_V2_EXECUTION_HISTORY_ALL_ROLE
        );
        const response = await apiClient.get(getListExecutionHistoryUrl(), {
          headers: { ...testData.COMMON_HEADERS, ...writerCredentials.apiKeyHeader },
        });
        expect(response).toHaveStatusCode(200);
      }
    );

    apiTest(
      'authorization: 403 without any alerting_v2 privileges',
      async ({ apiClient, requestAuth }) => {
        const noAccessCredentials = await requestAuth.getApiKeyForCustomRole(NO_ACCESS_ROLE);
        const response = await apiClient.get(getListExecutionHistoryUrl(), {
          headers: { ...testData.COMMON_HEADERS, ...noAccessCredentials.apiKeyHeader },
        });
        expect(response).toHaveStatusCode(403);
      }
    );
  }
);
