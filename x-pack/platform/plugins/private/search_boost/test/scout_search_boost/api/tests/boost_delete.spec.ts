/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture, EsClient, SamlAuth } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import type {
  GetBoostProfilesResponse,
  GetBoostRulesResponse,
  GetProfileDeletedRulesResponse,
  GetRuleFallbacksResponse,
} from '../../../../common/types';
import { isManagedProfile } from '../../../../common/profiles';
import { isDefaultRule } from '../../../../common/rules';
import { getBoostTestData } from '../../common/boost_test_data';
import { SEARCH_BOOST_MANAGE_ROLE, SEARCH_BOOST_READ_ROLE } from '../../common/roles';
import {
  COMMON_HEADERS,
  PROFILES_PATH,
  RULES_PATH,
  apiTest,
  getProfileDeletedRulesPath,
  getProfilePath,
  getRuleFallbacksPath,
  getRulePath,
} from '../fixtures';

// Each run has its own names, so runs sharing a server don't delete each other's data.
const testData = getBoostTestData(`scout-api-delete-${Date.now().toString(36)}`);

// The custom rules that use the indices profile, which deleting it also deletes.
const INDICES_PROFILE_RULES = [
  testData.patternRule,
  testData.exactRule,
  testData.priorityExactRule,
  testData.priorityWildcardRule,
];

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

// The internal routes are called with the session cookie the UI uses. Scout signs a worker in as
// one custom role at a time, so each test uses a single role and checks the result in Elasticsearch.
const getHeaders = async (
  samlAuth: SamlAuth,
  role: Parameters<SamlAuth['asInteractiveUser']>[0]
) => {
  const { cookieHeader } = await samlAuth.asInteractiveUser(role);
  return { ...COMMON_HEADERS, ...cookieHeader };
};

const getStoredNames = async (esClient: EsClient, path: '/_boost/rule' | '/_boost/profile') =>
  Object.keys(await esClient.transport.request<Record<string, unknown>>({ method: 'GET', path }));

const getRules = async (apiClient: ApiClientFixture, headers: Record<string, string>) => {
  const response = await apiClient.get(RULES_PATH, { headers, responseType: 'json' });
  return (response.body as GetBoostRulesResponse).rules;
};

