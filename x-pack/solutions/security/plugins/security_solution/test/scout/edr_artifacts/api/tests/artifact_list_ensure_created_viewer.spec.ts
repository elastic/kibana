/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/api';
import { INTERNAL_EXCEPTIONS_LIST_ENSURE_CREATED_URL } from '@kbn/securitysolution-list-constants';
import { getArtifactTabCase } from '../../ui/fixtures/artifact_tabs_test_data';
import {
  apiTest,
  ensureArtifactListsExist,
  ensureCreatedBody,
  INTERNAL_HEADERS,
  tags,
} from '../fixtures';

const endpointExceptions = getArtifactTabCase('endpointExceptions');

/**
 * Serverless counterpart of `artifact_list_ensure_created.spec.ts`, which uses
 * custom roles. The `viewer` project role reads endpoint exceptions
 * (`endpoint_exceptions_read`) and has no write privilege on any artifact, so
 * it is a read-only user for the route. As there, the list is ensured first
 * as the admin.
 */
apiTest.describe(
  'Endpoint artifact list ensure-created route (serverless read-only role)',
  { tag: tags.serverless.security.complete },
  () => {
    apiTest.beforeAll(async ({ kbnClient, esClient, log }) => {
      await ensureArtifactListsExist({ kbnClient, esClient, log }, [endpointExceptions]);
    });

    apiTest(
      'a viewer can ensure the endpoint exceptions list exists',
      async ({ apiClient, requestAuth }) => {
        const { listId, listType } = endpointExceptions;
        const { apiKeyHeader } = await requestAuth.getApiKey('viewer');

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
);
