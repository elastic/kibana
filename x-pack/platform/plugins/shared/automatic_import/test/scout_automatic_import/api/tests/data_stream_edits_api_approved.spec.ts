/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { autoImportApiTest as apiTest, COMMON_API_HEADERS } from '../fixtures';
import {
  APPROVED_EDITS_INTEGRATION_ID,
  EDITS_DATA_STREAM_ID,
  INTEGRATION_API_BASE_PATH,
  dataStreamsApiBasePath,
} from '../fixtures/api_test_constants';

const SAMPLES_INDEX = '.kibana-automatic-import-samples';
const INGEST_PIPELINE = { processors: [{ json: { field: 'message', target_field: 'scout' } }] };
const BREAKING_PIPELINE = {
  processors: [...INGEST_PIPELINE.processors, { remove: { field: 'scout.bytes' } }],
};

apiTest.describe(
  'automatic_import data stream edits API after approval (manager)',
  { tag: tags.stateful.all },
  () => {
    let headers: Record<string, string>;
    const dataStreamPath = `${dataStreamsApiBasePath(
      APPROVED_EDITS_INTEGRATION_ID
    )}/${EDITS_DATA_STREAM_ID}`;

    apiTest.beforeAll(async ({ apiServices, esClient, samlAuth }) => {
      await apiServices.autoImport.createCompletedDataStream({
        integrationId: APPROVED_EDITS_INTEGRATION_ID,
        dataStreamId: EDITS_DATA_STREAM_ID,
        samples: ['{"bytes":"10","label":"a"}', '{"bytes":"20","label":"b"}'],
        ingestPipeline: INGEST_PIPELINE,
        fieldMapping: [
          { name: 'scout.bytes', type: 'keyword', is_ecs: false },
          { name: 'scout.label', type: 'keyword', is_ecs: false },
        ],
      });
      await esClient.indices.refresh({ index: SAMPLES_INDEX });
      const { cookieHeader } = await samlAuth.asAutoImportManager();
      headers = { ...COMMON_API_HEADERS, ...cookieHeader };
    });

    apiTest.afterAll(async ({ apiServices }) => {
      await apiServices.autoImport.cleanupIntegrations([APPROVED_EDITS_INTEGRATION_ID]);
    });

    apiTest(
      'needs acknowledgement to save an edit that removes an approved field',
      async ({ apiClient }) => {
        const approve = await apiClient.post(
          `${INTEGRATION_API_BASE_PATH}/${APPROVED_EDITS_INTEGRATION_ID}/approve`,
          { headers, body: { version: '1.0.0', categories: ['security'] }, responseType: 'json' }
        );
        expect(approve).toHaveStatusCode(200);

        const before = await apiClient.get(`${dataStreamPath}/results`, {
          headers,
          responseType: 'json',
        });
        expect(before).toHaveStatusCode(200);
        expect(before.body.data_stream_approved).toBe(true);

        const unacknowledged = await apiClient.put(`${dataStreamPath}/edits`, {
          headers,
          body: { ingest_pipeline: BREAKING_PIPELINE, changes: [], version: before.body.version },
          responseType: 'json',
        });
        expect(unacknowledged).toHaveStatusCode(200);
        expect(unacknowledged.body.status).toBe('failure');
        expect(unacknowledged.body.removed_approved_fields).toStrictEqual(['scout.bytes']);

        const unchanged = await apiClient.get(`${dataStreamPath}/results`, {
          headers,
          responseType: 'json',
        });
        expect(unchanged.body.version).toBe(before.body.version);
        const stillApproved = await apiClient.get(
          `${INTEGRATION_API_BASE_PATH}/${APPROVED_EDITS_INTEGRATION_ID}`,
          { headers, responseType: 'json' }
        );
        expect(stillApproved).toHaveStatusCode(200);
        expect(stillApproved.body.integrationResponse.status).toBe('approved');

        const acknowledged = await apiClient.put(`${dataStreamPath}/edits`, {
          headers,
          body: {
            ingest_pipeline: BREAKING_PIPELINE,
            changes: [],
            version: before.body.version,
            acknowledge_breaking_changes: true,
          },
          responseType: 'json',
        });
        expect(acknowledged).toHaveStatusCode(200);
        expect(acknowledged.body.status).toBe('saved');

        const after = await apiClient.get(`${dataStreamPath}/results`, {
          headers,
          responseType: 'json',
        });
        expect(after.body.version).not.toBe(before.body.version);
        expect(after.body.ingest_pipeline).toStrictEqual(BREAKING_PIPELINE);
        // The data stream stays locked to the approved types, including the removed field.
        expect(after.body.data_stream_approved).toBe(true);
        const removedApprovedType = after.body.approved_field_types.find(
          ({ name }: { name: string }) => name === 'scout.bytes'
        );
        expect(removedApprovedType?.type).toBe('keyword');

        // A saved change sends the integration back for approval.
        const integration = await apiClient.get(
          `${INTEGRATION_API_BASE_PATH}/${APPROVED_EDITS_INTEGRATION_ID}`,
          { headers, responseType: 'json' }
        );
        expect(integration).toHaveStatusCode(200);
        expect(integration.body.integrationResponse.status).toBe('completed');
      }
    );
  }
);
