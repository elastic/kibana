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
import { getBoostTestData } from '../../common/boost_test_data';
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

// `_metering/stats` can take a moment to list indices and data streams created for the test.
// Leaves room in the test's 60 s for the requests before it.
const METERING_TIMEOUT_MS = 30_000;

apiTest.describe('Search boost list API', { tag: ['@local-serverless-vectordb'] }, () => {
  let readHeaders: Record<string, string>;

  apiTest.beforeAll(async ({ esClient, requestAuth }) => {
    await testData.setUp(esClient);
    const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(SEARCH_BOOST_READ_ROLE);
    readHeaders = { ...COMMON_HEADERS, ...apiKeyHeader };
  });

  apiTest.afterAll(async ({ esClient }) => {
    await testData.tearDown(esClient);
  });

  apiTest('lists the profiles', async ({ apiClient }) => {
    const response = await apiClient.get(PROFILES_PATH, {
      headers: readHeaders,
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(200);
    const { profiles } = response.body as GetBoostProfilesResponse;
    expect(profiles.find(({ name }) => name === testData.indicesProfile)).toStrictEqual({
      name: testData.indicesProfile,
      type: 'indices',
      is_builtin: false,
      min_boost: 1,
      max_boost: 2,
      availability: 'base',
      prewarm: true,
      pinned: false,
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

  apiTest('adds the storage size and retention of each match', async ({ apiClient, samlAuth }) => {
    // Metering runs as the caller, and the UI calls this route with a session.
    const { cookieHeader } = await samlAuth.asInteractiveUser(SEARCH_BOOST_READ_ROLE);
    const getRules = async () => {
      const response = await apiClient.get(RULES_PATH, {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return (response.body as GetBoostRulesResponse).rules;
    };
    const findMatch = (rules: BoostRuleListItem[], ruleName: string, matchName: string) =>
      rules.find(({ name }) => name === ruleName)?.matches.find(({ name }) => name === matchName);

    const rules = await getRules();
    expect(
      findMatch(rules, testData.dataStreamsRule, testData.dataStream)?.retention
    ).toStrictEqual({
      type: 'value',
      value: testData.dataStreamRetention,
      inMilliseconds: 36 * 60 * 60 * 1000,
    });
    expect(findMatch(rules, testData.exactRule, testData.productsIndex)?.retention).toBeUndefined();

    // Both sizes from one response per attempt, within one waiting time. Both hold a document.
    await expect
      .poll(
        async () => {
          const latestRules = await getRules();
          const sizes = [
            findMatch(latestRules, testData.exactRule, testData.productsIndex),
            findMatch(latestRules, testData.dataStreamsRule, testData.dataStream),
          ].map((match) =>
            typeof match?.storageSizeInBytes === 'number' ? match.storageSizeInBytes : 0
          );
          return Math.min(...sizes);
        },
        { timeout: METERING_TIMEOUT_MS }
      )
      .toBeGreaterThan(0);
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
    'lists the rules without matches to a user without index privileges',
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
      expect(rules.find(({ name }) => name === testData.patternRule)?.matches).toStrictEqual([]);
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
