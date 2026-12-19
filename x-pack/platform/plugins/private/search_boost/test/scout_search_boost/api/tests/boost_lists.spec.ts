/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import type {
  BoostRuleListItem,
  GetBoostLimitsResponse,
  GetBoostProfilesResponse,
  GetBoostRulesResponse,
  GetBoostTargetsResponse,
} from '../../../../common/types';
import type { ValidBoosts } from '../../common/elasticsearch';
import { getBoostTestData, getIndicesSettings } from '../../common/boost_test_data';
import {
  getEsBoostLimits,
  getEsProfileFieldAccess,
  getValidBoosts,
} from '../../common/elasticsearch';
import {
  ONLY_READ_BOOST_PROFILES_ROLE,
  ONLY_READ_BOOST_RULES_ROLE,
  SEARCH_BOOST_READ_ROLE,
  SEARCH_BOOST_READ_WITHOUT_INDICES_ROLE,
} from '../../common/roles';
import {
  BOOST_LIMITS_PATH,
  COMMON_HEADERS,
  PROFILES_PATH,
  RULES_PATH,
  TARGETS_PATH,
  apiTest,
} from '../fixtures';

const testData = getBoostTestData('scout-api');

const getMatchNames = (rule?: BoostRuleListItem) =>
  rule?.matches.map(({ name, outrankedByRuleName }) => ({ name, outrankedByRuleName }));

type ExplainBoostResponse = Record<string, { matches: Array<{ name: string }> }>;

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

