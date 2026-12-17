/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import type {
  ProfileFieldAccess,
  ProfileRestrictions,
} from '../../../../common/profile_restrictions';
import type {
  BoostProfileInput,
  GetBoostLimitsResponse,
  GetBoostProfilesResponse,
  GetProfileFieldAccessResponse,
} from '../../../../common/types';
import {
  deleteBoostItems,
  getBoostTestData,
  getDataStreamsSettings,
  getIndicesSettings,
} from '../../common/boost_test_data';
import type { ValidBoosts } from '../../common/elasticsearch';
import {
  getBuiltinProfileName,
  getEsBoostLimits,
  getEsProfileFieldAccess,
  getEsProfileRestrictions,
  getEsRejectionReason,
  getValidBoosts,
  isReturnedByEs,
} from '../../common/elasticsearch';
import { SEARCH_BOOST_MANAGE_ROLE } from '../../common/roles';
import {
  BOOST_LIMITS_PATH,
  COMMON_HEADERS,
  PROFILE_FIELD_ACCESS_PATH,
  PROFILES_PATH,
  apiTest,
  getProfilePath,
} from '../fixtures';

const testData = getBoostTestData('scout-api-profiles');

const indicesProfileName = `${testData.namespace}-created-fast`;
const dataStreamsProfileName = `${testData.namespace}-created-recent`;
const defaultsProfileName = `${testData.namespace}-created-defaults`;
const optionalFieldsProfileName = `${testData.namespace}-created-optional`;

apiTest.describe('Search boost profile saving', { tag: ['@local-serverless-vectordb'] }, () => {
  let manageHeaders: Record<string, string>;
  // Boosts the limits Elasticsearch sets accept.
  let indicesBoosts: ValidBoosts;
  let indicesSettings: ReturnType<typeof getIndicesSettings>;
  let dataStreamsSettings: ReturnType<typeof getDataStreamsSettings>;
  let fieldAccess: ProfileFieldAccess;
  let restrictions: ProfileRestrictions;

  apiTest.beforeAll(async ({ esClient, samlAuth }) => {
    await testData.setUp(esClient);
    const limits = await getEsBoostLimits(esClient);
    fieldAccess = await getEsProfileFieldAccess(esClient);
    restrictions = await getEsProfileRestrictions(esClient);
    indicesBoosts = getValidBoosts(limits.indices);
    indicesSettings = getIndicesSettings(indicesBoosts, fieldAccess);
    dataStreamsSettings = getDataStreamsSettings(getValidBoosts(limits.data_streams), fieldAccess);
    const { cookieHeader } = await samlAuth.asInteractiveUser(SEARCH_BOOST_MANAGE_ROLE);
    manageHeaders = { ...COMMON_HEADERS, ...cookieHeader };
  });

  apiTest.afterAll(async ({ esClient }) => {
    await deleteBoostItems(esClient, {
      profiles: [
        indicesProfileName,
        dataStreamsProfileName,
        defaultsProfileName,
        optionalFieldsProfileName,
      ],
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
      body: { ...indicesSettings, max_boost: indicesBoosts.otherMaxBoost, pinned: true },
      responseType: 'json',
    });
    expect(edited).toHaveStatusCode(200);

    expect(
      (await listProfiles(apiClient)).find(({ name }) => name === indicesProfileName)
    ).toMatchObject({
      name: indicesProfileName,
      is_builtin: false,
      ...indicesSettings,
      max_boost: indicesBoosts.otherMaxBoost,
      // Unless private in Elasticsearch, pinned comes back as sent or with its default, both true.
      ...(isReturnedByEs(restrictions, 'indices.pinned') && { pinned: true }),
    });
  });

  apiTest('leaves out the fields that are not public', async ({ apiClient }) => {
    const created = await apiClient.post(PROFILES_PATH, {
      headers: manageHeaders,
      // Every optional field, which Elasticsearch rejects unless it's public.
      body: {
        name: optionalFieldsProfileName,
        ...indicesSettings,
        availability: 'one_extra_copy',
        prewarm: true,
        pinned: true,
      },
      responseType: 'json',
    });
    expect(created).toHaveStatusCode(200);

    const listed = (await listProfiles(apiClient)).find(
      ({ name }) => name === optionalFieldsProfileName
    );
    const privateFields = (['availability', 'prewarm', 'pinned'] as const).filter(
      (field) => !isReturnedByEs(restrictions, `indices.${field}`)
    );
    expect(privateFields.filter((field) => listed && field in listed)).toStrictEqual([]);
  });

  apiTest('returns the field access set in the cluster settings', async ({ apiClient }) => {
    const response = await apiClient.get(PROFILE_FIELD_ACCESS_PATH, {
      headers: manageHeaders,
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(200);
    expect((response.body as GetProfileFieldAccessResponse).fieldAccess).toStrictEqual(fieldAccess);
  });

  apiTest('creates an indices profile without the optional settings', async ({ apiClient }) => {
    const { prewarm, pinned, ...required } = indicesSettings;
    const created = await apiClient.post(PROFILES_PATH, {
      headers: manageHeaders,
      body: { name: defaultsProfileName, ...required },
      responseType: 'json',
    });
    expect(created).toHaveStatusCode(200);

    expect(
      (await listProfiles(apiClient)).find(({ name }) => name === defaultsProfileName)
    ).toMatchObject({ type: 'indices' });
  });

  apiTest('creates and edits a data streams profile', async ({ apiClient }) => {
    const created = await apiClient.post(PROFILES_PATH, {
      headers: manageHeaders,
      body: { name: dataStreamsProfileName, ...dataStreamsSettings },
      responseType: 'json',
    });
    expect(created).toHaveStatusCode(200);

    const standard = { ...dataStreamsSettings.standard, max_age: '3d' };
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
        body: {
          name: testData.indicesProfile,
          ...indicesSettings,
          max_boost: indicesBoosts.otherMaxBoost,
        },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(409);
      expect(response.body.attributes).toStrictEqual({ code: 'name_in_use' });
      // The existing profile is left as it was.
      expect(
        (await listProfiles(apiClient)).find(({ name }) => name === testData.indicesProfile)
      ).toMatchObject({ max_boost: indicesBoosts.maxBoost });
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

  apiTest('passes on what Elasticsearch rejects', async ({ apiClient, esClient }) => {
    const builtinName = await getBuiltinProfileName(esClient, 'indices');
    const builtin = await apiClient.put(getProfilePath(builtinName), {
      headers: manageHeaders,
      body: indicesSettings,
      responseType: 'json',
    });
    expect(builtin).toHaveStatusCode(400);
    expect(builtin.body.message).toBe(
      await getEsRejectionReason(esClient, {
        method: 'PUT',
        path: `/_boost/profile/${builtinName}`,
        body: indicesSettings,
      })
    );

    const typeChange = await apiClient.put(getProfilePath(testData.indicesProfile), {
      headers: manageHeaders,
      body: dataStreamsSettings,
      responseType: 'json',
    });
    expect(typeChange).toHaveStatusCode(400);
    expect(typeChange.body.message).toBe(
      await getEsRejectionReason(esClient, {
        method: 'PUT',
        path: `/_boost/profile/${testData.indicesProfile}`,
        body: dataStreamsSettings,
      })
    );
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
