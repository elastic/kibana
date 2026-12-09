/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { KibanaRole } from '@kbn/scout-security';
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

const notesRole = (notesPrivilege: 'all' | 'read'): KibanaRole => ({
  elasticsearch: { cluster: [], indices: [] },
  kibana: [
    {
      base: [],
      feature: { siemV5: ['all'], securitySolutionNotes: [notesPrivilege] },
      spaces: ['*'],
    },
  ],
});

apiTest.describe(
  'Bulk create alert notes',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    const runId = randomUUID().slice(0, 8);
    const alertIds = [`alert-a-${runId}`, `alert-b-${runId}`];
    let writerHeaders: Record<string, string>;
    let readerHeaders: Record<string, string>;

    apiTest.beforeAll(async ({ requestAuth }) => {
      const writer = await requestAuth.getApiKeyForCustomRole(notesRole('all'));
      writerHeaders = { ...writer.apiKeyHeader, ...INTERNAL_HEADERS };
      const reader = await requestAuth.getApiKeyForCustomRole(notesRole('read'));
      readerHeaders = { ...reader.apiKeyHeader, ...INTERNAL_HEADERS };
    });

    apiTest.afterAll(async ({ kbnClient }) => {
      const { data } = await kbnClient.request<{ notes: Array<{ noteId: string }> }>({
        method: 'GET',
        path: `${NOTE_URL}?documentIds=${alertIds.join('&documentIds=')}`,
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
  }
);
