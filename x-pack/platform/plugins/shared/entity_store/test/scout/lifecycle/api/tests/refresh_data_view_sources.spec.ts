/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchRoleDescriptor } from '@kbn/scout';
import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import {
  ENTITY_STORE_CLUSTER_PRIVILEGES,
  ENTITY_STORE_SOURCE_INDICES_PRIVILEGES,
  ENTITY_STORE_TARGET_INDICES_PRIVILEGES,
  ENGINE_DESCRIPTOR_CREATE_PRIVILEGE,
  FF_ENABLE_ENTITY_STORE_V2,
} from '../../../../../common';
import {
  getEntitiesAlias,
  ENTITY_LATEST,
  getLatestEntityIndexPattern,
} from '../../../../../common/domain/entity_index';
import { getUpdatesEntitiesDataStreamName } from '../../../../../server/domain/asset_manager/updates_data_stream';
import { getMetadataEntitiesDataStreamName } from '../../../../../server/domain/asset_manager/metadata_data_stream';
import {
  PUBLIC_HEADERS,
  ENTITY_STORE_ROUTES,
  ENTITY_STORE_TAGS,
} from '../../../common/fixtures/constants';
import {
  clearEntityStoreIndices,
  uninstallAllEntityTypes,
  waitForStoreNotInstalled,
  type ApiClientFixture,
} from '../../../common/fixtures/helpers';

const SECURITY_DATA_VIEW_ID = 'security-solution-default';
const BASELINE_SOURCES = ['logs-*'];

apiTest.describe(
  'Entity Store - refreshing the Security data view sources',
  { tag: ENTITY_STORE_TAGS },
  () => {
    let defaultHeaders: Record<string, string>;
    let restrictedIndex: string | undefined;

    // Roles that can install and update the Entity Store, but only read `logs-*` as a source.
    const getRoleReadingOnlyLogs = (): ElasticsearchRoleDescriptor => {
      const targets = [
        getEntitiesAlias(ENTITY_LATEST, 'default'),
        getLatestEntityIndexPattern('default'),
        getUpdatesEntitiesDataStreamName('default'),
        getMetadataEntitiesDataStreamName('default'),
      ];
      return {
        cluster: ENTITY_STORE_CLUSTER_PRIVILEGES,
        indices: [
          { names: ['logs-*'], privileges: ENTITY_STORE_SOURCE_INDICES_PRIVILEGES },
          {
            names: [getUpdatesEntitiesDataStreamName('default')],
            privileges: ENTITY_STORE_SOURCE_INDICES_PRIVILEGES,
          },
          { names: targets, privileges: ENTITY_STORE_TARGET_INDICES_PRIVILEGES },
        ],
        applications: [
          {
            application: 'kibana-.kibana',
            privileges: ['feature_siem.all', ENGINE_DESCRIPTOR_CREATE_PRIVILEGE],
            resources: ['*'],
          },
        ],
      };
    };

    const setSecurityDataViewTitle = async (apiClient: ApiClientFixture, title: string) => {
      const response = await apiClient.post('/api/data_views/data_view', {
        headers: defaultHeaders,
        responseType: 'json',
        body: {
          override: true,
          data_view: {
            id: SECURITY_DATA_VIEW_ID,
            name: SECURITY_DATA_VIEW_ID,
            title,
            timeFieldName: '@timestamp',
          },
        },
      });
      expect(response.statusCode).toBe(200);
    };

    apiTest.beforeAll(async ({ samlAuth }) => {
      const credentials = await samlAuth.asInteractiveUser('admin');
      defaultHeaders = { ...credentials.cookieHeader, ...PUBLIC_HEADERS };
    });

    apiTest.beforeEach(async ({ kbnClient, apiClient }) => {
      await kbnClient.uiSettings.update({ [FF_ENABLE_ENTITY_STORE_V2]: true });
      await uninstallAllEntityTypes(apiClient, defaultHeaders).catch(() => {});
      await waitForStoreNotInstalled(apiClient, defaultHeaders);

      // API-only runs never load the Security app, which is what normally creates this data view.
      await setSecurityDataViewTitle(apiClient, BASELINE_SOURCES.join(','));
    });

    apiTest.afterEach(async ({ apiClient, esClient }) => {
      await uninstallAllEntityTypes(apiClient, defaultHeaders).catch(() => {});
      if (restrictedIndex) {
        await esClient.indices.delete({ index: restrictedIndex, ignore_unavailable: true });
        restrictedIndex = undefined;
      }
      await clearEntityStoreIndices(esClient);
      await setSecurityDataViewTitle(apiClient, BASELINE_SOURCES.join(','));
    });

    const getSavedSources = async (kbnClient: {
      savedObjects: {
        get: (args: { type: string; id: string }) => Promise<{ attributes?: unknown }>;
      };
    }) => {
      const globalState = await kbnClient.savedObjects.get({
        type: 'entity-store-global-state',
        id: 'entity-store-global-state-default',
      });
      return (globalState.attributes as { dataViewIndexPatterns?: string[] })
        ?.dataViewIndexPatterns;
    };

    apiTest(
      'editing the Security data view does not change the extraction sources until a refresh',
      async ({ apiClient, kbnClient }) => {
        const install = await apiClient.post(ENTITY_STORE_ROUTES.public.INSTALL, {
          headers: defaultHeaders,
          responseType: 'json',
          body: {},
        });
        expect(install.statusCode).toBe(201);
        expect(await getSavedSources(kbnClient)).toStrictEqual(BASELINE_SOURCES);

        await setSecurityDataViewTitle(apiClient, 'logs-*,extra-sources-*');
        expect(await getSavedSources(kbnClient)).toStrictEqual(BASELINE_SOURCES);

        const refresh = await apiClient.put(ENTITY_STORE_ROUTES.public.UPDATE, {
          headers: defaultHeaders,
          responseType: 'json',
          body: { refreshDataViewSources: true },
        });
        expect(refresh.statusCode).toBe(200);
        expect(refresh.body.dataViewIndexPatterns).toStrictEqual(['logs-*', 'extra-sources-*']);
        expect(await getSavedSources(kbnClient)).toStrictEqual(['logs-*', 'extra-sources-*']);
      }
    );

    apiTest(
      'a refresh is refused when the caller cannot read an index on the data view, and the saved sources stay as they were',
      async ({ apiClient, esClient, kbnClient, requestAuth }) => {
        restrictedIndex = 'restricted-refresh-test-logs';
        await esClient.indices.create({ index: restrictedIndex });

        const install = await apiClient.post(ENTITY_STORE_ROUTES.public.INSTALL, {
          headers: defaultHeaders,
          responseType: 'json',
          body: {},
        });
        expect(install.statusCode).toBe(201);

        await setSecurityDataViewTitle(apiClient, `logs-*,${restrictedIndex}`);

        const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(getRoleReadingOnlyLogs());
        const refresh = await apiClient.put(ENTITY_STORE_ROUTES.public.UPDATE, {
          headers: { ...PUBLIC_HEADERS, ...apiKeyHeader },
          responseType: 'json',
          body: { refreshDataViewSources: true },
        });

        expect(refresh.statusCode).toBe(403);
        expect(refresh.body.attributes).toMatchObject({
          missing_elasticsearch_privileges: {
            cluster: [],
            index: [{ index: restrictedIndex, privileges: ENTITY_STORE_SOURCE_INDICES_PRIVILEGES }],
          },
        });
        expect(await getSavedSources(kbnClient)).toStrictEqual(BASELINE_SOURCES);
      }
    );
  }
);
