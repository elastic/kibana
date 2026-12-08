/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout-security';
import { apiTest, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import { API_VERSIONS } from '../../../../../../common/constants';
import {
  WATCHLISTS_PREBUILT_INSTALL_URL,
  WATCHLISTS_URL,
  getPrivilegedUserWatchlistSavedObjectId,
} from '../../../../../../common/entity_analytics/watchlists/constants';

const NAME_PREFIX = 'scout-entity-source-update';
// An integration source is shared by every watchlist in its space that adds one, and deleting a
// watchlist deletes its sources, so the suite works in a space of its own
const SPACE_ID = `entity-source-update-${Date.now()}`;
const PRIVILEGED_USER_WATCHLIST_ID = getPrivilegedUserWatchlistSavedObjectId(SPACE_ID);
const OKTA_INTEGRATION = 'entityanalytics_okta';

const PUBLIC_HEADERS = {
  'kbn-xsrf': 'scout',
  'Content-Type': 'application/json;charset=UTF-8',
  'elastic-api-version': API_VERSIONS.public.v1,
};

interface EntitySource {
  id: string;
  type: string;
  name: string;
  managed?: boolean;
  enabled?: boolean;
  indexPattern?: string;
  integrationName?: string;
  queryRule?: string;
}

const uniqueName = (label: string) => `${NAME_PREFIX}-${label}-${Date.now()}`;

/** The route of a Kibana API in the space of the suite. */
const inSpace = (url: string) => `s/${SPACE_ID}/${url.replace(/^\//, '')}`;

const sourcesUrl = (watchlistId: string, path = '') =>
  inSpace(`${WATCHLISTS_URL}/${watchlistId}/entity_source${path}`);

/** The attributes a user could change with an update, which is what the rejected updates must leave alone. */
const editableAttributes = ({ type, name, enabled, indexPattern, queryRule }: EntitySource) => ({
  type,
  name,
  enabled,
  indexPattern,
  queryRule,
});

apiTest.describe(
  'Watchlists - updating an entity source',
  { tag: [...tags.stateful.classic] },
  () => {
    let cookieHeader: Record<string, string>;
    let indexName: string;
    const createdIds: string[] = [];

    apiTest.beforeAll(async ({ apiClient, apiServices, esClient, samlAuth }) => {
      ({ cookieHeader } = await samlAuth.asInteractiveUser('admin'));
      await apiServices.spaces.create({ id: SPACE_ID, name: SPACE_ID });

      // The index the index source reads from
      indexName = `auditbeat-scout-entity-source-update-${Date.now()}`;
      await esClient.indices.create({
        index: indexName,
        mappings: {
          properties: {
            '@timestamp': { type: 'date' },
            user: { properties: { name: { type: 'keyword' } } },
          },
        },
      });

      // The Privileged Users watchlist and its managed Okta and Active Directory sources
      const install = await apiClient.post(inSpace(WATCHLISTS_PREBUILT_INSTALL_URL), {
        headers: { ...cookieHeader, ...PUBLIC_HEADERS },
        responseType: 'json',
      });
      expect(install).toHaveStatusCode(200);
    });

    apiTest.afterAll(async ({ apiClient, apiServices, esClient }) => {
      for (const id of createdIds) {
        await apiClient.delete(inSpace(`${WATCHLISTS_URL}/${id}`), {
          headers: { ...cookieHeader, ...PUBLIC_HEADERS },
        });
      }
      // The index of the space's watchlists is not removed with the watchlists or the space
      await esClient.indices.delete({
        index: [indexName, `.entity_analytics.watchlists.${SPACE_ID}`],
        ignore_unavailable: true,
      });
      await apiServices.spaces.delete(SPACE_ID);
    });

    const createWatchlist = async (
      apiClient: ApiClientFixture,
      name: string,
      entitySources?: object[]
    ) => {
      const response = await apiClient.post(inSpace(WATCHLISTS_URL), {
        headers: { ...cookieHeader, ...PUBLIC_HEADERS },
        responseType: 'json',
        body: { name, riskModifier: 1, entitySources },
      });
      expect(response).toHaveStatusCode(200);
      createdIds.push(response.body.id);
      return response.body.id as string;
    };

    const listSources = async (apiClient: ApiClientFixture, watchlistId: string) => {
      const response = await apiClient.get(sourcesUrl(watchlistId, '/list'), {
        headers: { ...cookieHeader, ...PUBLIC_HEADERS },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body.sources as EntitySource[];
    };

    const getSource = async (apiClient: ApiClientFixture, watchlistId: string, id: string) => {
      const response = await apiClient.get(sourcesUrl(watchlistId, `/${id}`), {
        headers: { ...cookieHeader, ...PUBLIC_HEADERS },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
      return response.body as EntitySource;
    };

    const updateSource = (
      apiClient: ApiClientFixture,
      watchlistId: string,
      id: string,
      body: object
    ) =>
      apiClient.put(sourcesUrl(watchlistId, `/${id}`), {
        headers: { ...cookieHeader, ...PUBLIC_HEADERS },
        responseType: 'json',
        body,
      });

    apiTest(
      'rejects every change to a managed source and leaves it as it was',
      async ({ apiClient }) => {
        const sources = await listSources(apiClient, PRIVILEGED_USER_WATCHLIST_ID);
        const okta = sources.find(
          ({ managed, integrationName }) => managed === true && integrationName === OKTA_INTEGRATION
        );
        expect(okta).toBeDefined();
        const { id } = okta as EntitySource;

        const changes = [
          { name: uniqueName('renamed-okta') },
          { queryRule: 'user.name: "someone-else"' },
          { indexPattern: '.kibana*' },
          { enabled: false },
          { type: 'index', indexPattern: 'logs-*', name: uniqueName('okta-as-index') },
        ];
        for (const change of changes) {
          const response = await updateSource(apiClient, PRIVILEGED_USER_WATCHLIST_ID, id, change);

          expect(response).toHaveStatusCode(400);
          expect(response.body.message).toBe(`Cannot update managed entity source '${id}'`);
        }

        const unchanged = await getSource(apiClient, PRIVILEGED_USER_WATCHLIST_ID, id);
        expect(unchanged.managed).toBe(true);
        expect(editableAttributes(unchanged)).toStrictEqual(
          editableAttributes(okta as EntitySource)
        );
      }
    );

    apiTest(
      'rejects pointing an integration source of a custom watchlist at another index',
      async ({ apiClient }) => {
        const watchlistId = await createWatchlist(apiClient, uniqueName('integration'));
        const created = await apiClient.post(sourcesUrl(watchlistId), {
          headers: { ...cookieHeader, ...PUBLIC_HEADERS },
          responseType: 'json',
          body: {
            type: 'entity_analytics_integration',
            name: uniqueName('okta'),
            integrationName: OKTA_INTEGRATION,
          },
        });
        expect(created).toHaveStatusCode(200);
        const source = created.body as EntitySource;
        expect(source.managed).toBe(false);

        for (const change of [{ indexPattern: '.kibana*' }, { queryRule: 'user.name: *' }]) {
          const response = await updateSource(apiClient, watchlistId, source.id, change);

          expect(response).toHaveStatusCode(400);
          expect(response.body.message).toContain(
            'only index and store entity sources can be updated'
          );
        }

        const unchanged = await getSource(apiClient, watchlistId, source.id);
        expect(editableAttributes(unchanged)).toStrictEqual(editableAttributes(source));
      }
    );

    apiTest('rejects turning a store source into an integration source', async ({ apiClient }) => {
      const name = uniqueName('store-to-integration');
      const watchlistId = await createWatchlist(apiClient, name, [
        { type: 'store', name: `${name}-store`, queryRule: 'entity.id: *' },
      ]);
      const [source] = await listSources(apiClient, watchlistId);

      const response = await updateSource(apiClient, watchlistId, source.id, {
        type: 'entity_analytics_integration',
        indexPattern: '.kibana*',
      });

      expect(response).toHaveStatusCode(400);
      expect(response.body.message).toContain('only index and store entity sources can be updated');
      const unchanged = await getSource(apiClient, watchlistId, source.id);
      expect(editableAttributes(unchanged)).toStrictEqual(editableAttributes(source));
    });

    apiTest('updates a store source of a custom watchlist', async ({ apiClient }) => {
      const name = uniqueName('store');
      const watchlistId = await createWatchlist(apiClient, name, [
        { type: 'store', name: `${name}-store`, queryRule: 'entity.id: *' },
      ]);
      const [source] = await listSources(apiClient, watchlistId);
      const queryRule = 'entity.id: "user:someone"';

      const response = await updateSource(apiClient, watchlistId, source.id, { queryRule });

      expect(response).toHaveStatusCode(200);
      const updated = await getSource(apiClient, watchlistId, source.id);
      expect(updated.queryRule).toBe(queryRule);
    });

    apiTest(
      'creates an index source for a custom watchlist and updates it',
      async ({ apiClient }) => {
        const name = uniqueName('index');
        const watchlistId = await createWatchlist(apiClient, name);
        const created = await apiClient.post(sourcesUrl(watchlistId), {
          headers: { ...cookieHeader, ...PUBLIC_HEADERS },
          responseType: 'json',
          body: {
            type: 'index',
            name: `${name}-index`,
            indexPattern: indexName,
            identifierField: 'user.name',
          },
        });
        expect(created).toHaveStatusCode(200);
        const source = created.body as EntitySource;
        expect(source.managed).toBe(false);
        expect(await listSources(apiClient, watchlistId)).toStrictEqual([
          expect.objectContaining({ id: source.id, type: 'index', name: `${name}-index` }),
        ]);

        const changes = { name: `${name}-index-renamed`, queryRule: 'user.name: "someone"' };
        const response = await updateSource(apiClient, watchlistId, source.id, changes);

        expect(response).toHaveStatusCode(200);
        const updated = await getSource(apiClient, watchlistId, source.id);
        expect(editableAttributes(updated)).toStrictEqual({
          ...editableAttributes(source),
          ...changes,
        });
      }
    );
  }
);
