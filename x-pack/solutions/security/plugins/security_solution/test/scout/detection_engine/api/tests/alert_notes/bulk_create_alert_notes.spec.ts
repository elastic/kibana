/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { EsClient, KibanaRole } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import {
  BULK_CREATE_ALERT_NOTES_LIMIT,
  BULK_CREATE_ALERT_NOTES_URL,
  NOTE_URL,
} from '../../../../../../common/constants';
import { apiTest, tags } from '../../fixtures';
import { PUBLIC_HEADERS } from '../../fixtures/constants';

interface BulkCreateResponse {
  created: Array<{ noteId: string; eventId: string; createdBy: string; created: number }>;
  errors: Array<{ alert_id: string; message: string; status_code: number }>;
}

const INTERNAL_HEADERS = { ...PUBLIC_HEADERS, 'elastic-api-version': '1' };

const ALERTS_ALIAS = '.alerts-security.alerts-default';

const ALERT_INDICES = ['.alerts-security*', '.internal.alerts-security*'];

const notesRole = (notesPrivilege: 'all' | 'read', canReadAlerts = true): KibanaRole => ({
  elasticsearch: {
    cluster: [],
    indices: canReadAlerts ? [{ names: ALERT_INDICES, privileges: ['read'] }] : [],
  },
  kibana: [
    {
      base: [],
      feature: { siemV5: ['all'], securitySolutionNotes: [notesPrivilege] },
      spaces: ['*'],
    },
  ],
});

const SEED_INDEX = '.internal.alerts-security.alerts-default-000001';

/** Returns true when it had to create the alerts index, so the caller can remove it. */
const seedAlerts = async (
  esClient: EsClient,
  ids: string[],
  { alias, index }: { alias: string; index: string } = { alias: ALERTS_ALIAS, index: SEED_INDEX }
): Promise<boolean> => {
  const createdIndex = !(await esClient.indices.exists({ index: alias }));
  if (createdIndex) {
    await esClient.indices.create({ index, aliases: { [alias]: { is_write_index: true } } });
  }
  const response = await esClient.bulk({
    refresh: 'wait_for',
    operations: ids.flatMap((id, position) => [
      { create: { _index: alias, _id: id } },
      {
        '@timestamp': new Date().toISOString(),
        'kibana.alert.uuid': id,
        'kibana.alert.workflow_status': 'open',
        'custom.marker': position === 0 ? 'first' : 'other',
      },
    ]),
  });
  if (response.errors) {
    throw new Error(`Seeding alerts failed: ${JSON.stringify(response.items)}`);
  }
  return createdIndex;
};