apiTest.describe('Search boost delete API', { tag: ['@local-serverless-vectordb'] }, () => {
  // Each test deletes some of the data, so each starts from all of it.
  apiTest.beforeEach(async ({ esClient }) => {
    await testData.setUp(esClient);
  });

  apiTest.afterAll(async ({ esClient }) => {
    await testData.tearDown(esClient);
  });

  apiTest(
    'lists what a rule applies to with the rule each falls back to',
    async ({ apiClient, samlAuth }) => {
      const headers = await getHeaders(samlAuth, SEARCH_BOOST_READ_ROLE);

      const response = await apiClient.get(getRuleFallbacksPath(testData.exactRule), {
        headers,
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect((response.body as GetRuleFallbacksResponse).fallbacks).toStrictEqual([
        {
          name: testData.productsIndex,
          nextRuleName: testData.patternRule,
          nextProfileName: testData.indicesProfile,
        },
      ]);
    }
  );

  apiTest('deletes a rule', async ({ apiClient, samlAuth, esClient }) => {
    const headers = await getHeaders(samlAuth, SEARCH_BOOST_MANAGE_ROLE);

    const response = await apiClient.delete(getRulePath(testData.exactRule), { headers });

    expect(response).toHaveStatusCode(200);
    expect(await getStoredNames(esClient, '/_boost/rule')).not.toContain(testData.exactRule);
  });

  apiTest(
    'lists the rules that deleting a profile also deletes',
    async ({ apiClient, samlAuth }) => {
      const headers = await getHeaders(samlAuth, SEARCH_BOOST_READ_ROLE);
      const defaultRule = (await getRules(apiClient, headers)).find(
        (rule) => isDefaultRule(rule) && rule.type === 'indices'
      );

      const response = await apiClient.get(getProfileDeletedRulesPath(testData.indicesProfile), {
        headers,
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      const { rules } = response.body as GetProfileDeletedRulesResponse;
      expect(rules.map(({ name }) => name).sort()).toStrictEqual([...INDICES_PROFILE_RULES].sort());
      // The pattern rule goes too, so the products index falls back past it, to the default rule.
      expect(rules.find(({ name }) => name === testData.exactRule)?.fallbacks).toStrictEqual([
        {
          name: testData.productsIndex,
          nextRuleName: defaultRule?.name,
          nextProfileName: defaultRule?.boost_profile,
        },
      ]);
    }
  );

  apiTest(
    'deleting a profile also deletes its rules',
    async ({ apiClient, samlAuth, esClient }) => {
      const headers = await getHeaders(samlAuth, SEARCH_BOOST_MANAGE_ROLE);

      const response = await apiClient.delete(getProfilePath(testData.indicesProfile), {
        headers,
        body: { ruleNames: INDICES_PROFILE_RULES },
      });

      expect(response).toHaveStatusCode(200);
      const profileNames = await getStoredNames(esClient, '/_boost/profile');
      expect(profileNames).not.toContain(testData.indicesProfile);
      expect(profileNames).toContain(testData.dataStreamsProfile);
      const ruleNames = await getStoredNames(esClient, '/_boost/rule');
      INDICES_PROFILE_RULES.forEach((ruleName) => expect(ruleNames).not.toContain(ruleName));
      expect(ruleNames).toContain(testData.dataStreamsRule);
    }
  );

  apiTest(
    'rejects deleting a builtin profile or a default rule',
    async ({ apiClient, samlAuth }) => {
      const headers = await getHeaders(samlAuth, SEARCH_BOOST_MANAGE_ROLE);
      const profilesResponse = await apiClient.get(PROFILES_PATH, {
        headers,
        responseType: 'json',
      });
      const [builtinProfile] = (profilesResponse.body as GetBoostProfilesResponse).profiles
        .filter(isManagedProfile)
        .sort(byName);
      const [defaultRule] = (await getRules(apiClient, headers)).filter(isDefaultRule).sort(byName);

      const profileResponse = await apiClient.delete(getProfilePath(builtinProfile.name), {
        headers,
        body: { ruleNames: [] },
        responseType: 'json',
      });
      const ruleResponse = await apiClient.delete(getRulePath(defaultRule.name), {
        headers,
        responseType: 'json',
      });

      expect(profileResponse).toHaveStatusCode(400);
      expect(ruleResponse).toHaveStatusCode(400);
    }
  );

  apiTest(
    'responds 404 to deleting a rule or profile that does not exist',
    async ({ apiClient, samlAuth }) => {
      const headers = await getHeaders(samlAuth, SEARCH_BOOST_MANAGE_ROLE);

      const ruleResponse = await apiClient.delete(getRulePath(`${testData.namespace}-missing`), {
        headers,
      });
      const profileResponse = await apiClient.delete(
        getProfilePath(`${testData.namespace}-missing`),
        { headers, body: { ruleNames: [] } }
      );

      expect(ruleResponse).toHaveStatusCode(404);
      expect(profileResponse).toHaveStatusCode(404);
    }
  );

  apiTest(
    'responds 403 to a user who can only read, deleting nothing',
    async ({ apiClient, samlAuth, esClient }) => {
      const headers = await getHeaders(samlAuth, SEARCH_BOOST_READ_ROLE);

      const ruleResponse = await apiClient.delete(getRulePath(testData.exactRule), { headers });
      const profileResponse = await apiClient.delete(getProfilePath(testData.dataStreamsProfile), {
        headers,
        body: { ruleNames: [testData.dataStreamsRule] },
      });

      expect(ruleResponse).toHaveStatusCode(403);
      // The missing profile privilege stops the deletion before any of its rules is deleted.
      expect(profileResponse).toHaveStatusCode(403);
      const ruleNames = await getStoredNames(esClient, '/_boost/rule');
      expect(ruleNames).toContain(testData.exactRule);
      expect(ruleNames).toContain(testData.dataStreamsRule);
    }
  );
});
