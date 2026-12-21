/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { EsClient, KibanaRole, SamlAuth } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import {
  BULK_CREATE_ALERT_NOTES_LIMIT,
  BULK_CREATE_ALERT_NOTES_URL,
  MAX_NOTES_PER_DOCUMENT,
  NOTE_URL,
} from '../../../../../../common/constants';
import { apiTest, tags } from '../../fixtures';
import { PUBLIC_HEADERS } from '../../fixtures/constants';

interface BulkCreateResponse {
  created: Array<{ alert_id: string; note_id: string }>;
  errors: Array<{ alert_id: string; message: string; status_code: number }>;
}

const API_HEADERS = { ...PUBLIC_HEADERS, 'elastic-api-version': '2023-10-31' };

const ALERTS_ALIAS = '.alerts-security.alerts-default';

const ALERT_INDICES = ['.alerts-security*', '.internal.alerts-security*'];

const notesRole = (notesPrivilege: 'all' | 'read' | 'none', canReadAlerts = true): KibanaRole => ({
  elasticsearch: {
    cluster: [],
    indices: canReadAlerts ? [{ names: ALERT_INDICES, privileges: ['read'] }] : [],
  },
  kibana: [
    {
      base: [],
      feature: {
        siemV5: ['all'],
        ...(notesPrivilege === 'none' ? {} : { securitySolutionNotes: [notesPrivilege] }),
      },
      spaces: ['*'],
    },
  ],
});

/** Logs in right before use, because custom-role sessions share one role slot per worker. */
const headersFor = async (
  samlAuth: SamlAuth,
  role: KibanaRole
): Promise<Record<string, string>> => {
  const { cookieHeader } = await samlAuth.asInteractiveUser(role);
  return { ...cookieHeader, ...API_HEADERS };
};

const FILL_BATCH_SIZE = 20;

const SEED_INDEX = '.internal.alerts-security.alerts-default-000001';

const NOTES_READ_CHUNK_SIZE = 100;

