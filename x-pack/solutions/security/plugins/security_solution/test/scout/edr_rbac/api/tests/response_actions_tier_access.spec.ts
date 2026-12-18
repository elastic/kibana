/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import { getFileDataIndexName, getFileMetadataIndexName } from '@kbn/fleet-plugin/common';
import { PUBLIC_API_HEADERS } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import type { ResponseActionsApiCommandNames } from '../../../../../common/endpoint/service/response_actions/constants';
import { apiTest, responseActionRequests } from '../fixtures';

interface PostAuthzResponse {
  readonly statusCode: number;
  readonly message: string;
}

const HOST_NOT_ENROLLED: PostAuthzResponse = {
  statusCode: 400,
  message: 'The host does not have Elastic Defend integration installed',
};

/**
 * What each command answers once the authz check has let it through: no host is enrolled under the
 * test's id, `runscript` names a script that does not exist and `cancel` an action that does not.
 */
const EXPECTED_RESPONSES: Readonly<Record<ResponseActionsApiCommandNames, PostAuthzResponse>> = {
  isolate: HOST_NOT_ENROLLED,
  unisolate: HOST_NOT_ENROLLED,
  'kill-process': HOST_NOT_ENROLLED,
  'suspend-process': HOST_NOT_ENROLLED,
  'running-processes': HOST_NOT_ENROLLED,
  'get-file': HOST_NOT_ENROLLED,
  execute: HOST_NOT_ENROLLED,
  upload: HOST_NOT_ENROLLED,
  scan: HOST_NOT_ENROLLED,
  runscript: { statusCode: 400, message: 'Script with id [scout-script-id] not found' },
  cancel: { statusCode: 404, message: "Action with id 'scout-action-id' not found." },
  'memory-dump': HOST_NOT_ENROLLED,
};

/**
 * `admin` holds `application: '*'`; on Complete the tier includes every response action, so it
 * must pass the same check the analyst passes.
 */
const ROLES = ['endpoint_operations_analyst', 'admin'] as const;

const TO_HOST_FILE_METADATA_INDEX = getFileMetadataIndexName('endpoint', true);
const TO_HOST_FILE_DATA_INDEX = getFileDataIndexName('endpoint', true);

const endpointId = `scout-complete-${uuidv4()}`;
const requests = responseActionRequests(endpointId);

// One describe per role, each with its own setup, so failing to get one role's API key
// does not skip the other role's checks.
for (const role of ROLES) {
  apiTest.describe(
    `Response action APIs on Security Complete with Endpoint Complete as ${role}`,
    // Local serverless only, like the @skipInServerlessMKI Cypress test it replaces; not verified on MKI.
    { tag: ['@local-serverless-security_complete'] },
    () => {
      let authHeaders: Record<string, string> = {};

      apiTest.beforeAll(async ({ requestAuth }) => {
        const { apiKeyHeader } = await requestAuth.getApiKey(role);
        authHeaders = { ...PUBLIC_API_HEADERS, 'kbn-xsrf': 'scout', ...apiKeyHeader };
      });

      /**
       * `upload` stores its file before the host check fails, and the server's own clean-up of
       * that file deletes the chunks but fails on the metadata data stream, so the test removes
       * the files sent to its own id. The refresh keeps already deleted chunks out of the query.
       */
      apiTest.afterAll(async ({ esClient }) => {
        await esClient.indices.refresh({
          index: [TO_HOST_FILE_METADATA_INDEX, TO_HOST_FILE_DATA_INDEX],
          ignore_unavailable: true,
        });
        const { hits } = await esClient.search({
          index: TO_HOST_FILE_METADATA_INDEX,
          ignore_unavailable: true,
          size: 100,
          _source: false,
          query: { term: { 'file.Meta.target_agents': endpointId } },
        });
        const fileIds = hits.hits.flatMap(({ _id }) => (_id ? [_id] : []));

        if (fileIds.length === 0) {
          return;
        }

        await esClient.deleteByQuery({
          index: TO_HOST_FILE_DATA_INDEX,
          ignore_unavailable: true,
          refresh: true,
          query: { terms: { bid: fileIds } },
        });
        await esClient.deleteByQuery({
          index: TO_HOST_FILE_METADATA_INDEX,
          refresh: true,
          query: { ids: { values: fileIds } },
        });
      });

      for (const { command, path, body, headers } of requests) {
        const { statusCode, message } = EXPECTED_RESPONSES[command];

        apiTest(`allows ${command} past the authz check`, async ({ apiClient }) => {
          const response = await apiClient.post(path, {
            headers: { ...authHeaders, ...headers },
            body,
            responseType: 'json',
          });

          expect(response).toHaveStatusCode(statusCode);
          expect(response.body.message).toBe(message);
        });
      }
    }
  );
}
