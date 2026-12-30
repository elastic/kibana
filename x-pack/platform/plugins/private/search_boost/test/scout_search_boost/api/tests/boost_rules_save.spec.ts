/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import type { BoostRule, GetBoostRulesResponse } from '../../../../common/types';
import { deleteBoostItems, getBoostTestData } from '../../common/boost_test_data';
import { getDefaultRule, getEsRejectionReason } from '../../common/elasticsearch';
import { SEARCH_BOOST_MANAGE_ROLE } from '../../common/roles';
import { COMMON_HEADERS, RULES_PATH, apiTest, getRulePath } from '../fixtures';

const testData = getBoostTestData('scout-api-rules');

const createdRuleName = `${testData.namespace}-created`;
const tiedRuleName = `${testData.namespace}-tied`;

apiTest.describe('Search boost rule saving', { tag: ['@local-serverless-vectordb'] }, () => {
  let manageHeaders: Record<string, string>;

  apiTest.beforeAll(async ({ esClient, samlAuth }) => {
    await testData.setUp(esClient);
    const { cookieHeader } = await samlAuth.asInteractiveUser(SEARCH_BOOST_MANAGE_ROLE);
    manageHeaders = { ...COMMON_HEADERS, ...cookieHeader };
  });

  apiTest.afterAll(async ({ esClient }) => {
    await deleteBoostItems(esClient, { rules: [createdRuleName, tiedRuleName] });
    await testData.tearDown(esClient);
  });

  apiTest('creates and edits a rule', async ({ apiClient }) => {
    const created = await apiClient.post(RULES_PATH, {
      headers: manageHeaders,
      body: {
        name: createdRuleName,
        index_pattern: testData.reviewsIndex,
        boost_profile: testData.indicesProfile,
        priority: 3,
      },
      responseType: 'json',
    });
    expect(created).toHaveStatusCode(200);
    expect(created.body).toStrictEqual({ name: createdRuleName });

    const edited = await apiClient.put(getRulePath(createdRuleName), {
      headers: manageHeaders,
      body: {
        index_pattern: testData.reviewsIndex,
        boost_profile: testData.indicesProfile,
        priority: 7,
      },
      responseType: 'json',
    });
    expect(edited).toHaveStatusCode(200);

    const listed = await apiClient.get(RULES_PATH, {
      headers: manageHeaders,
      responseType: 'json',
    });
    const rule = (listed.body as GetBoostRulesResponse).rules.find(
      ({ name }) => name === createdRuleName
    );
    expect(rule).toMatchObject({ priority: 7, type: 'indices' });
    // The exact name outranks the pattern rule on the index.
    expect(rule?.matches.map(({ name }) => name)).toStrictEqual([testData.reviewsIndex]);
  });

  apiTest('rejects a name already in use with a conflict', async ({ apiClient }) => {
    const response = await apiClient.post(RULES_PATH, {
      headers: manageHeaders,
      body: {
        name: testData.patternRule,
        index_pattern: `${testData.namespace}-other-*`,
        boost_profile: testData.indicesProfile,
        priority: 1,
      },
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(409);
    expect(response.body.attributes).toStrictEqual({ code: 'name_in_use' });
  });

  apiTest('names the rule that a new rule ties with', async ({ apiClient }) => {
    // Same kind of pattern on the same indices, at the same priority as the pattern rule.
    const response = await apiClient.post(RULES_PATH, {
      headers: manageHeaders,
      body: {
        name: tiedRuleName,
        index_pattern: `${testData.namespace}-boost-*`,
        boost_profile: testData.indicesProfile,
        priority: 0,
      },
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(400);
    expect(response.body.attributes).toStrictEqual({
      code: 'priority_tie',
      tiedRuleName: testData.patternRule,
    });
  });

  apiTest('rejects invalid input', async ({ apiClient }) => {
    const valid = {
      name: `${testData.namespace}-invalid`,
      index_pattern: `${testData.namespace}-invalid-*`,
      boost_profile: testData.indicesProfile,
      priority: 1,
    };
    for (const body of [
      { ...valid, name: 'Not Lowercase' },
      { ...valid, index_pattern: 'logs-*,metrics-*' },
      { ...valid, index_pattern: '' },
      { ...valid, priority: -1 },
      { ...valid, priority: 1.5 },
      { ...valid, boost_profile: undefined },
    ]) {
      const response = await apiClient.post(RULES_PATH, {
        headers: manageHeaders,
        body,
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(400);
    }
  });

  apiTest('rejects an edit of a rule that does not exist', async ({ apiClient }) => {
    const name = `${testData.namespace}-missing`;
    const response = await apiClient.put(getRulePath(name), {
      headers: manageHeaders,
      body: {
        index_pattern: `${testData.namespace}-missing-*`,
        boost_profile: testData.indicesProfile,
        priority: 1,
      },
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(404);
    expect(response.body.message).toBe(`Boost rule [${name}] not found`);

    const listed = await apiClient.get(RULES_PATH, {
      headers: manageHeaders,
      responseType: 'json',
    });
    expect(
      (listed.body as GetBoostRulesResponse).rules.map(({ name: ruleName }) => ruleName)
    ).not.toContain(name);
  });

  apiTest('passes on what Elasticsearch rejects', async ({ apiClient, esClient }) => {
    const rulePath = `/_boost/rule/${testData.patternRule}`;
    const unknownProfileBody = {
      index_pattern: `${testData.namespace}-boost-*`,
      boost_profile: `${testData.namespace}-missing`,
      priority: 0,
    };
    const unknownProfile = await apiClient.put(getRulePath(testData.patternRule), {
      headers: manageHeaders,
      body: unknownProfileBody,
      responseType: 'json',
    });
    expect(unknownProfile).toHaveStatusCode(400);
    expect(unknownProfile.body.message).toBe(
      await getEsRejectionReason(esClient, {
        method: 'PUT',
        path: rulePath,
        body: unknownProfileBody,
      })
    );

    const typeChangeBody = {
      index_pattern: `${testData.namespace}-boost-*`,
      boost_profile: testData.dataStreamsProfile,
      priority: 0,
    };
    const typeChange = await apiClient.put(getRulePath(testData.patternRule), {
      headers: manageHeaders,
      body: typeChangeBody,
      responseType: 'json',
    });
    expect(typeChange).toHaveStatusCode(400);
    expect(typeChange.body.message).toBe(
      await getEsRejectionReason(esClient, { method: 'PUT', path: rulePath, body: typeChangeBody })
    );

    // A default rule only takes another profile. A priority no rule has can't be a tie.
    const defaultRule = await getDefaultRule(esClient, 'indices');
    const rules = await esClient.transport.request<Record<string, BoostRule>>({
      method: 'GET',
      path: '/_boost/rule',
    });
    const builtinBody = {
      index_pattern: defaultRule.index_pattern,
      boost_profile: defaultRule.boost_profile,
      priority: Math.max(...Object.values(rules).map(({ priority }) => priority)) + 1,
    };
    const builtin = await apiClient.put(getRulePath(defaultRule.name), {
      headers: manageHeaders,
      body: builtinBody,
      responseType: 'json',
    });
    expect(builtin).toHaveStatusCode(400);
    expect(builtin.body.message).toBe(
      await getEsRejectionReason(esClient, {
        method: 'PUT',
        path: `/_boost/rule/${defaultRule.name}`,
        body: builtinBody,
      })
    );
  });

  apiTest('responds 403 to a viewer', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
    const headers = { ...COMMON_HEADERS, ...cookieHeader };
    const settings = {
      index_pattern: `${testData.namespace}-boost-*`,
      boost_profile: testData.indicesProfile,
      priority: 0,
    };

    const created = await apiClient.post(RULES_PATH, {
      headers,
      body: { name: `${testData.namespace}-by-viewer`, ...settings, priority: 9 },
      responseType: 'json',
    });
    expect(created).toHaveStatusCode(403);

    const edited = await apiClient.put(getRulePath(testData.patternRule), {
      headers,
      body: settings,
      responseType: 'json',
    });
    expect(edited).toHaveStatusCode(403);
  });
});