const chunk = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size)
  );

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
    const fullAlertId = `full-${runId}`;
    const spareAlertId = `spare-${runId}`;
    const apiKeyAlertId = `api-key-${runId}`;
    const otherSpaceSeed = {
      alias: `.alerts-security.alerts-other-${runId}`,
      index: `.internal.alerts-security.alerts-other-${runId}-000001`,
    };
    const queryAlertIds = [`query-a-${runId}`, `query-b-${runId}`];
    const overLimitAlertIds = Array.from(
      { length: BULK_CREATE_ALERT_NOTES_LIMIT + 1 },
      (_, i) => `over-${runId}-${i}`
    );
    const multiBatchAlertIds = Array.from(
      { length: BULK_CREATE_ALERT_NOTES_LIMIT },
      (_, i) => `multi-${runId}-${i}`
    );
    const idsQuery = (ids: string[]) => ({ ids: { values: ids } });
    let createdSeedIndex = false;

    apiTest.beforeAll(async ({ esClient, kbnClient }) => {
      createdSeedIndex = await seedAlerts(esClient, alertIds);
      await seedAlerts(esClient, queryAlertIds);
      await seedAlerts(esClient, overLimitAlertIds);
      await seedAlerts(esClient, multiBatchAlertIds);
      await seedAlerts(esClient, [fullAlertId, spareAlertId, apiKeyAlertId]);
      await seedAlerts(esClient, [otherSpaceAlertId], otherSpaceSeed);

      // Fill the alert to the cap in parallel batches, as one by one would exceed the test timeout.
      for (let start = 0; start < MAX_NOTES_PER_DOCUMENT; start += FILL_BATCH_SIZE) {
        const batchSize = Math.min(FILL_BATCH_SIZE, MAX_NOTES_PER_DOCUMENT - start);
        await Promise.all(
          Array.from({ length: batchSize }, async (_, offset) => {
            const { data } = await kbnClient.request<BulkCreateResponse>({
              method: 'POST',
              path: BULK_CREATE_ALERT_NOTES_URL,
              headers: API_HEADERS,
              body: { notes: [{ alert_ids: [fullAlertId], note: `Fill ${start + offset}` }] },
            });
            if (data.created.length !== 1 || data.errors.length !== 0) {
              throw new Error(`Filling the alert with notes failed: ${JSON.stringify(data)}`);
            }
          })
        );
      }
    });

    apiTest.afterAll(async ({ esClient, kbnClient }) => {
      await esClient.deleteByQuery({
        index: ALERTS_ALIAS,
        query: idsQuery([
          ...alertIds,
          ...queryAlertIds,
          ...overLimitAlertIds,
          ...multiBatchAlertIds,
          fullAlertId,
          spareAlertId,
          apiKeyAlertId,
        ]),
        refresh: true,
        conflicts: 'proceed',
      });
      await esClient.indices.delete({ index: otherSpaceSeed.index, ignore_unavailable: true });
      if (createdSeedIndex) {
        await esClient.indices.delete({ index: SEED_INDEX, ignore_unavailable: true });
      }
      const noteDocumentIdGroups = [
        [
          ...alertIds,
          ...queryAlertIds,
          otherSpaceAlertId,
          spareAlertId,
          apiKeyAlertId,
          `missing-${runId}`,
        ],
        [fullAlertId],
        ...chunk(multiBatchAlertIds, NOTES_READ_CHUNK_SIZE),
      ];
      for (const documentIds of noteDocumentIdGroups) {
        const { data } = await kbnClient.request<{ notes: Array<{ noteId: string }> }>({
          method: 'GET',
          path: `${NOTE_URL}?perPage=${MAX_NOTES_PER_DOCUMENT}&documentIds=${documentIds.join(
            '&documentIds='
          )}`,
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
      }
    });

    apiTest('creates one attributed note per alert', async ({ apiClient, kbnClient, samlAuth }) => {
      const [firstAlertId, ...otherAlertIds] = alertIds;
      const expectedNotes = new Map([
        [firstAlertId, `First note ${runId}`],
        ...otherAlertIds.map((alertId): [string, string] => [alertId, `Bulk note ${runId}`]),
      ]);
      const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
        headers: await headersFor(samlAuth, notesRole('all')),
        responseType: 'json',
        body: {
          notes: [
            { alert_ids: [firstAlertId], note: `First note ${runId}` },
            { alert_ids: otherAlertIds, note: `Bulk note ${runId}` },
          ],
        },
      });

      expect(response.statusCode, JSON.stringify(response.body)).toBe(200);
      const { created, errors } = response.body as BulkCreateResponse;
      expect(errors).toHaveLength(0);
      expect(created.map(({ alert_id: id }) => id).sort()).toStrictEqual([...alertIds].sort());
      expect(new Set(created.map(({ note_id: id }) => id)).size).toBe(alertIds.length);

      const { data } = await kbnClient.request<{
        notes: Array<{
          noteId: string;
          eventId: string;
          note: string;
          createdBy: string;
          created: number;
        }>;
      }>({
        method: 'GET',
        path: `${NOTE_URL}?documentIds=${alertIds.join('&documentIds=')}`,
        headers: PUBLIC_HEADERS,
      });
      const createdIds = new Set(created.map(({ note_id: id }) => id));
      const notes = data.notes.filter(({ noteId }) => createdIds.has(noteId));
      expect(notes).toHaveLength(alertIds.length);
      for (const note of notes) {
        expect(note.note).toBe(expectedNotes.get(note.eventId));
        expect(note.createdBy.length).toBeGreaterThan(0);
        expect(note.createdBy).not.toBe('Unauthenticated');
        expect(note.created).toBeGreaterThan(0);
      }
    });

    apiTest(
      'creates notes for a caller authenticating with an API key',
      async ({ apiClient, requestAuth }) => {
        const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(notesRole('all'));
        const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
          headers: { ...apiKeyHeader, ...API_HEADERS },
          responseType: 'json',
          body: { notes: [{ alert_ids: [apiKeyAlertId], note: `API key note ${runId}` }] },
        });

        expect(response.statusCode, JSON.stringify(response.body)).toBe(200);
        const { created, errors } = response.body as BulkCreateResponse;
        expect(errors).toHaveLength(0);
        expect(created.map(({ alert_id: id }) => id)).toStrictEqual([apiKeyAlertId]);
      }
    );

    apiTest(
      'rejects an API key without the notes write privilege',
      async ({ apiClient, requestAuth }) => {
        const { apiKeyHeader } = await requestAuth.getApiKeyForCustomRole(notesRole('read'));
        const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
          headers: { ...apiKeyHeader, ...API_HEADERS },
          responseType: 'json',
          body: { notes: [{ alert_ids: [apiKeyAlertId], note: 'no privilege' }] },
        });

        expect(response.statusCode).toBe(403);
      }
    );

    apiTest(
      'makes notes from every bulk batch searchable as soon as the request returns',
      async ({ apiClient, kbnClient, samlAuth }) => {
        const note = `Multi batch note ${runId}`;
        const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
          headers: await headersFor(samlAuth, notesRole('all')),
          responseType: 'json',
          body: { notes: [{ alert_ids: multiBatchAlertIds, note }] },
        });

        expect(response.statusCode, JSON.stringify(response.body)).toBe(200);
        const { created, errors } = response.body as BulkCreateResponse;
        expect(errors).toHaveLength(0);
        expect(created).toHaveLength(multiBatchAlertIds.length);

        const responses = await Promise.all(
          chunk(multiBatchAlertIds, NOTES_READ_CHUNK_SIZE).map((documentIds) =>
            kbnClient.request<{ notes: Array<{ eventId: string; note: string }> }>({
              method: 'GET',
              path: `${NOTE_URL}?documentIds=${documentIds.join('&documentIds=')}`,
              headers: PUBLIC_HEADERS,
            })
          )
        );
        const notes = responses.flatMap(({ data }) => data.notes);
        expect(notes.every(({ note: text }) => text === note)).toBe(true);
        expect(notes.map(({ eventId }) => eventId).sort()).toStrictEqual(
          [...multiBatchAlertIds].sort()
        );
      }
    );

    apiTest('rejects a selection over the limit', async ({ apiClient, samlAuth }) => {
      const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
        headers: await headersFor(samlAuth, notesRole('all')),
        responseType: 'json',
        body: {
          notes: [
            {
              alert_ids: Array.from({ length: BULK_CREATE_ALERT_NOTES_LIMIT }, (_, i) => `x-${i}`),
              note: 'at the limit',
            },
            { alert_ids: ['one-more'], note: 'over the limit' },
          ],
        },
      });

      expect(response.statusCode).toBe(400);
    });

    apiTest('rejects an alert listed in two entries', async ({ apiClient, samlAuth }) => {
      const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
        headers: await headersFor(samlAuth, notesRole('all')),
        responseType: 'json',
        body: {
          notes: [
            { alert_ids: [alertIds[0]], note: 'first' },
            { alert_ids: [alertIds[0]], note: 'second' },
          ],
        },
      });

      expect(response.statusCode).toBe(400);
    });

    apiTest('rejects a user without the notes write privilege', async ({ apiClient, samlAuth }) => {
      const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
        headers: await headersFor(samlAuth, notesRole('read')),
        responseType: 'json',
        body: { notes: [{ alert_ids: alertIds, note: 'no privilege' }] },
      });

      expect(response.statusCode).toBe(403);
    });

    apiTest('rejects a user without any notes privilege', async ({ apiClient, samlAuth }) => {
      const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
        headers: await headersFor(samlAuth, notesRole('none')),
        responseType: 'json',
        body: { notes: [{ alert_ids: alertIds, note: 'no notes access' }] },
      });

      expect(response.statusCode).toBe(403);
    });

    apiTest(
      'reports an alert that already has the maximum number of notes and still notes the others',
      async ({ apiClient, samlAuth }) => {
        const headers = await headersFor(samlAuth, notesRole('all'));

        const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
          headers,
          responseType: 'json',
          body: { notes: [{ alert_ids: [fullAlertId, spareAlertId], note: `Cap ${runId}` }] },
        });

        expect(response.statusCode, JSON.stringify(response.body)).toBe(200);
        const { created, errors } = response.body as BulkCreateResponse;
        expect(created.map(({ alert_id: id }) => id)).toStrictEqual([spareAlertId]);
        expect(errors.map(({ alert_id: id }) => id)).toStrictEqual([fullAlertId]);
        expect(errors[0].status_code).toBe(403);
      }
    );

    apiTest(
      'reports nonexistent and other-space alerts as not found and creates no notes on them',
      async ({ apiClient, samlAuth }) => {
        const missingAlertId = `missing-${runId}`;
        const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
          headers: await headersFor(samlAuth, notesRole('all')),
          responseType: 'json',
          body: {
            notes: [
              {
                alert_ids: [alertIds[0], missingAlertId, otherSpaceAlertId],
                note: `Partial note ${runId}`,
              },
            ],
          },
        });

        expect(response.statusCode, JSON.stringify(response.body)).toBe(200);
        const { created, errors } = response.body as BulkCreateResponse;
        expect(created.map(({ alert_id: id }) => id)).toStrictEqual([alertIds[0]]);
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
      async ({ apiClient, samlAuth }) => {
        const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
          headers: await headersFor(samlAuth, notesRole('all', false)),
          responseType: 'json',
          body: { notes: [{ alert_ids: alertIds, note: `No alert read ${runId}` }] },
        });

        expect(response.statusCode, JSON.stringify(response.body)).toBe(200);
        const { created, errors } = response.body as BulkCreateResponse;
        expect(created).toHaveLength(0);
        expect(errors.map(({ status_code: code }) => code)).toStrictEqual([404, 404]);
      }
    );

    apiTest('creates one note per alert the query matches', async ({ apiClient, samlAuth }) => {
      const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
        headers: await headersFor(samlAuth, notesRole('all')),
        responseType: 'json',
        body: { query: idsQuery(queryAlertIds), note: `Query note ${runId}` },
      });

      expect(response.statusCode, JSON.stringify(response.body)).toBe(200);
      const { created, errors } = response.body as BulkCreateResponse;
      expect(errors).toHaveLength(0);
      expect(created.map(({ alert_id: id }) => id).sort()).toStrictEqual([...queryAlertIds].sort());
    });

    apiTest('resolves a query on a runtime field', async ({ apiClient, samlAuth }) => {
      const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
        headers: await headersFor(samlAuth, notesRole('all')),
        responseType: 'json',
        body: {
          query: {
            bool: {
              filter: [idsQuery(queryAlertIds), { term: { 'custom.marker': 'first' } }],
            },
          },
          runtime_fields: { 'custom.marker': 'keyword' },
          note: `Runtime field note ${runId}`,
        },
      });

      expect(response.statusCode, JSON.stringify(response.body)).toBe(200);
      const { created } = response.body as BulkCreateResponse;
      expect(created.map(({ alert_id: id }) => id)).toStrictEqual([queryAlertIds[0]]);
    });

    apiTest(
      'rejects a query over the limit and creates no notes',
      async ({ apiClient, kbnClient, samlAuth }) => {
        const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
          headers: await headersFor(samlAuth, notesRole('all')),
          responseType: 'json',
          body: { query: idsQuery(overLimitAlertIds), note: 'over the limit' },
        });
        expect(response.statusCode).toBe(400);

        const { data } = await kbnClient.request<{ totalCount: number }>({
          method: 'GET',
          path: `${NOTE_URL}?documentIds=${overLimitAlertIds.slice(0, 5).join('&documentIds=')}`,
          headers: PUBLIC_HEADERS,
        });
        expect(data.totalCount).toBe(0);
      }
    );

    apiTest('rejects a request with both notes and query', async ({ apiClient, samlAuth }) => {
      const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
        headers: await headersFor(samlAuth, notesRole('all')),
        responseType: 'json',
        body: {
          notes: [{ alert_ids: alertIds, note: 'invalid' }],
          query: idsQuery(queryAlertIds),
        },
      });

      expect(response.statusCode).toBe(400);
    });

    apiTest(
      'returns no notes and no errors for a query that matches no alerts',
      async ({ apiClient, samlAuth }) => {
        const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
          headers: await headersFor(samlAuth, notesRole('all')),
          responseType: 'json',
          body: { query: idsQuery([`no-match-${runId}`]), note: 'no match' },
        });

        expect(response.statusCode, JSON.stringify(response.body)).toBe(200);
        expect(response.body).toStrictEqual({ created: [], errors: [] });
      }
    );

    apiTest(
      'rejects a query from a user without the notes write privilege',
      async ({ apiClient, samlAuth }) => {
        const response = await apiClient.post(BULK_CREATE_ALERT_NOTES_URL, {
          headers: await headersFor(samlAuth, notesRole('read')),
          responseType: 'json',
          body: { query: idsQuery(queryAlertIds), note: 'no privilege' },
        });

        expect(response.statusCode).toBe(403);
      }
    );
  }
);
