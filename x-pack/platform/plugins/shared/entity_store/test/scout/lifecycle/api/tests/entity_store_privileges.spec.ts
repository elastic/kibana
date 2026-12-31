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
import {
  PUBLIC_HEADERS,
  INTERNAL_HEADERS,
  ENTITY_STORE_ROUTES,
  ENTITY_STORE_TAGS,
} from '../../../common/fixtures/constants';
import { clearEntityStoreIndices } from '../../../common/fixtures/helpers';
import { getUpdatesEntitiesDataStreamName } from '../../../../../server/domain/asset_manager/updates_data_stream';
import { getMetadataEntitiesDataStreamName } from '../../../../../server/domain/asset_manager/metadata_data_stream';

apiTest.describe('Entity Store - privilege checks', { tag: ENTITY_STORE_TAGS }, () => {
  const TARGET_INDEX_LATEST = getEntitiesAlias(ENTITY_LATEST, 'default');
  const TARGET_INDEX_LATEST_PATTERN = getLatestEntityIndexPattern('default');
  const TARGET_INDEX_UPDATES = getUpdatesEntitiesDataStreamName('default');
  const TARGET_INDEX_METADATA = getMetadataEntitiesDataStreamName('default');

  interface RoleOptions {
    withTargetIndex?: boolean;
    withWriteOnTargetIndex?: boolean;
    withManageOnTargetIndex?: boolean;
    withSavedObjectCreate?: boolean;
  }

  const buildRoleDescriptor = ({
    withTargetIndex = true,
    withWriteOnTargetIndex = true,
    withManageOnTargetIndex = true,
    withSavedObjectCreate = true,
  }: RoleOptions = {}): ElasticsearchRoleDescriptor => {
    const indices = [
      { names: ['logs-*'], privileges: ENTITY_STORE_SOURCE_INDICES_PRIVILEGES },
      { names: [TARGET_INDEX_UPDATES], privileges: ENTITY_STORE_SOURCE_INDICES_PRIVILEGES },
    ];

    if (withTargetIndex) {
      // Install creates the concrete latest index (+ alias) and the updates/metadata data
      // streams as the requesting user, so `manage` is required on each. Maintainer tasks
      // run as the installing user and write entity documents, so `write` is also required.
      const targetPrivileges = ENTITY_STORE_TARGET_INDICES_PRIVILEGES.filter(
        (p) =>
          (p !== 'write' || withWriteOnTargetIndex) && (p !== 'manage' || withManageOnTargetIndex)
      );
      indices.push({
        names: [
          TARGET_INDEX_LATEST,
          TARGET_INDEX_LATEST_PATTERN,
          TARGET_INDEX_UPDATES,
          TARGET_INDEX_METADATA,
        ],
        privileges: targetPrivileges,
      });
    }

    return {
      cluster: ENTITY_STORE_CLUSTER_PRIVILEGES,
      indices,
      applications: [
        {
          application: 'kibana-.kibana',
          privileges: withSavedObjectCreate
            ? ['feature_siem.all', ENGINE_DESCRIPTOR_CREATE_PRIVILEGE]
            : ['feature_siem.all'],
          resources: ['*'],
        },
      ],
    };
  };

  const getRoleWithAllPrivileges = () => buildRoleDescriptor();
  const getRoleWithoutTargetIndexPrivileges = () => buildRoleDescriptor({ withTargetIndex: false });
  const getRoleWithoutWriteOnTargetIndex = () =>
    buildRoleDescriptor({ withWriteOnTargetIndex: false });
  // Reads and writes entity documents but cannot refresh or create the target indices: the shape
  // of the built-in analyst roles. Tasks scheduled with such a key can write but never refresh.
  const getRoleWithoutManageOnTargetIndex = () =>
    buildRoleDescriptor({ withManageOnTargetIndex: false });
  const getRoleWithoutSavedObjectCreate = () =>
    buildRoleDescriptor({ withSavedObjectCreate: false });

  let additionalIndicesToCleanup: string[] = [];

  apiTest.beforeEach(async ({ kbnClient }) => {
    await kbnClient.uiSettings.update({
      [FF_ENABLE_ENTITY_STORE_V2]: true,
    });
  });

  apiTest.afterEach(async ({ esClient, apiClient, samlAuth }) => {
    const credentials = await samlAuth.asInteractiveUser('admin');
    await Promise.allSettled([
      apiClient.post(ENTITY_STORE_ROUTES.public.UNINSTALL, {
        headers: { ...credentials.cookieHeader, ...PUBLIC_HEADERS },
        body: {},
      }),
      ...additionalIndicesToCleanup.map((index) =>
        esClient.indices.delete({ index, ignore_unavailable: true })
      ),
    ]);
    additionalIndicesToCleanup = [];
    await clearEntityStoreIndices(esClient);
  });

  // --- install API ---

  apiTest(
    'install - Should fail when user lacks permissions for source index patterns',
    async ({ apiClient, esClient, requestAuth }) => {
      const restrictedIndex = 'restricted-test-logs';
      additionalIndicesToCleanup = [restrictedIndex];

      await esClient.indices.create({ index: restrictedIndex });

      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(getRoleWithAllPrivileges());

      const response = await apiClient.post(ENTITY_STORE_ROUTES.public.INSTALL, {
        headers: { ...PUBLIC_HEADERS, ...apiKeyHeader },
        responseType: 'json',
        body: { logExtraction: { additionalIndexPatterns: [restrictedIndex] } },
      });

      expect(response.statusCode).toBe(403);
      expect(response.body.attributes).toMatchObject({
        missing_elasticsearch_privileges: {
          cluster: [],
          index: [{ index: restrictedIndex, privileges: ENTITY_STORE_SOURCE_INDICES_PRIVILEGES }],
        },
      });
    }
  );

  apiTest(
    'install - Should fail when user lacks permissions for target index patterns',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
        getRoleWithoutTargetIndexPrivileges()
      );

      const response = await apiClient.post(ENTITY_STORE_ROUTES.public.INSTALL, {
        headers: { ...PUBLIC_HEADERS, ...apiKeyHeader },
        responseType: 'json',
        body: {},
      });

      expect(response.statusCode).toBe(403);
      // Install creates several target assets, so a role missing target privileges reports
      // more than one missing index; assert the latest target is among them.
      expect(response.body.attributes).toMatchObject({
        missing_elasticsearch_privileges: {
          cluster: [],
          index: expect.arrayContaining([
            expect.objectContaining({
              index: TARGET_INDEX_LATEST,
              privileges: expect.arrayContaining(ENTITY_STORE_TARGET_INDICES_PRIVILEGES),
            }),
          ]),
        },
      });
    }
  );

  apiTest(
    'install - Should fail when user lacks write privilege on target index patterns',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
        getRoleWithoutWriteOnTargetIndex()
      );

      const response = await apiClient.post(ENTITY_STORE_ROUTES.public.INSTALL, {
        headers: { ...PUBLIC_HEADERS, ...apiKeyHeader },
        responseType: 'json',
        body: {},
      });

      expect(response.statusCode).toBe(403);
      expect(response.body.attributes).toMatchObject({
        missing_elasticsearch_privileges: {
          cluster: [],
          index: expect.arrayContaining([
            expect.objectContaining({
              index: TARGET_INDEX_LATEST,
              privileges: expect.arrayContaining(['write']),
            }),
          ]),
        },
      });
    }
  );

  apiTest(
    'install - Should fail when user lacks permissions for entity store saved object descriptor',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
        getRoleWithoutSavedObjectCreate()
      );

      const response = await apiClient.post(ENTITY_STORE_ROUTES.public.INSTALL, {
        headers: { ...PUBLIC_HEADERS, ...apiKeyHeader },
        responseType: 'json',
        body: {},
      });

      expect(response.statusCode).toBe(403);
      expect(response.body.attributes).toMatchObject({
        missing_kibana_privileges: [ENGINE_DESCRIPTOR_CREATE_PRIVILEGE],
      });
    }
  );

  // --- update API ---

  apiTest(
    'update - Should fail when user lacks permissions for source index patterns',
    async ({ apiClient, esClient, requestAuth }) => {
      const restrictedIndex = 'restricted-test-logs';
      additionalIndicesToCleanup = [restrictedIndex];

      await esClient.indices.create({ index: restrictedIndex });

      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(getRoleWithAllPrivileges());

      const response = await apiClient.put(ENTITY_STORE_ROUTES.public.UPDATE, {
        headers: { ...PUBLIC_HEADERS, ...apiKeyHeader },
        responseType: 'json',
        body: { logExtraction: { additionalIndexPatterns: [restrictedIndex] } },
      });

      expect(response.statusCode).toBe(403);
      expect(response.body.attributes).toMatchObject({
        missing_elasticsearch_privileges: {
          cluster: [],
          index: [{ index: restrictedIndex, privileges: ENTITY_STORE_SOURCE_INDICES_PRIVILEGES }],
        },
      });
    }
  );

  apiTest(
    'update - Should fail when user lacks permissions for target index patterns',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
        getRoleWithoutTargetIndexPrivileges()
      );

      const response = await apiClient.put(ENTITY_STORE_ROUTES.public.UPDATE, {
        headers: { ...PUBLIC_HEADERS, ...apiKeyHeader },
        responseType: 'json',
        body: { logExtraction: {} },
      });

      expect(response.statusCode).toBe(403);
      // Install creates several target assets, so a role missing target privileges reports
      // more than one missing index; assert the latest target is among them.
      expect(response.body.attributes).toMatchObject({
        missing_elasticsearch_privileges: {
          cluster: [],
          index: expect.arrayContaining([
            expect.objectContaining({
              index: TARGET_INDEX_LATEST,
              privileges: expect.arrayContaining(ENTITY_STORE_TARGET_INDICES_PRIVILEGES),
            }),
          ]),
        },
      });
    }
  );

  apiTest(
    'update - Should fail when user lacks write privilege on target index patterns',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
        getRoleWithoutWriteOnTargetIndex()
      );

      const response = await apiClient.put(ENTITY_STORE_ROUTES.public.UPDATE, {
        headers: { ...PUBLIC_HEADERS, ...apiKeyHeader },
        responseType: 'json',
        body: { logExtraction: {} },
      });

      expect(response.statusCode).toBe(403);
      expect(response.body.attributes).toMatchObject({
        missing_elasticsearch_privileges: {
          cluster: [],
          index: expect.arrayContaining([
            expect.objectContaining({
              index: TARGET_INDEX_LATEST,
              privileges: expect.arrayContaining(['write']),
            }),
          ]),
        },
      });
    }
  );

  apiTest(
    'update - Should fail when user lacks permissions for entity store saved object descriptor',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
        getRoleWithoutSavedObjectCreate()
      );

      const response = await apiClient.put(ENTITY_STORE_ROUTES.public.UPDATE, {
        headers: { ...PUBLIC_HEADERS, ...apiKeyHeader },
        responseType: 'json',
        body: { logExtraction: {} },
      });

      expect(response.statusCode).toBe(403);
      expect(response.body.attributes).toMatchObject({
        missing_kibana_privileges: [ENGINE_DESCRIPTOR_CREATE_PRIVILEGE],
      });
    }
  );

  // --- start API ---

  apiTest(
    'start - Should fail when user lacks manage privilege on target index patterns',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
        getRoleWithoutManageOnTargetIndex()
      );

      const response = await apiClient.put(ENTITY_STORE_ROUTES.public.START, {
        headers: { ...PUBLIC_HEADERS, ...apiKeyHeader },
        responseType: 'json',
        body: {},
      });

      expect(response.statusCode).toBe(403);
      expect(response.body.attributes).toMatchObject({
        missing_elasticsearch_privileges: {
          cluster: [],
          index: expect.arrayContaining([
            expect.objectContaining({
              index: TARGET_INDEX_LATEST,
              privileges: expect.arrayContaining(['manage']),
            }),
          ]),
        },
      });
    }
  );

  // --- entity maintainers lifecycle (mutating routes require management privileges) ---
  // The privilege check runs before any maintainer lookup, so an under-privileged caller is
  // rejected with 403 regardless of whether the store is installed or the id exists.

  apiTest(
    'maintainers stop - Should fail when user lacks management privileges',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
        getRoleWithoutSavedObjectCreate()
      );

      const response = await apiClient.put(
        ENTITY_STORE_ROUTES.internal.ENTITY_MAINTAINERS_STOP('risk-score'),
        {
          headers: { ...INTERNAL_HEADERS, ...apiKeyHeader },
          responseType: 'json',
        }
      );

      expect(response.statusCode).toBe(403);
      expect(response.body.attributes).toMatchObject({
        missing_kibana_privileges: [ENGINE_DESCRIPTOR_CREATE_PRIVILEGE],
      });
    }
  );

  apiTest(
    'maintainers start - Should fail when user lacks management privileges',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
        getRoleWithoutSavedObjectCreate()
      );

      const response = await apiClient.put(
        ENTITY_STORE_ROUTES.internal.ENTITY_MAINTAINERS_START('risk-score'),
        {
          headers: { ...INTERNAL_HEADERS, ...apiKeyHeader },
          responseType: 'json',
        }
      );

      expect(response.statusCode).toBe(403);
      expect(response.body.attributes).toMatchObject({
        missing_kibana_privileges: [ENGINE_DESCRIPTOR_CREATE_PRIVILEGE],
      });
    }
  );

  apiTest(
    'maintainers run - Should fail when user lacks management privileges',
    async ({ apiClient, requestAuth }) => {
      const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
        getRoleWithoutSavedObjectCreate()
      );

      const response = await apiClient.post(
        ENTITY_STORE_ROUTES.internal.ENTITY_MAINTAINERS_RUN('risk-score'),
        {
          headers: { ...INTERNAL_HEADERS, ...apiKeyHeader },
          responseType: 'json',
        }
      );

      expect(response.statusCode).toBe(403);
      expect(response.body.attributes).toMatchObject({
        missing_kibana_privileges: [ENGINE_DESCRIPTOR_CREATE_PRIVILEGE],
      });
    }
  );
});
