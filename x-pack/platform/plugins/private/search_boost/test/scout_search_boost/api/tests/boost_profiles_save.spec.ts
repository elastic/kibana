/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import type {
  BoostProfileInput,
  GetBoostLimitsResponse,
  GetBoostProfilesResponse,
} from '../../../../common/types';
import { deleteBoostItems, getBoostTestData } from '../../common/boost_test_data';
import { SEARCH_BOOST_MANAGE_ROLE } from '../../common/roles';
import {
  BOOST_LIMITS_PATH,
  COMMON_HEADERS,
  PROFILES_PATH,
  apiTest,
  getProfilePath,
} from '../fixtures';

const testData = getBoostTestData('scout-api-profiles');

const indicesProfileName = `${testData.namespace}-created-fast`;
const dataStreamsProfileName = `${testData.namespace}-created-recent`;
const defaultsProfileName = `${testData.namespace}-created-defaults`;

const indicesSettings = {
  type: 'indices',
  min_boost: 1,
  max_boost: 3,
  prewarm: true,
  pinned: false,
} as const;

const dataStreamsSettings = {
  type: 'data_streams',
  // A VectorDB project limits data stream boosts to exactly 1.
  recent: { min_boost: 1, max_boost: 1, max_age: '1d' },
  standard: { min_boost: 1, max_boost: 1, max_age: '7d' },
  background: { min_boost: 1, max_boost: 1 },
} as const;

