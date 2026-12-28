/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import { INTERNAL_EXCEPTIONS_LIST_ENSURE_CREATED_URL } from '@kbn/securitysolution-list-constants';
import { ARTIFACT_TAB_CASES } from '../../ui/fixtures/artifact_tabs_test_data';
import { getArtifactReadOnlyRole } from '../../ui/fixtures/roles';
import {
  apiTest,
  ensureArtifactListsExist,
  ensureCreatedBody,
  INTERNAL_HEADERS,
  tags,
} from '../fixtures';

/** Kibana access without any Security feature, so without the lists API privilege. */
const NO_SECURITY_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { discover: ['read'] }, spaces: ['*'] }],
};

/**
 * Every artifact page calls this route on load to make sure its list exists,
 * so a read-only user must be able to call it: the route must only require
 * `lists-read`, or every READ user gets an error on the artifact pages. The
 * UI READ tests log in with roles that also have write privileges, so they
 * would not catch a route that started requiring `lists-all`.
 *
 * The route answers 200 with the existing list when it is already there
 * (`ignoreExisting`), after the privilege check, so this is safe to run
 * against lists other tests use. The lists are ensured first as the admin:
 * when a list is missing, the route tries to create it, and a read-only user
 * gets 403 because that writes the list saved object.
 */
apiTest.describe(
  'Endpoint artifact list ensure-created route',
  // Stateful only: these are custom roles, and serverless tests use predefined
  // project roles. The only read-only one, `viewer`, is covered for endpoint
  // exceptions in `artifact_list_ensure_created_viewer.spec.ts`.
  { tag: tags.stateful.classic },
  () => {
    apiTest.beforeAll(async ({ kbnClient, esClient, log }) => {
      await ensureArtifactListsExist({ kbnClient, esClient, log }, ARTIFACT_TAB_CASES);
    });

    for (const { title, listId, listType, privilegePrefix } of ARTIFACT_TAB_CASES) {
      apiTest(
        `${title}: a user with only the artifact READ privilege can ensure the list exists`,
        async ({ apiClient, requestAuth }) => {
          const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
            getArtifactReadOnlyRole(privilegePrefix)
          );

          const response = await apiClient.post(INTERNAL_EXCEPTIONS_LIST_ENSURE_CREATED_URL, {
            headers: { ...apiKeyHeader, ...INTERNAL_HEADERS },
            responseType: 'json',
            body: ensureCreatedBody(listId, listType),
          });

          expect(response).toHaveStatusCode(200);
          expect(response.body).toMatchObject({ list_id: listId, namespace_type: 'agnostic' });
        }
      );
    }

    apiTest(
      'a user without Security access cannot call the route',
      async ({ apiClient, requestAuth }) => {
        const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(NO_SECURITY_ROLE);
        const { listId, listType } = ARTIFACT_TAB_CASES[0];

        const response = await apiClient.post(INTERNAL_EXCEPTIONS_LIST_ENSURE_CREATED_URL, {
          headers: { ...apiKeyHeader, ...INTERNAL_HEADERS },
          responseType: 'json',
          body: ensureCreatedBody(listId, listType),
        });

        expect(response).toHaveStatusCode(403);
      }
    );
  }
);
