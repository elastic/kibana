/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import type { RoleApiCredentials } from '@kbn/scout';
import { MAX_BULK_ITEMS } from '@kbn/alerting-v2-schemas';
import {
  ALERTING_V2_RULES_ALL_ROLE,
  ALERTING_V2_RULES_READ_ROLE,
  apiTest,
  buildCreateRuleData,
  NO_ACCESS_ROLE,
  testData,
} from '../fixtures';

const BULK_CREATE_URL = `${testData.RULE_API_PATH}/_bulk_create`;

apiTest.describe('Bulk create rules API', { tag: testData.API_ENGINE_TAG }, () => {
  let writerCredentials: RoleApiCredentials;
  let writerHeaders: Record<string, string>;

  apiTest.beforeAll(async ({ requestAuth }) => {
    writerCredentials = await requestAuth.getApiKeyForCustomRole(ALERTING_V2_RULES_ALL_ROLE);
    writerHeaders = { ...testData.COMMON_HEADERS, ...writerCredentials.apiKeyHeader };
  });

  apiTest.beforeEach(async ({ apiServices }) => {
    await apiServices.alertingV2.rules.cleanUp();
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.alertingV2.rules.cleanUp();
  });

  apiTest('create: should create two rules', async ({ apiClient, apiServices }) => {
    const response = await apiClient.post(BULK_CREATE_URL, {
      headers: writerHeaders,
      body: {
        items: [
          buildCreateRuleData({ metadata: { name: 'bulk-a' } }),
          buildCreateRuleData({ metadata: { name: 'bulk-b' } }),
        ],
      },
    });
    expect(response).toHaveStatusCode(200);
    expect(response.body.errors).toStrictEqual([]);
    expect(response.body.items).toHaveLength(2);

    const stored = await apiServices.alertingV2.rules.find({ per_page: 100 });
    expect(stored.items).toHaveLength(2);
  });

  apiTest('create: items default to enabled unless enabled=false', async ({ apiClient }) => {
    const response = await apiClient.post(BULK_CREATE_URL, {
      headers: writerHeaders,
      body: {
        items: [
          buildCreateRuleData({ metadata: { name: 'bulk-default' } }),
          { ...buildCreateRuleData({ metadata: { name: 'bulk-off' } }), enabled: false },
        ],
      },
    });
    expect(response).toHaveStatusCode(200);
    expect(response.body.errors).toStrictEqual([]);

    const enabledByName = Object.fromEntries(
      response.body.items.map((rule: { metadata: { name: string }; enabled: boolean }) => [
        rule.metadata.name,
        rule.enabled,
      ])
    );
    expect(enabledByName).toStrictEqual({ 'bulk-default': true, 'bulk-off': false });
  });

  apiTest(
    'validation: rejects a non-boolean enabled, like single create',
    async ({ apiClient }) => {
      const response = await apiClient.post(BULK_CREATE_URL, {
        headers: writerHeaders,
        body: {
          items: [{ ...buildCreateRuleData({ metadata: { name: 'bad-enabled' } }), enabled: 'no' }],
        },
      });
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    }
  );

  apiTest(
    'create: should report RULE_ALREADY_EXISTS for colliding ids and still create the rest',
    async ({ apiClient, apiServices }) => {
      await apiServices.alertingV2.rules.upsert(
        'existing-bulk-id',
        buildCreateRuleData({ metadata: { name: 'already-there' } })
      );

      const response = await apiClient.post(BULK_CREATE_URL, {
        headers: writerHeaders,
        body: {
          items: [
            {
              ...buildCreateRuleData({ metadata: { name: 'collision' } }),
              id: 'existing-bulk-id',
              enabled: false,
            },
            buildCreateRuleData({ metadata: { name: 'fresh-rule' } }),
          ],
        },
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body.items).toHaveLength(1);
      expect(response.body.items[0].metadata.name).toBe('fresh-rule');
      expect(response.body.errors).toHaveLength(1);
      expect(response.body.errors[0]).toMatchObject({
        id: 'existing-bulk-id',
        error: { code: 'RULE_ALREADY_EXISTS' },
      });
    }
  );

  apiTest(
    'create: should report BUILDER_TYPE_UNKNOWN per item under 200 and still create the rest',
    async ({ apiClient }) => {
      const response = await apiClient.post(BULK_CREATE_URL, {
        headers: writerHeaders,
        body: {
          items: [
            {
              ...buildCreateRuleData({
                metadata: { name: 'unknown-builder', builder: { type: 'not-a-builder' } },
              }),
              id: 'bulk-unknown-builder',
            },
            buildCreateRuleData({
              metadata: { name: 'known-builder', builder: { type: 'threshold' } },
            }),
          ],
        },
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body.items).toHaveLength(1);
      expect(response.body.items[0].metadata.name).toBe('known-builder');
      expect(response.body.errors).toHaveLength(1);
      expect(response.body.errors[0]).toMatchObject({
        id: 'bulk-unknown-builder',
        error: { code: 'BUILDER_TYPE_UNKNOWN' },
      });
    }
  );

  apiTest(
    'create: should report INVALID_REASON_TEMPLATE per item under 200 and still create the rest',
    async ({ apiClient }) => {
      const response = await apiClient.post(BULK_CREATE_URL, {
        headers: writerHeaders,
        body: {
          items: [
            {
              ...buildCreateRuleData({
                metadata: { name: 'invalid-reason' },
                reason: { template: 'CPU {{ data.host.name | nope }}' },
              }),
              id: 'bulk-invalid-reason',
            },
            buildCreateRuleData({
              metadata: { name: 'valid-reason' },
              reason: { template: 'CPU on {{ data.host.name }}' },
            }),
          ],
        },
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body.items).toHaveLength(1);
      expect(response.body.items[0].metadata.name).toBe('valid-reason');
      expect(response.body.errors).toHaveLength(1);
      expect(response.body.errors[0]).toMatchObject({
        id: 'bulk-invalid-reason',
        error: { code: 'INVALID_REASON_TEMPLATE', details: { field: 'reason.template' } },
      });
    }
  );

  apiTest('validation: should reject an empty items array', async ({ apiClient }) => {
    const response = await apiClient.post(BULK_CREATE_URL, {
      headers: writerHeaders,
      body: { items: [] },
    });
    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest('validation: should reject unknown keys in the body', async ({ apiClient }) => {
    const response = await apiClient.post(BULK_CREATE_URL, {
      headers: writerHeaders,
      body: {
        items: [buildCreateRuleData({ metadata: { name: 'unknown-key' } })],
        unknown: 'value',
      },
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest('validation: should reject a body with no items field', async ({ apiClient }) => {
    const response = await apiClient.post(BULK_CREATE_URL, {
      headers: writerHeaders,
      body: {},
    });
    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest('validation: should reject arrays longer than MAX_BULK_ITEMS', async ({ apiClient }) => {
    const items = Array.from({ length: MAX_BULK_ITEMS + 1 }, (_, i) =>
      buildCreateRuleData({ metadata: { name: `rule-${i}` } })
    );
    const response = await apiClient.post(BULK_CREATE_URL, {
      headers: writerHeaders,
      body: { items },
    });
    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest(
    'authorization: should return 200 for a user with full alerting_v2 privileges',
    async ({ apiClient }) => {
      const response = await apiClient.post(BULK_CREATE_URL, {
        headers: writerHeaders,
        body: {
          items: [buildCreateRuleData({ metadata: { name: 'writer-can-bulk-create' } })],
        },
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body.items).toHaveLength(1);
    }
  );

  apiTest(
    'authorization: should return 403 for a user with read-only alerting_v2 privileges',
    async ({ apiClient, apiServices, requestAuth }) => {
      const readerCredentials = await requestAuth.getApiKeyForCustomRole(
        ALERTING_V2_RULES_READ_ROLE
      );
      const response = await apiClient.post(BULK_CREATE_URL, {
        headers: { ...testData.COMMON_HEADERS, ...readerCredentials.apiKeyHeader },
        body: {
          items: [buildCreateRuleData({ metadata: { name: 'reader-cannot-bulk-create' } })],
        },
      });
      expect(response).toHaveStatusCode(403);
      const remaining = await apiServices.alertingV2.rules.find({ per_page: 100 });
      expect(remaining.items).toHaveLength(0);
    }
  );

  apiTest(
    'authorization: should return 403 for a user without alerting_v2 privileges',
    async ({ apiClient, apiServices, requestAuth }) => {
      const noAccessCredentials = await requestAuth.getApiKeyForCustomRole(NO_ACCESS_ROLE);
      const response = await apiClient.post(BULK_CREATE_URL, {
        headers: { ...testData.COMMON_HEADERS, ...noAccessCredentials.apiKeyHeader },
        body: {
          items: [buildCreateRuleData({ metadata: { name: 'noaccess-cannot-bulk-create' } })],
        },
      });
      expect(response).toHaveStatusCode(403);
      const remaining = await apiServices.alertingV2.rules.find({ per_page: 100 });
      expect(remaining.items).toHaveLength(0);
    }
  );
});