apiTest.describe('Search boost list API', { tag: ['@local-serverless-vectordb'] }, () => {
  let readHeaders: Record<string, string>;
  let indicesBoosts: ValidBoosts;

  apiTest.beforeAll(async ({ esClient, requestAuth }) => {
    await testData.setUp(esClient);
    indicesBoosts = getValidBoosts((await getEsBoostLimits(esClient)).indices);
    const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(SEARCH_BOOST_READ_ROLE);
    readHeaders = { ...COMMON_HEADERS, ...apiKeyHeader };
  });

  apiTest.afterAll(async ({ esClient }) => {
    await testData.tearDown(esClient);
  });

  apiTest('lists the profiles', async ({ apiClient, esClient }) => {
    const response = await apiClient.get(PROFILES_PATH, {
      headers: readHeaders,
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(200);
    const { profiles } = response.body as GetBoostProfilesResponse;
    expect(profiles.find(({ name }) => name === testData.indicesProfile)).toMatchObject({
      name: testData.indicesProfile,
      is_builtin: false,
      ...getIndicesSettings(indicesBoosts, await getEsProfileFieldAccess(esClient)),
    });
    expect(profiles.find(({ name }) => name === testData.dataStreamsProfile)?.type).toBe(
      'data_streams'
    );
  });

  apiTest(
    'lists the rules with the indices and data streams each applies to',
    async ({ apiClient }) => {
      const response = await apiClient.get(RULES_PATH, {
        headers: readHeaders,
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      const { rules } = response.body as GetBoostRulesResponse;
      const getRule = (ruleName: string) => rules.find(({ name }) => name === ruleName);

      expect(getRule(testData.exactRule)?.type).toBe('indices');
      expect(getMatchNames(getRule(testData.exactRule))).toStrictEqual([
        { name: testData.productsIndex, outrankedByRuleName: undefined },
      ]);
      // A hidden regular index counts; the exact name outranks the pattern.
      expect(getMatchNames(getRule(testData.patternRule))).toStrictEqual(
        expect.arrayContaining([
          { name: testData.productsIndex, outrankedByRuleName: testData.exactRule },
          { name: testData.reviewsIndex, outrankedByRuleName: undefined },
          { name: testData.hiddenIndex, outrankedByRuleName: undefined },
        ])
      );
      expect(getRule(testData.patternRule)?.matches).toHaveLength(3);

      // A higher priority beats a more specific pattern.
      expect(getMatchNames(getRule(testData.priorityExactRule))).toStrictEqual([
        { name: testData.priorityIndex, outrankedByRuleName: testData.priorityWildcardRule },
      ]);

      // Backing indices are left out: the rule applies to the data stream itself.
      expect(getRule(testData.dataStreamsRule)?.type).toBe('data_streams');
      expect(getMatchNames(getRule(testData.dataStreamsRule))).toStrictEqual([
        { name: testData.dataStream, outrankedByRuleName: undefined },
      ]);

      // No rule applies to backing or system indices.
      const allMatches = rules.flatMap(({ matches }) => matches.map(({ name }) => name));
      expect(allMatches.filter((name) => name.startsWith('.ds-'))).toStrictEqual([]);
      expect(allMatches.filter((name) => name.startsWith('.kibana_'))).toStrictEqual([]);
    }
  );

  apiTest('adds the retention of each data stream', async ({ apiClient }) => {
    const response = await apiClient.get(RULES_PATH, {
      headers: readHeaders,
      responseType: 'json',
    });
    expect(response).toHaveStatusCode(200);
    const { rules } = response.body as GetBoostRulesResponse;
    const findMatch = (ruleName: string, matchName: string) =>
      rules.find(({ name }) => name === ruleName)?.matches.find(({ name }) => name === matchName);

    expect(findMatch(testData.dataStreamsRule, testData.dataStream)?.retention).toStrictEqual({
      type: 'value',
      value: testData.dataStreamRetention,
      inMilliseconds: 36 * 60 * 60 * 1000,
    });
    expect(findMatch(testData.exactRule, testData.productsIndex)?.retention).toBeUndefined();
  });

  apiTest('ranks the rules the same way as Elasticsearch', async ({ apiClient, esClient }) => {
    const response = await apiClient.get(RULES_PATH, {
      headers: readHeaders,
      responseType: 'json',
    });
    expect(response).toHaveStatusCode(200);
    const { rules } = response.body as GetBoostRulesResponse;

    for (const target of [
      testData.productsIndex,
      testData.reviewsIndex,
      testData.hiddenIndex,
      testData.priorityIndex,
      testData.dataStream,
    ]) {
      const explained = await esClient.transport.request<ExplainBoostResponse>({
        method: 'GET',
        path: `/_boost/explain/${target}`,
      });
      // Elasticsearch lists the matching rules by rank, and the first one applies.
      const [appliedRule, ...outrankedRules] = explained[target].matches.map(({ name }) => name);
      const matchingRules = rules.flatMap(({ name, matches }) =>
        matches
          .filter((match) => match.name === target)
          .map(({ outrankedByRuleName }) => ({ name, outrankedByRuleName }))
      );

      expect(matchingRules.sort(byName)).toStrictEqual(
        [
          { name: appliedRule, outrankedByRuleName: undefined },
          ...outrankedRules.map((name) => ({ name, outrankedByRuleName: appliedRule })),
        ].sort(byName)
      );
    }
  });

  apiTest('lists every index and data stream a rule can target', async ({ apiClient }) => {
    const response = await apiClient.get(TARGETS_PATH, {
      headers: readHeaders,
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(200);
    const { targets } = response.body as GetBoostTargetsResponse;
    const indexNames = targets.indices.map(({ name }) => name);
    expect(indexNames).toStrictEqual(
      expect.arrayContaining([testData.productsIndex, testData.reviewsIndex, testData.hiddenIndex])
    );
    expect(targets.data_streams.map(({ name }) => name)).toContain(testData.dataStream);
    // Rules apply to the data stream, not its backing indices.
    expect(indexNames.filter((name) => name.startsWith('.ds-'))).toStrictEqual([]);
  });

  apiTest('reads the boost limits of each type', async ({ apiClient }) => {
    const response = await apiClient.get(BOOST_LIMITS_PATH, {
      headers: readHeaders,
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(200);
    const { limits } = response.body as GetBoostLimitsResponse;
    for (const { minBoost, maxBoost } of [limits.indices, limits.data_streams]) {
      expect(typeof minBoost).toBe('number');
      expect(maxBoost).toBeGreaterThanOrEqual(minBoost);
    }
  });

  apiTest(
    'lists the same matches to a user without index privileges',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
        SEARCH_BOOST_READ_WITHOUT_INDICES_ROLE
      );
      const response = await apiClient.get(RULES_PATH, {
        headers: { ...COMMON_HEADERS, ...apiKeyHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      const { rules } = response.body as GetBoostRulesResponse;
      const getRule = (ruleName: string) => rules.find(({ name }) => name === ruleName);
      // Explain covers the whole project, whatever the user can read.
      expect(getMatchNames(getRule(testData.patternRule))?.sort(byName)).toStrictEqual(
        [
          { name: testData.hiddenIndex, outrankedByRuleName: undefined },
          { name: testData.productsIndex, outrankedByRuleName: testData.exactRule },
          { name: testData.reviewsIndex, outrankedByRuleName: undefined },
        ].sort(byName)
      );
      expect(getMatchNames(getRule(testData.dataStreamsRule))).toStrictEqual([
        { name: testData.dataStream, outrankedByRuleName: undefined },
      ]);
    }
  );

  for (const { path, role, missingPrivilege } of [
    {
      path: PROFILES_PATH,
      role: ONLY_READ_BOOST_RULES_ROLE,
      missingPrivilege: 'read_boost_profiles',
    },
    { path: RULES_PATH, role: ONLY_READ_BOOST_PROFILES_ROLE, missingPrivilege: 'read_boost_rules' },
  ]) {
    apiTest(
      `responds 403 to ${path} without ${missingPrivilege}`,
      async ({ apiClient, requestAuth }) => {
        const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(role);
        const response = await apiClient.get(path, {
          headers: { ...COMMON_HEADERS, ...apiKeyHeader },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(403);
      }
    );
  }
});