apiTest.describe('Search boost profile saving', { tag: ['@local-serverless-vectordb'] }, () => {
  let manageHeaders: Record<string, string>;

  apiTest.beforeAll(async ({ esClient, samlAuth }) => {
    await testData.setUp(esClient);
    const { cookieHeader } = await samlAuth.asInteractiveUser(SEARCH_BOOST_MANAGE_ROLE);
    manageHeaders = { ...COMMON_HEADERS, ...cookieHeader };
  });

  apiTest.afterAll(async ({ esClient }) => {
    await deleteBoostItems(esClient, {
      profiles: [indicesProfileName, dataStreamsProfileName, defaultsProfileName],
    });
    await testData.tearDown(esClient);
  });

  const listProfiles = async (apiClient: ApiClientFixture) => {
    const response = await apiClient.get(PROFILES_PATH, {
      headers: manageHeaders,
      responseType: 'json',
    });
    expect(response).toHaveStatusCode(200);
    return (response.body as GetBoostProfilesResponse).profiles;
  };

  apiTest('creates and edits an indices profile', async ({ apiClient }) => {
    const profile: BoostProfileInput = { name: indicesProfileName, ...indicesSettings };
    const created = await apiClient.post(PROFILES_PATH, {
      headers: manageHeaders,
      body: profile,
      responseType: 'json',
    });
    expect(created).toHaveStatusCode(200);
    expect(created.body).toStrictEqual({ name: indicesProfileName });

    const edited = await apiClient.put(getProfilePath(indicesProfileName), {
      headers: manageHeaders,
      body: { ...indicesSettings, max_boost: 4, pinned: true },
      responseType: 'json',
    });
    expect(edited).toHaveStatusCode(200);

    expect(
      (await listProfiles(apiClient)).find(({ name }) => name === indicesProfileName)
    ).toMatchObject({
      name: indicesProfileName,
      is_builtin: false,
      ...indicesSettings,
      max_boost: 4,
      pinned: true,
    });
  });

  apiTest(
    'creates an indices profile without the optional settings, which Elasticsearch defaults',
    async ({ apiClient }) => {
      const { prewarm, pinned, ...required } = indicesSettings;
      const created = await apiClient.post(PROFILES_PATH, {
        headers: manageHeaders,
        body: { name: defaultsProfileName, ...required },
        responseType: 'json',
      });
      expect(created).toHaveStatusCode(200);

      expect(
        (await listProfiles(apiClient)).find(({ name }) => name === defaultsProfileName)
      ).toMatchObject({ type: 'indices', prewarm: true, pinned: true });
    }
  );

  apiTest('creates and edits a data streams profile', async ({ apiClient }) => {
    const created = await apiClient.post(PROFILES_PATH, {
      headers: manageHeaders,
      body: { name: dataStreamsProfileName, ...dataStreamsSettings },
      responseType: 'json',
    });
    expect(created).toHaveStatusCode(200);

    const standard = { min_boost: 1, max_boost: 1, max_age: '3d' };
    const edited = await apiClient.put(getProfilePath(dataStreamsProfileName), {
      headers: manageHeaders,
      body: { ...dataStreamsSettings, standard },
      responseType: 'json',
    });
    expect(edited).toHaveStatusCode(200);

    expect(
      (await listProfiles(apiClient)).find(({ name }) => name === dataStreamsProfileName)
    ).toMatchObject({ type: 'data_streams', standard });
  });

  apiTest(
    'rejects a name already in use, which Elasticsearch would overwrite',
    async ({ apiClient }) => {
      const response = await apiClient.post(PROFILES_PATH, {
        headers: manageHeaders,
        body: { name: testData.indicesProfile, ...indicesSettings, max_boost: 4 },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(409);
      expect(response.body.attributes).toStrictEqual({ code: 'name_in_use' });
      // The existing profile is left as it was.
      expect(
        (await listProfiles(apiClient)).find(({ name }) => name === testData.indicesProfile)
      ).toMatchObject({ max_boost: 2 });
    }
  );

  apiTest('rejects invalid input', async ({ apiClient }) => {
    for (const body of [
      { name: 'Not Lowercase', ...indicesSettings },
      { name: `${testData.namespace}-invalid`, type: 'indices', min_boost: 1 },
      {
        name: `${testData.namespace}-invalid`,
        ...dataStreamsSettings,
        standard: { ...dataStreamsSettings.standard, max_age: '12h' },
      },
    ]) {
      const response = await apiClient.post(PROFILES_PATH, {
        headers: manageHeaders,
        body,
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(400);
    }
  });

  apiTest('checks the boosts against the limits Elasticsearch sets', async ({ apiClient }) => {
    const limitsResponse = await apiClient.get(BOOST_LIMITS_PATH, {
      headers: manageHeaders,
      responseType: 'json',
    });
    const { limits } = limitsResponse.body as GetBoostLimitsResponse;

    const response = await apiClient.post(PROFILES_PATH, {
      headers: manageHeaders,
      body: {
        name: `${testData.namespace}-too-high`,
        ...indicesSettings,
        max_boost: limits.indices.maxBoost + 1,
      },
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(400);
    const causes =
      (response.body as { attributes?: { causes?: string[] } }).attributes?.causes ?? [];
    expect(causes.join('\n')).toMatch(/must be <= the boost upper limit|is not within valid range/);
  });

  apiTest('rejects an edit of a profile that does not exist', async ({ apiClient }) => {
    const name = `${testData.namespace}-missing`;
    const response = await apiClient.put(getProfilePath(name), {
      headers: manageHeaders,
      body: indicesSettings,
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(404);
    expect(response.body.message).toBe(`Boost profile [${name}] not found`);
    expect(
      (await listProfiles(apiClient)).map(({ name: profileName }) => profileName)
    ).not.toContain(name);
  });

  apiTest('passes on what Elasticsearch rejects', async ({ apiClient }) => {
    const builtin = await apiClient.put(getProfilePath('default_indices'), {
      headers: manageHeaders,
      body: indicesSettings,
      responseType: 'json',
    });
    expect(builtin).toHaveStatusCode(400);
    expect(builtin.body.message).toContain('is builtin and cannot be modified');

    const typeChange = await apiClient.put(getProfilePath(testData.indicesProfile), {
      headers: manageHeaders,
      body: dataStreamsSettings,
      responseType: 'json',
    });
    expect(typeChange).toHaveStatusCode(400);
    expect(typeChange.body.message).toContain('cannot be changed');
  });

  apiTest('responds 403 to a viewer', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
    const headers = { ...COMMON_HEADERS, ...cookieHeader };

    const created = await apiClient.post(PROFILES_PATH, {
      headers,
      body: { name: `${testData.namespace}-by-viewer`, ...indicesSettings },
      responseType: 'json',
    });
    expect(created).toHaveStatusCode(403);

    const edited = await apiClient.put(getProfilePath(testData.indicesProfile), {
      headers,
      body: indicesSettings,
      responseType: 'json',
    });
    expect(edited).toHaveStatusCode(403);
  });
});
