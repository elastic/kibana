/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { expect } from '@kbn/scout/api';
import type { RoleApiCredentials } from '@kbn/scout';
import { ID_MAX_LENGTH, MAX_DESCRIPTION_LENGTH, MAX_NAME_LENGTH } from '@kbn/alerting-v2-schemas';
import {
  ALERTING_V2_RULES_ALL_ROLE,
  ALERTING_V2_RULES_READ_ROLE,
  apiTest,
  buildCreateRuleData,
  getRuleUrl,
  NO_ACCESS_ROLE,
  testData,
} from '../fixtures';

apiTest.describe('Upsert rule API', { tag: testData.API_ENGINE_TAG }, () => {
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

  apiTest(
    'upsert: should return 201 and create the rule when the id does not exist',
    async ({ apiClient, apiServices }) => {
      const id = 'rule-to-create';
      const body = buildCreateRuleData({
        metadata: { name: 'created-via-upsert', description: 'created', tags: ['cpu'] },
      });
      const response = await apiClient.put(getRuleUrl(id), {
        headers: writerHeaders,
        body,
      });
      expect(response).toHaveStatusCode(201);
      expect(response.body.id).toBe(id);
      expect(response.body.metadata).toStrictEqual(body.metadata);
      expect(response.body.kind).toBe(body.kind);
      expect(response.body.schedule).toStrictEqual(body.schedule);
      expect(response.body.query).toStrictEqual(body.query);

      const persisted = await apiServices.alertingV2.rules.get(id);
      expect(persisted.id).toBe(id);
      expect(persisted.metadata.name).toBe('created-via-upsert');
      expect(persisted.version).toBe(1);
    }
  );

  apiTest(
    'upsert: should return 200 and replace the rule when the id exists',
    async ({ apiClient, apiServices }) => {
      const initialBody = buildCreateRuleData({
        metadata: { name: 'initial-name', description: 'initial', tags: ['cpu'] },
      });

      const created = await apiServices.alertingV2.rules.create(initialBody);

      const replacementBody = buildCreateRuleData({
        metadata: { name: 'replaced-name', description: 'replaced', tags: ['memory'] },
      });
      const response = await apiClient.put(getRuleUrl(created.id), {
        headers: writerHeaders,
        body: replacementBody,
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body.id).toBe(created.id);
      expect(response.body.metadata).toStrictEqual(replacementBody.metadata);
      expect(response.body.schedule).toStrictEqual(replacementBody.schedule);
      expect(response.body.query).toStrictEqual(replacementBody.query);
      // createdAt / createdBy / enabled are preserved across an upsert-replace.
      expect(response.body.created_at).toBe(created.created_at);
      expect(response.body.created_by).toStrictEqual(created.created_by);
      expect(response.body.enabled).toBe(created.enabled);
      // updatedAt is refreshed and version advances on every replace.
      expect(response.body.updated_at).not.toBe(created.updated_at);
      expect(response.body.version).toBe(created.version + 1);
    }
  );

  apiTest(
    'upsert: should preserve enabled=false on replace',
    async ({ apiClient, apiServices }) => {
      const created = await apiServices.alertingV2.rules.create(
        buildCreateRuleData({ metadata: { name: 'to-be-disabled' } })
      );
      const id = created.id;

      await apiServices.alertingV2.rules.bulkDisable({ ids: [id] });
      const stored = await apiServices.alertingV2.rules.get(id);
      expect(stored.enabled).toBe(false);

      const response = await apiClient.put(getRuleUrl(id), {
        headers: writerHeaders,
        body: buildCreateRuleData({ metadata: { name: 'replaced-while-disabled' } }),
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body.enabled).toBe(false);

      const reFetched = await apiServices.alertingV2.rules.get(id);
      expect(reFetched.enabled).toBe(false);
    }
  );

  apiTest(
    'upsert: should reject a reason template that does not parse and keep the stored rule',
    async ({ apiClient, apiServices }) => {
      const created = await apiServices.alertingV2.rules.create(
        buildCreateRuleData({
          metadata: { name: 'rule-with-reason' },
          reason: { template: 'CPU on {{ data.host.name }}' },
        })
      );

      const response = await apiClient.put(getRuleUrl(created.id), {
        headers: writerHeaders,
        body: buildCreateRuleData({
          metadata: { name: 'replaced-with-invalid-reason' },
          reason: { template: '{% bogus %}' },
        }),
      });
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('INVALID_REASON_TEMPLATE');
      expect(response.body.details).toStrictEqual({ field: 'reason.template' });

      const stored = await apiServices.alertingV2.rules.get(created.id);
      expect(stored.metadata.name).toBe('rule-with-reason');
      expect(stored.reason).toStrictEqual({ template: 'CPU on {{ data.host.name }}' });
    }
  );

  apiTest(
    'upsert: should reject a reason template that does not parse when creating the rule',
    async ({ apiClient }) => {
      const id = `rule-invalid-reason-${randomUUID()}`;
      const response = await apiClient.put(getRuleUrl(id), {
        headers: writerHeaders,
        body: buildCreateRuleData({
          metadata: { name: 'created-with-invalid-reason' },
          reason: { template: '{% bogus %}' },
        }),
      });
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('INVALID_REASON_TEMPLATE');

      const getResponse = await apiClient.get(getRuleUrl(id), { headers: writerHeaders });
      expect(getResponse).toHaveStatusCode(404);
      expect(getResponse.body.code).toBe('RULE_NOT_FOUND');
    }
  );

  apiTest(
    'upsert: should create an enabled rule when the body omits enabled',
    async ({ apiClient, apiServices }) => {
      const id = `rule-created-enabled-by-default-${randomUUID()}`;
      const response = await apiClient.put(getRuleUrl(id), {
        headers: writerHeaders,
        body: buildCreateRuleData({ metadata: { name: 'created-enabled-by-default' } }),
      });
      expect(response).toHaveStatusCode(201);
      expect(response.body.enabled).toBe(true);

      const persisted = await apiServices.alertingV2.rules.get(id);
      expect(persisted.enabled).toBe(true);
    }
  );

  apiTest(
    'upsert: should create a disabled rule when the body sets enabled=false',
    async ({ apiClient, apiServices }) => {
      const id = `rule-created-disabled-${randomUUID()}`;
      const response = await apiClient.put(getRuleUrl(id), {
        headers: writerHeaders,
        body: {
          ...buildCreateRuleData({ metadata: { name: 'created-disabled' } }),
          enabled: false,
        },
      });
      expect(response).toHaveStatusCode(201);
      expect(response.body.enabled).toBe(false);

      const persisted = await apiServices.alertingV2.rules.get(id);
      expect(persisted.enabled).toBe(false);
    }
  );

  apiTest(
    'upsert: should enable a disabled rule when the replace body sets enabled=true',
    async ({ apiClient, apiServices }) => {
      const created = await apiServices.alertingV2.rules.create(
        buildCreateRuleData({ metadata: { name: 'to-be-enabled' } })
      );
      const id = created.id;

      await apiServices.alertingV2.rules.bulkDisable({ ids: [id] });
      expect((await apiServices.alertingV2.rules.get(id)).enabled).toBe(false);

      const response = await apiClient.put(getRuleUrl(id), {
        headers: writerHeaders,
        body: {
          ...buildCreateRuleData({ metadata: { name: 'now-enabled' } }),
          enabled: true,
        },
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body.enabled).toBe(true);

      const reFetched = await apiServices.alertingV2.rules.get(id);
      expect(reFetched.enabled).toBe(true);
    }
  );

  apiTest(
    'upsert: should disable an enabled rule when the replace body sets enabled=false',
    async ({ apiClient, apiServices }) => {
      const created = await apiServices.alertingV2.rules.create(
        buildCreateRuleData({ metadata: { name: 'to-be-disabled-via-put' } })
      );
      const id = created.id;
      expect(created.enabled).toBe(true);

      const response = await apiClient.put(getRuleUrl(id), {
        headers: writerHeaders,
        body: {
          ...buildCreateRuleData({ metadata: { name: 'now-disabled' } }),
          enabled: false,
        },
      });
      expect(response).toHaveStatusCode(200);
      expect(response.body.enabled).toBe(false);

      const reFetched = await apiServices.alertingV2.rules.get(id);
      expect(reFetched.enabled).toBe(false);
    }
  );

  apiTest(
    'upsert: should return 409 when attempting to change an immutable field (kind)',
    async ({ apiClient, apiServices }) => {
      const created = await apiServices.alertingV2.rules.create(
        buildCreateRuleData({ kind: 'alert', metadata: { name: 'alert-rule' } })
      );

      const id = created.id;

      const response = await apiClient.put(getRuleUrl(id), {
        headers: writerHeaders,
        body: buildCreateRuleData({
          kind: 'signal',
          state_transition: undefined,
          recovery: undefined,
          no_data: undefined,
          query: { base: 'FROM logs-* | LIMIT 10' },
          metadata: { name: 'alert-rule' },
        }),
      });
      expect(response).toHaveStatusCode(409);
      expect(response.body.code).toBe('IMMUTABLE_FIELDS_CHANGED');
      // Verify the rule was not modified.
      const stored = await apiServices.alertingV2.rules.get(id);
      expect(stored.kind).toBe(created.kind);
    }
  );

  apiTest(
    'builder: should reject an unregistered builder type when replacing an existing rule',
    async ({ apiClient, apiServices }) => {
      const created = await apiServices.alertingV2.rules.create(
        buildCreateRuleData({ metadata: { name: 'upsert-builder-rule' } })
      );

      const response = await apiClient.put(getRuleUrl(created.id), {
        headers: writerHeaders,
        body: buildCreateRuleData({
          metadata: { name: 'upsert-builder-rule', builder: { type: 'not-a-builder' } },
        }),
      });
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BUILDER_TYPE_UNKNOWN');
      expect(response.body.details).toStrictEqual({ builder_type: 'not-a-builder' });

      const stored = await apiServices.alertingV2.rules.get(created.id);
      expect(stored.metadata.builder).toBeUndefined();
    }
  );

  apiTest(
    'validation: should reject ids longer than ID_MAX_LENGTH with a 400',
    async ({ apiClient }) => {
      const tooLongId = 'a'.repeat(ID_MAX_LENGTH + 1);
      const response = await apiClient.put(getRuleUrl(tooLongId), {
        headers: writerHeaders,
        body: buildCreateRuleData(),
      });
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    }
  );

  apiTest('validation: should reject body with missing metadata.name', async ({ apiClient }) => {
    const body = buildCreateRuleData();
    const invalidBody = { ...body, metadata: { description: 'no name here' } };
    const response = await apiClient.put(getRuleUrl('any-id'), {
      headers: writerHeaders,
      body: invalidBody,
    });
    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest('validation: should reject body with missing metadata', async ({ apiClient }) => {
    const { metadata: _metadata, ...rest } = buildCreateRuleData();
    const response = await apiClient.put(getRuleUrl('any-id'), {
      headers: writerHeaders,
      body: rest,
    });
    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest('validation: should reject body with empty metadata.name', async ({ apiClient }) => {
    const response = await apiClient.put(getRuleUrl('any-id'), {
      headers: writerHeaders,
      body: buildCreateRuleData({ metadata: { name: '' } }),
    });
    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest(
    'validation: should reject body when metadata.name exceeds MAX_NAME_LENGTH',
    async ({ apiClient }) => {
      const response = await apiClient.put(getRuleUrl('any-id'), {
        headers: writerHeaders,
        body: buildCreateRuleData({ metadata: { name: 'a'.repeat(MAX_NAME_LENGTH + 1) } }),
      });
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    }
  );

  apiTest(
    'validation: should reject body with unknown metadata keys (strict schema)',
    async ({ apiClient }) => {
      const body = buildCreateRuleData();
      const invalidBody = {
        ...body,
        metadata: { ...body.metadata, unknownField: 'nope' },
      };
      const response = await apiClient.put(getRuleUrl('any-id'), {
        headers: writerHeaders,
        body: invalidBody,
      });
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    }
  );

  apiTest(
    'validation: should reject body with unknown top-level keys (strict schema)',
    async ({ apiClient }) => {
      const response = await apiClient.put(getRuleUrl('any-id'), {
        headers: writerHeaders,
        body: { ...buildCreateRuleData(), unknownField: 'nope' },
      });
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    }
  );

  apiTest(
    'validation: should reject body when metadata.description exceeds MAX_DESCRIPTION_LENGTH',
    async ({ apiClient }) => {
      const response = await apiClient.put(getRuleUrl('any-id'), {
        headers: writerHeaders,
        body: buildCreateRuleData({
          metadata: {
            name: 'long-description',
            description: 'a'.repeat(MAX_DESCRIPTION_LENGTH + 1),
          },
        }),
      });
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    }
  );

  apiTest(
    'validation: should reject body when schedule.every is below the minimum interval',
    async ({ apiClient }) => {
      const response = await apiClient.put(getRuleUrl('any-id'), {
        headers: writerHeaders,
        body: buildCreateRuleData({ schedule: { every: '1s' } }),
      });
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    }
  );

  apiTest('validation: should reject body with an empty query.base', async ({ apiClient }) => {
    const response = await apiClient.put(getRuleUrl('any-id'), {
      headers: writerHeaders,
      body: buildCreateRuleData({
        query: { base: '' },
      }),
    });
    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest(
    'validation: should reject a recovering delay when recovery never happens',
    async ({ apiClient }) => {
      const response = await apiClient.put(getRuleUrl('any-id'), {
        headers: writerHeaders,
        body: buildCreateRuleData({
          metadata: { name: 'upsert-inert-recovery-delay' },
          recovery: { strategy: 'manual' },
          state_transition: { pending: { count: 0 }, recovering: { count: 2 } },
        }),
      });
      expect(response).toHaveStatusCode(400);
      expect(response.body.code).toBe('BAD_REQUEST');
    }
  );

  apiTest(
    'authorization: should return 201 for a user with full alerting_v2 privileges',
    async ({ apiClient }) => {
      const response = await apiClient.put(getRuleUrl('writer-can-upsert'), {
        headers: writerHeaders,
        body: buildCreateRuleData({ metadata: { name: 'writer-can-upsert' } }),
      });
      expect(response).toHaveStatusCode(201);
      expect(response.body.id).toBe('writer-can-upsert');
    }
  );

  apiTest(
    'authorization: should return 403 for a user with read-only alerting_v2 privileges',
    async ({ apiClient, apiServices, requestAuth }) => {
      const readerCredentials = await requestAuth.getApiKeyForCustomRole(
        ALERTING_V2_RULES_READ_ROLE
      );
      const id = 'reader-cannot-upsert';
      const response = await apiClient.put(getRuleUrl(id), {
        headers: { ...testData.COMMON_HEADERS, ...readerCredentials.apiKeyHeader },
        body: buildCreateRuleData({ metadata: { name: 'attempted' } }),
      });
      expect(response).toHaveStatusCode(403);
      // Verify no rule was created.
      const remaining = await apiServices.alertingV2.rules.find({ per_page: 100 });
      expect(remaining.items.map((rule) => rule.id)).not.toContain(id);
    }
  );

  apiTest(
    'authorization: should return 403 for a user without alerting_v2 privileges',
    async ({ apiClient, apiServices, requestAuth }) => {
      const noAccessCredentials = await requestAuth.getApiKeyForCustomRole(NO_ACCESS_ROLE);
      const id = 'noaccess-cannot-upsert';
      const response = await apiClient.put(getRuleUrl(id), {
        headers: { ...testData.COMMON_HEADERS, ...noAccessCredentials.apiKeyHeader },
        body: buildCreateRuleData({ metadata: { name: 'attempted' } }),
      });
      expect(response).toHaveStatusCode(403);
      const remaining = await apiServices.alertingV2.rules.find({ per_page: 100 });
      expect(remaining.items.map((rule) => rule.id)).not.toContain(id);
    }
  );

  apiTest(
    'upsert: replace does not merge nested query or metadata leaves',
    async ({ apiClient, apiServices }) => {
      const created = await apiServices.alertingV2.rules.create(
        buildCreateRuleData({
          metadata: { name: 'replace-me', description: 'original', tags: ['cpu'] },
          query: {
            base: 'FROM logs-* | STATS count = COUNT(*) BY host.name',
            breach: { segment: 'WHERE count >= 10' },
          },
        })
      );

      const response = await apiClient.put(getRuleUrl(created.id), {
        headers: writerHeaders,
        body: buildCreateRuleData({
          metadata: { name: 'replaced' },
          query: { base: 'FROM logs-* | LIMIT 10' },
        }),
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body.metadata).toStrictEqual({ name: 'replaced' });
      expect(response.body.query).toStrictEqual({ base: 'FROM logs-* | LIMIT 10' });
    }
  );
});
