/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEndpointArtifactsApiService, PUBLIC_API_HEADERS } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import {
  ENDPOINT_ARTIFACT_LISTS,
  EXCEPTION_LIST_URL,
  INTERNAL_EXCEPTIONS_LIST_ENSURE_CREATED_URL,
} from '@kbn/securitysolution-list-constants';
import { ExceptionListTypeEnum } from '@kbn/securitysolution-io-ts-list-types';
import { apiTest, ensureCreatedBody, INTERNAL_HEADERS, tags } from '../fixtures';

/**
 * No Scout suite uses the custom YARA signatures list, so this spec can delete
 * it without touching items another spec file asserts on. The other artifact
 * lists are created in the UI config's `global.setup.ts` and ensured first in
 * `artifact_list_ensure_created.spec.ts`, so this is the only test of the
 * route creating a list that does not exist yet, as an artifact page does on
 * load on a new deployment.
 *
 * Deleting the list also deletes its items, which on a shared Cloud deployment
 * may be real signatures, so the spec runs on local stacks only.
 */
const { id: listId } = ENDPOINT_ARTIFACT_LISTS.customYaraSignatures;
const listType = ExceptionListTypeEnum.ENDPOINT_CUSTOM_YARA_SIGNATURES;
const LOCAL_TAGS = [...tags.stateful.classic, ...tags.serverless.security.complete].filter((tag) =>
  tag.startsWith('@local-')
);

apiTest.describe(
  'Endpoint artifact list ensure-created route (missing list)',
  { tag: LOCAL_TAGS },
  () => {
    apiTest(
      'creates the list when it does not exist yet',
      async ({ apiClient, requestAuth, kbnClient, esClient, log }) => {
        const { apiKeyHeader } = await requestAuth.getApiKey('admin');
        const getList = () =>
          apiClient.get(`${EXCEPTION_LIST_URL}?list_id=${listId}&namespace_type=agnostic`, {
            headers: { ...apiKeyHeader, ...PUBLIC_API_HEADERS },
            responseType: 'json',
          });

        await getEndpointArtifactsApiService({ kbnClient, esClient, log }).deleteList(listId);
        expect(await getList()).toHaveStatusCode(404);

        const response = await apiClient.post(INTERNAL_EXCEPTIONS_LIST_ENSURE_CREATED_URL, {
          headers: { ...apiKeyHeader, ...INTERNAL_HEADERS },
          responseType: 'json',
          body: ensureCreatedBody(listId, listType),
        });

        expect(response).toHaveStatusCode(200);
        expect(response.body).toMatchObject({ list_id: listId, namespace_type: 'agnostic' });
        expect(await getList()).toHaveStatusCode(200);
      }
    );
  }
);
