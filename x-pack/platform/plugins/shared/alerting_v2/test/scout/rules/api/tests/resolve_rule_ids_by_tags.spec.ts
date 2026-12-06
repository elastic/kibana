/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import {
  ALERTING_V2_RULES_READ_ROLE,
  apiTest,
  buildCreateRuleData,
  NO_ACCESS_ROLE,
  testData,
} from '../fixtures';

const RESOLVE_URL = testData.INTERNAL_RULE_RESOLVE_IDS_BY_TAGS_API_PATH;
const OTHER_SPACE_ID = 'resolve-rule-ids-by-tags-space';
const OTHER_SPACE_RESOLVE_URL = `/s/${OTHER_SPACE_ID}${RESOLVE_URL}`;

apiTest.describe('Resolve rule ids by tags API', { tag: testData.API_ENGINE_TAG }, () => {
  let readerHeaders: Record<string, string>;
  let otherSpaceRuleId = '';
  const ruleIds: Record<string, string> = {};

  apiTest.beforeAll(async ({ requestAuth, apiServices }) => {
    const readerCredentials = await requestAuth.getApiKeyForCustomRole(ALERTING_V2_RULES_READ_ROLE);
    readerHeaders = { ...testData.COMMON_HEADERS, ...readerCredentials.apiKeyHeader };

    await apiServices.alertingV2.rules.cleanUp();
    await apiServices.spaces.delete(OTHER_SPACE_ID);
    await apiServices.spaces.create({ id: OTHER_SPACE_ID, name: OTHER_SPACE_ID });
    const otherSpaceRule = await apiServices.alertingV2.rules.create(
      buildCreateRuleData({ metadata: { name: 'other-space-prod', tags: ['prod'] } }),
      { spaceId: OTHER_SPACE_ID }
    );
    otherSpaceRuleId = otherSpaceRule.id;
    const rules = [
      { name: 'rule-prod', tags: ['prod'] },
      { name: 'rule-prod-payments', tags: ['prod', 'payments'] },
      { name: 'rule-production', tags: ['production'] },
      { name: 'rule-routing-only', routing_tags: ['prod'] },
    ];
    for (const metadata of rules) {
      const rule = await apiServices.alertingV2.rules.create(buildCreateRuleData({ metadata }));
      ruleIds[metadata.name] = rule.id;
    }
    await apiServices.alertingV2.rules.create(
      buildCreateRuleData({
        kind: 'signal',
        state_transition: undefined,
        recovery: undefined,
        no_data: undefined,
        metadata: { name: 'signal-prod', tags: ['prod'] },
      })
    );
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.alertingV2.rules.cleanUp();
    await apiServices.spaces.delete(OTHER_SPACE_ID);
  });

  apiTest(
    'tags: should return the ids of the alert rules with any of the tags',
    async ({ apiClient }) => {
      const response = await apiClient.post(RESOLVE_URL, {
        headers: readerHeaders,
        body: { tags: ['payments', 'production'] },
      });

      expect(response).toHaveStatusCode(200);
      expect([...response.body.ids].sort()).toStrictEqual(
        [ruleIds['rule-prod-payments'], ruleIds['rule-production']].sort()
      );
    }
  );

  apiTest(
    'tags: should match tags exactly and ignore routing tags and signal rules',
    async ({ apiClient }) => {
      const response = await apiClient.post(RESOLVE_URL, {
        headers: readerHeaders,
        body: { tags: ['prod'] },
      });

      expect(response).toHaveStatusCode(200);
      expect([...response.body.ids].sort()).toStrictEqual(
        [ruleIds['rule-prod'], ruleIds['rule-prod-payments']].sort()
      );
    }
  );

  apiTest(
    'spaces: should return only the ids of rules in the requested space',
    async ({ apiClient }) => {
      const otherSpaceResponse = await apiClient.post(OTHER_SPACE_RESOLVE_URL, {
        headers: readerHeaders,
        body: { tags: ['prod'] },
      });

      expect(otherSpaceResponse).toHaveStatusCode(200);
      expect(otherSpaceResponse.body.ids).toStrictEqual([otherSpaceRuleId]);

      const defaultSpaceResponse = await apiClient.post(RESOLVE_URL, {
        headers: readerHeaders,
        body: { tags: ['prod'] },
      });

      expect(defaultSpaceResponse).toHaveStatusCode(200);
      expect(defaultSpaceResponse.body.ids).not.toContain(otherSpaceRuleId);
    }
  );

  apiTest('tags: should return no ids when no rule has the tags', async ({ apiClient }) => {
    const response = await apiClient.post(RESOLVE_URL, {
      headers: readerHeaders,
      body: { tags: ['unknown-tag'] },
    });

    expect(response).toHaveStatusCode(200);
    expect(response.body.ids).toStrictEqual([]);
  });

  apiTest('validation: should return 400 for an empty tag list', async ({ apiClient }) => {
    const response = await apiClient.post(RESOLVE_URL, {
      headers: readerHeaders,
      body: { tags: [] },
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest('validation: should return 400 for unknown keys', async ({ apiClient }) => {
    const response = await apiClient.post(RESOLVE_URL, {
      headers: readerHeaders,
      body: { tags: ['prod'], kind: 'signal' },
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.code).toBe('BAD_REQUEST');
  });

  apiTest(
    'authorization: should return 403 for a user without alerting_v2 privileges',
    async ({ apiClient, requestAuth }) => {
      const noAccessCredentials = await requestAuth.getApiKeyForCustomRole(NO_ACCESS_ROLE);

      const response = await apiClient.post(RESOLVE_URL, {
        headers: { ...testData.COMMON_HEADERS, ...noAccessCredentials.apiKeyHeader },
        body: { tags: ['prod'] },
      });

      expect(response).toHaveStatusCode(403);
    }
  );
});
