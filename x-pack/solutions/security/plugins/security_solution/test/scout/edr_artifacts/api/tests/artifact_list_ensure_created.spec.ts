/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import {
  ENDPOINT_ARTIFACT_LISTS,
  INTERNAL_EXCEPTIONS_LIST_ENSURE_CREATED_URL,
} from '@kbn/securitysolution-list-constants';
import { ARTIFACT_TAB_CASES } from '../../ui/fixtures/artifact_tabs_test_data';
import { getArtifactRole } from '../../ui/fixtures/roles';
import { apiTest, tags } from '../fixtures';

/** Same headers and version the artifact pages' `ExceptionsListApiClient` sends. */
const INTERNAL_HEADERS = {
  'kbn-xsrf': 'scout',
  'x-elastic-internal-origin': 'kibana',
  'elastic-api-version': '1',
};

/** Kibana access without any Security feature, so without the lists API privilege. */
const NO_SECURITY_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [{ base: [], feature: { discover: ['read'] }, spaces: ['*'] }],
};

const listDefinitions = Object.values(ENDPOINT_ARTIFACT_LISTS);

const ensureCreatedBody = (listId: string, type: string) => {
  const definition = listDefinitions.find(({ id }) => id === listId);
  return {
    list_id: listId,
    type,
    name: definition?.name ?? listId,
    description: definition?.description ?? listId,
    namespace_type: 'agnostic',
  };
};

/**
 * Every artifact page calls this route on load to make sure its list exists,
 * so a user with only the artifact READ privilege must be able to call it:
 * otherwise a READ user opening a page whose list was never created gets an
 * error instead of the empty state. The UI suites cannot cover that case
 * without deleting a list other spec files use.
 *
 * The route answers 200 with the existing list when it is already there
 * (`ignoreExisting`), after the privilege check, so this is safe to run
 * against lists other tests use. It only accepts the endpoint artifact list
 * ids, so a throwaway list id is not an option.
 */
apiTest.describe(
  'Endpoint artifact list ensure-created route',
  // There is no serverless role that can read artifacts without write privilege.
  { tag: tags.stateful.classic },
  () => {
    for (const { title, listId, listType, privilegePrefix } of ARTIFACT_TAB_CASES) {
      apiTest(
        `${title}: a user with the artifact READ privilege can ensure the list exists`,
        async ({ apiClient, requestAuth }) => {
          const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(
            getArtifactRole(privilegePrefix, 'read')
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
