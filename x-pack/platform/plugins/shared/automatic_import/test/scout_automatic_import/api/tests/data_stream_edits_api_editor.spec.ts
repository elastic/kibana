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
  EDITS_DATA_STREAM_ID,
  EDITS_INTEGRATION_ID,
  dataStreamsApiBasePath,
} from '../fixtures/api_test_constants';

const SAMPLES_INDEX = '.kibana-automatic-import-samples';
const INGEST_PIPELINE = { processors: [{ json: { field: 'message', target_field: 'scout' } }] };

apiTest.describe(
  'automatic_import data stream edits API (pipeline editor)',
  { tag: tags.stateful.all },
  () => {
    let headers: Record<string, string>;
    const dataStreamPath = `${dataStreamsApiBasePath(
      EDITS_INTEGRATION_ID
    )}/${EDITS_DATA_STREAM_ID}`;

    apiTest.beforeAll(async ({ apiServices, esClient, samlAuth }) => {
      await apiServices.autoImport.createCompletedDataStream({
        integrationId: EDITS_INTEGRATION_ID,
        dataStreamId: EDITS_DATA_STREAM_ID,
        samples: [
          '{"bytes":"10","rules":[{"port":"22"},{"port":"80"}]}',
          '{"bytes":"20","rules":[{"port":"443"}]}',
        ],
        ingestPipeline: INGEST_PIPELINE,
        fieldMapping: [
          { name: 'scout.bytes', type: 'keyword', is_ecs: false },
          { name: 'scout.rules.port', type: 'keyword', is_ecs: false },
        ],
      });
      await esClient.indices.refresh({ index: SAMPLES_INDEX });
      const { cookieHeader } = await samlAuth.asAutoImportPipelineEditor();
      headers = { ...COMMON_API_HEADERS, ...cookieHeader };
    });

    apiTest.afterAll(async ({ apiServices }) => {
      await apiServices.autoImport.cleanupIntegrations([EDITS_INTEGRATION_ID]);
    });

    apiTest(
      'saves a field type change and rejects a save from the replaced version',
      async ({ apiClient }) => {
        const before = await apiClient.get(`${dataStreamPath}/results`, {
          headers,
          responseType: 'json',
        });
        expect(before).toHaveStatusCode(200);
        const openedVersion: string = before.body.version;
        const changes = [
          { name: 'scout.bytes', type: 'long' },
          { name: 'scout.rules.port', type: 'long' },
        ];

        // A preview of the same edit saves nothing.
        const preview = await apiClient.put(`${dataStreamPath}/edits`, {
          headers,
          body: {
            ingest_pipeline: INGEST_PIPELINE,
            changes,
            version: openedVersion,
            dry_run: true,
          },
          responseType: 'json',
        });
        expect(preview).toHaveStatusCode(200);
        expect(preview.body.status).toBe('preview');
        const afterPreview = await apiClient.get(`${dataStreamPath}/results`, {
          headers,
          responseType: 'json',
        });
        expect(afterPreview.body.version).toBe(openedVersion);
        expect(afterPreview.body.field_type_overrides).toStrictEqual([]);

        const saved = await apiClient.put(`${dataStreamPath}/edits`, {
          headers,
          body: { ingest_pipeline: INGEST_PIPELINE, changes, version: openedVersion },
          responseType: 'json',
        });
        expect(saved).toHaveStatusCode(200);
        expect(saved.body.status).toBe('saved');
        expect(saved.body.version).not.toBe(openedVersion);

        const after = await apiClient.get(`${dataStreamPath}/results`, {
          headers,
          responseType: 'json',
        });
        expect(after).toHaveStatusCode(200);
        expect(after.body.field_type_overrides).toMatchObject([
          { name: 'scout.bytes', type: 'long' },
          { name: 'scout.rules.port', type: 'long' },
        ]);
        // Every element of the array of objects is converted, by a generated foreach.
        const ports = after.body.results.flatMap(
          (document: { scout?: { rules?: Array<{ port?: unknown }> } }) =>
            (document.scout?.rules ?? []).map(({ port }) => port)
        );
        expect([...ports].sort((a, b) => Number(a) - Number(b))).toStrictEqual([22, 80, 443]);
        const bytesMapping = after.body.field_mapping.find(
          ({ name }: { name: string }) => name === 'scout.bytes'
        );
        expect(bytesMapping?.type).toBe('long');
        const portMapping = after.body.field_mapping.find(
          ({ name }: { name: string }) => name === 'scout.rules.port'
        );
        expect(portMapping?.type).toBe('long');
        const bytes = after.body.results.map(
          (document: { scout?: { bytes?: unknown } }) => document.scout?.bytes
        );
        // Sample order isn't guaranteed.
        expect([...bytes].sort()).toStrictEqual([10, 20]);
        expect(after.body.ingest_pipeline.processors).toMatchObject(
          expect.arrayContaining([
            {
              convert: expect.objectContaining({
                field: 'scout.bytes',
                type: 'long',
                tag: 'automatic_import_field_type:scout.bytes',
              }),
            },
            {
              foreach: expect.objectContaining({
                field: 'scout.rules',
                tag: 'automatic_import_field_type:scout.rules.port',
              }),
            },
          ])
        );

        const stale = await apiClient.put(`${dataStreamPath}/edits`, {
          headers,
          body: {
            ingest_pipeline: INGEST_PIPELINE,
            changes: [{ name: 'scout.bytes', type: 'double' }],
            version: openedVersion,
          },
          responseType: 'json',
        });
        expect(stale).toHaveStatusCode(409);

        // The rejected save changed nothing.
        const afterStale = await apiClient.get(`${dataStreamPath}/results`, {
          headers,
          responseType: 'json',
        });
        expect(afterStale).toHaveStatusCode(200);
        expect(afterStale.body.version).toBe(saved.body.version);
        expect(afterStale.body.field_type_overrides).toMatchObject([
          { name: 'scout.bytes', type: 'long' },
          { name: 'scout.rules.port', type: 'long' },
        ]);
      }
    );
  }
);
