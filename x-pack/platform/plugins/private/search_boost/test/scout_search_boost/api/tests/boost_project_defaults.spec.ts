/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { isDefaultRule } from '../../../../common/rules';
import type { BoostProfile, BoostRule } from '../../../../common/types';
import { getBoostTestData } from '../../common/boost_test_data';
import { SEARCH_BOOST_MANAGE_ROLE } from '../../common/roles';
import { COMMON_HEADERS, apiTest, getDefaultRuleProfilePath } from '../fixtures';

const testData = getBoostTestData('scout-api-defaults');

const getRule = async (esClient: EsClient, name: string): Promise<BoostRule> => {
  // The response keys each rule by its name.
  const rules = await esClient.transport.request<Record<string, BoostRule>>({
    method: 'GET',
    path: '/_boost/rule',
  });
  return rules[name];
};

/** The default rule for indices. Elasticsearch names it, so the test doesn't assume a name. */
const getIndicesDefaultRule = async (esClient: EsClient): Promise<BoostRule> => {
  // Both responses key each profile or rule by its name.
  const [profiles, rules] = await Promise.all([
    esClient.transport.request<Record<string, Pick<BoostProfile, 'type'>>>({
      method: 'GET',
      path: '/_boost/profile',
    }),
    esClient.transport.request<Record<string, BoostRule>>({ method: 'GET', path: '/_boost/rule' }),
  ]);
  const defaultRule = Object.values(rules).find(
    (rule) => isDefaultRule(rule) && profiles[rule.boost_profile]?.type === 'indices'
  );
  if (!defaultRule) {
    throw new Error('Elasticsearch returned no default rule for indices');
  }
  return defaultRule;
};

apiTest.describe('Search boost project defaults', { tag: ['@local-serverless-vectordb'] }, () => {
  let manageHeaders: Record<string, string>;
  // Elasticsearch picks a default's profile from the project's settings, so the suite restores it.
  let originalRule: BoostRule;
  let defaultRuleName: string;

  apiTest.beforeAll(async ({ esClient, samlAuth }) => {
    await testData.setUp(esClient);
    originalRule = await getIndicesDefaultRule(esClient);
    defaultRuleName = originalRule.name;
    const { cookieHeader } = await samlAuth.asInteractiveUser(SEARCH_BOOST_MANAGE_ROLE);
    manageHeaders = { ...COMMON_HEADERS, ...cookieHeader };
  });

  apiTest.afterAll(async ({ esClient }) => {
    const { index_pattern: indexPattern, boost_profile: profileName, priority } = originalRule;
    await esClient.transport.request({
      method: 'PUT',
      path: `/_boost/rule/${defaultRuleName}`,
      body: { index_pattern: indexPattern, boost_profile: profileName, priority },
    });
    await testData.tearDown(esClient);
  });

  apiTest(
    "changes a default rule's profile, sending the rest back unchanged",
    async ({ apiClient, esClient }) => {
      const response = await apiClient.put(getDefaultRuleProfilePath(defaultRuleName), {
        headers: manageHeaders,
        body: { boost_profile: testData.indicesProfile },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual({ name: defaultRuleName });
      expect(await getRule(esClient, defaultRuleName)).toStrictEqual({
        ...originalRule,
        boost_profile: testData.indicesProfile,
      });
    }
  );

  apiTest('changes only default rules', async ({ apiClient }) => {
    const changeProfile = (name: string) =>
      apiClient.put(getDefaultRuleProfilePath(name), {
        headers: manageHeaders,
        body: { boost_profile: testData.indicesProfile },
        responseType: 'json',
      });

    const missingName = `${testData.namespace}-missing`;
    const missing = await changeProfile(missingName);
    expect(missing).toHaveStatusCode(404);
    expect(missing.body.message).toBe(`Boost rule [${missingName}] not found`);

    const custom = await changeProfile(testData.patternRule);
    expect(custom).toHaveStatusCode(400);
    expect(custom.body.message).toBe(`Boost rule [${testData.patternRule}] is not a default rule`);
  });

  apiTest('passes on what Elasticsearch rejects', async ({ apiClient }) => {
    // A default rule for indices can't take a data streams profile.
    const response = await apiClient.put(getDefaultRuleProfilePath(defaultRuleName), {
      headers: manageHeaders,
      body: { boost_profile: testData.dataStreamsProfile },
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(400);
  });

  apiTest('responds 403 to a viewer', async ({ apiClient, esClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
    const before = await getRule(esClient, defaultRuleName);

    const response = await apiClient.put(getDefaultRuleProfilePath(defaultRuleName), {
      headers: { ...COMMON_HEADERS, ...cookieHeader },
      body: { boost_profile: originalRule.boost_profile },
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(403);
    expect(await getRule(esClient, defaultRuleName)).toStrictEqual(before);
  });
});