apiTest.describe(
  'Bulk create alert notes',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    const runId = randomUUID().slice(0, 8);
    const alertIds = [`alert-a-${runId}`, `alert-b-${runId}`];
    const otherSpaceAlertId = `other-space-${runId}`;
    const otherSpaceSeed = {
      alias: `.alerts-security.alerts-other-${runId}`,
      index: `.internal.alerts-security.alerts-other-${runId}-000001`,
    };
    const idsQuery = (ids: string[]) => ({ ids: { values: ids } });
    let writerHeaders: Record<string, string>;
    let readerHeaders: Record<string, string>;
    let noAlertReadHeaders: Record<string, string>;
    let createdSeedIndex = false;

    apiTest.beforeAll(async ({ esClient, requestAuth }) => {
      createdSeedIndex = await seedAlerts(esClient, alertIds);
      await seedAlerts(esClient, [otherSpaceAlertId], otherSpaceSeed);
      const writer = await requestAuth.getApiKeyForCustomRole(notesRole('all'));
      writerHeaders = { ...writer.apiKeyHeader, ...INTERNAL_HEADERS };
      const reader = await requestAuth.getApiKeyForCustomRole(notesRole('read'));
      readerHeaders = { ...reader.apiKeyHeader, ...INTERNAL_HEADERS };
      const noAlertRead = await requestAuth.getApiKeyForCustomRole(notesRole('all', false));
      noAlertReadHeaders = { ...noAlertRead.apiKeyHeader, ...INTERNAL_HEADERS };
    });

    apiTest.afterAll(async ({ esClient, kbnClient }) => {
      await esClient.deleteByQuery({
        index: ALERTS_ALIAS,
        query: idsQuery(alertIds),
        refresh: true,
        conflicts: 'proceed',
      });
      await esClient.indices.delete({ index: otherSpaceSeed.index, ignore_unavailable: true });
      if (createdSeedIndex) {
        await esClient.indices.delete({ index: SEED_INDEX, ignore_unavailable: true });
      }
      const noteDocumentIds = [...alertIds, otherSpaceAlertId, `missing-${runId}`];
      const { data } = await kbnClient.request<{ notes: Array<{ noteId: string }> }>({
        method: 'GET',
        path: `${NOTE_URL}?perPage=100&documentIds=${noteDocumentIds.join('&documentIds=')}`,
        headers: PUBLIC_HEADERS,
      });
      const noteIds = data.notes.map(({ noteId }) => noteId);
      if (noteIds.length) {
        await kbnClient.request({
          method: 'DELETE',
          path: NOTE_URL,
          headers: PUBLIC_HEADERS,
          body: { noteIds },
        });
      }
    });

    apiTest('creates one attributed note per alert', async ({ apiClient }) => {
      const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
        headers: writerHeaders,
        responseType: 'json',
        body: { alert_ids: alertIds, note: `Bulk note ${runId}` },
      });

      expect(response.statusCode, JSON.stringify(response.body)).toBe(200);
      const { created, errors } = response.body as BulkCreateResponse;
      expect(errors).toHaveLength(0);
      expect(created.map(({ eventId }) => eventId).sort()).toStrictEqual([...alertIds].sort());
      expect(new Set(created.map(({ noteId }) => noteId)).size).toBe(alertIds.length);
      for (const note of created) {
        expect(note.createdBy.length).toBeGreaterThan(0);
        expect(note.createdBy).not.toBe('Unauthenticated');
        expect(note.created).toBeGreaterThan(0);
      }
    });

    apiTest('rejects a selection over the limit', async ({ apiClient }) => {
      const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
        headers: writerHeaders,
        responseType: 'json',
        body: {
          alert_ids: Array.from({ length: BULK_CREATE_ALERT_NOTES_LIMIT + 1 }, (_, i) => `x-${i}`),
          note: 'over the limit',
        },
      });

      expect(response.statusCode).toBe(400);
    });

    apiTest('rejects a user without the notes write privilege', async ({ apiClient }) => {
      const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
        headers: readerHeaders,
        responseType: 'json',
        body: { alert_ids: alertIds, note: 'no privilege' },
      });

      expect(response.statusCode).toBe(403);
    });

    apiTest(
      'reports nonexistent and other-space alerts as not found and creates no notes on them',
      async ({ apiClient }) => {
        const missingAlertId = `missing-${runId}`;
        const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
          headers: writerHeaders,
          responseType: 'json',
          body: {
            alert_ids: [alertIds[0], missingAlertId, otherSpaceAlertId],
            note: `Partial note ${runId}`,
          },
        });

        expect(response.statusCode, JSON.stringify(response.body)).toBe(200);
        const { created, errors } = response.body as BulkCreateResponse;
        expect(created.map(({ eventId }) => eventId)).toStrictEqual([alertIds[0]]);
        expect(
          errors.map(({ alert_id: id, status_code: code }) => [id, code]).sort()
        ).toStrictEqual(
          [
            [missingAlertId, 404],
            [otherSpaceAlertId, 404],
          ].sort()
        );
      }
    );

    apiTest(
      'creates no notes for a user with notes write but no alert read',
      async ({ apiClient }) => {
        const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
          headers: noAlertReadHeaders,
          responseType: 'json',
          body: { alert_ids: alertIds, note: `No alert read ${runId}` },
        });

        expect(response.statusCode, JSON.stringify(response.body)).toBe(200);
        const { created, errors } = response.body as BulkCreateResponse;
        expect(created).toHaveLength(0);
        expect(errors.map(({ status_code: code }) => code)).toStrictEqual([404, 404]);
      }
    );
  }
);
