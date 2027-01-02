/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { gunzipSync } from 'zlib';
import type { ApiClientFixture, KibanaRole, RoleApiCredentials } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { apiTest, testData, registerAiIndex, spaceScoped, withQuery } from '../fixtures';

const {
  AI_INDEX_COLLECTION_PATH,
  API_HEADERS,
  CONTEXT_ENGINE_READ,
  INTERNAL_API_HEADERS,
  aiIndexExportPath,
} = testData;

// Unique per run: a retried `beforeAll` runs against the same stack, where fixed names would 409.
const RUN_ID = randomUUID().slice(0, 8);
const ITEMS_INDEX = `ai-index-idx-scout-export-${RUN_ID}-items`;
const EMPTY_INDEX = `ai-index-idx-scout-export-${RUN_ID}-empty`;
// Deliberately never created: a just-registered AI Index has no backing store yet.
const MISSING_INDEX = `ai-index-idx-scout-export-${RUN_ID}-missing`;
const DATA_STREAM = `ai-index-ds-scout-export-${RUN_ID}`;
const ITEMS_AI_INDEX_ID = `scout-export-items-${RUN_ID}`;
const EMPTY_AI_INDEX_ID = `scout-export-empty-${RUN_ID}`;
const MISSING_AI_INDEX_ID = `scout-export-missing-index-${RUN_ID}`;
const DATA_STREAM_AI_INDEX_ID = `scout-export-ds-${RUN_ID}`;
const AI_INDEX_IDS = [
  ITEMS_AI_INDEX_ID,
  EMPTY_AI_INDEX_ID,
  MISSING_AI_INDEX_ID,
  DATA_STREAM_AI_INDEX_ID,
];

/** The fields an export carries, and the ones its lifecycle, space and user filters read. */
const MAPPINGS = {
  properties: {
    id: { type: 'keyword' },
    type: { type: 'keyword' },
    title: { type: 'keyword' },
    description: { type: 'text' },
    tags: { type: 'keyword' },
    content: { type: 'text' },
    updated_at: { type: 'date' },
    expires_at: { type: 'date' },
    user_id: { type: 'keyword' },
    governance: {
      properties: { lifecycle: { properties: { status: { type: 'keyword' } } } },
    },
    permissions: {
      properties: {
        kibana: {
          properties: {
            privileges: { type: 'nested', properties: { space: { type: 'keyword' } } },
          },
        },
      },
    },
  },
} as const;

/** Written out of `id` order: an export sorts by `id`, whatever order the items were indexed in. */
const ITEM_DOCS: Array<Record<string, unknown>> = [
  { id: 'h-bob', title: 'Bob only', user_id: 'bob' },
  {
    id: 'b-one-tag',
    type: 'fact.route',
    title: 'Route B',
    tags: ['solo'],
    content: 'Second',
    updated_at: '2026-12-02T10:00:00.000Z',
  },
  { id: 'd-deleted', title: 'Retired', governance: { lifecycle: { status: 'deleted' } } },
  {
    id: 'a-full',
    type: 'fact.route',
    title: 'Route A',
    description: 'The first route',
    tags: ['billing', 'errors'],
    content: 'First line\nsecond line',
    updated_at: '2026-12-01T10:00:00.000Z',
  },
  { id: 'e-expired', title: 'Stale', expires_at: '2000-01-01T00:00:00Z' },
  { id: 'c-bare' },
  { id: 'f-other-space', title: 'Elsewhere', ...spaceScoped(`other-space-${RUN_ID}`) },
  { id: 'g-alice', title: 'Alice only', user_id: 'alice' },
];

/**
 * Older copies of `b-one-tag` under other `_id`s. A plain index can hold two documents with one
 * `id`: an export carries the most recently updated one.
 */
const DUPLICATE_DOCS: Array<Record<string, unknown>> = [
  { id: 'b-one-tag', title: 'Route B, older', updated_at: '2026-11-01T10:00:00.000Z' },
  { id: 'b-one-tag', title: 'Route B, undated' },
];

const revision = (id: string, timestamp: string, extra: Record<string, unknown> = {}) => ({
  '@timestamp': timestamp,
  id,
  type: 'index_metadata',
  title: id,
  ...extra,
});

/** A data stream keeps every revision of a Knowledge Indicator; an export carries the latest. */
const REVISION_DOCS: Array<Record<string, unknown>> = [
  revision('revised', '2026-09-01T00:00:00Z', { title: 'revised-v1' }),
  revision('revised', '2026-09-02T00:00:00Z', { title: 'revised-v2' }),
  revision('retired', '2026-09-01T00:00:00Z'),
  revision('retired', '2026-09-02T00:00:00Z', { governance: { lifecycle: { status: 'deleted' } } }),
  revision('single', '2026-09-01T00:00:00Z'),
  // An export is keyed by the `id` field, so a document without one is left out.
  { '@timestamp': '2026-09-01T00:00:00Z', type: 'index_metadata', title: 'no-id' },
];

/** The documented caller: `contextEngine:read` plus ES `read` on the backing indices. */
const EXPORT_ROLE: KibanaRole = {
  elasticsearch: {
    cluster: [],
    indices: [{ names: ['ai-index-idx-scout-export-*', DATA_STREAM], privileges: ['read'] }],
  },
  kibana: [CONTEXT_ENGINE_READ],
};

/**
 * `contextEngine:read` in Kibana, but no privilege on the backing indices. Kibana authz lets the
 * request through: only the AI-Index-level readability check can stop it.
 */
const OTHER_INDEX_ROLE: KibanaRole = {
  elasticsearch: {
    cluster: [],
    indices: [{ names: [`ai-index-idx-scout-export-unrelated-${RUN_ID}-*`], privileges: ['read'] }],
  },
  kibana: [CONTEXT_ENGINE_READ],
};

/** Can read the backing indices and holds a Kibana privilege, but not one for Context Engine. */
const NO_CONTEXT_ENGINE_ROLE: KibanaRole = {
  elasticsearch: {
    cluster: [],
    indices: [{ names: ['ai-index-idx-scout-export-*'], privileges: ['read'] }],
  },
  kibana: [{ base: [], feature: { discover: ['read'] }, spaces: ['*'] }],
};

interface ExportedItem {
  id: string;
  [field: string]: unknown;
}

interface Snapshot {
  header: { snapshot: { ai_index: string; as_of: string } };
  items: ExportedItem[];
  end: { end: { items: number } };
}

// The `agent_builder` Scout config set pins `contextEngine:enabled=true` through `uiSettings.overrides`,
// which is read-only and applies to every space, so the tests never toggle it.
apiTest.describe('context engine AI index export API', { tag: tags.stateful.classic }, () => {
  let adminCredentials: RoleApiCredentials;
  let exportCredentials: RoleApiCredentials;
  let otherIndexCredentials: RoleApiCredentials;
  let noContextEngineCredentials: RoleApiCredentials;

  const internalHeaders = ({ apiKeyHeader }: RoleApiCredentials) => ({
    ...apiKeyHeader,
    ...INTERNAL_API_HEADERS,
  });

  /** Downloads an export and unpacks it: a gzip file of NDJSON. */
  const readSnapshot = async (apiClient: ApiClientFixture, path: string): Promise<Snapshot> => {
    const response = await apiClient.get(path, {
      headers: internalHeaders(exportCredentials),
      responseType: 'buffer',
    });
    expect(response).toHaveStatusCode(200);
    expect(response.headers['content-type']).toBe('application/gzip');

    const lines = gunzipSync(response.body as Buffer)
      .toString('utf8')
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line));
    return {
      header: lines[0],
      items: lines.slice(1, -1),
      end: lines[lines.length - 1],
    };
  };

  apiTest.beforeAll(async ({ requestAuth, esClient, apiClient }) => {
    adminCredentials = await requestAuth.getApiKey('admin');
    exportCredentials = await requestAuth.getApiKeyForCustomRole(EXPORT_ROLE);
    otherIndexCredentials = await requestAuth.getApiKeyForCustomRole(OTHER_INDEX_ROLE);
    noContextEngineCredentials = await requestAuth.getApiKeyForCustomRole(NO_CONTEXT_ENGINE_ROLE);

    await esClient.indices.create({ index: ITEMS_INDEX, mappings: MAPPINGS });
    await esClient.indices.create({ index: EMPTY_INDEX, mappings: MAPPINGS });
    await esClient.indices.createDataStream({ name: DATA_STREAM });

    for (const body of [
      registerAiIndex(ITEMS_AI_INDEX_ID, { type: 'index', value: ITEMS_INDEX }),
      registerAiIndex(EMPTY_AI_INDEX_ID, { type: 'index', value: EMPTY_INDEX }),
      registerAiIndex(MISSING_AI_INDEX_ID, { type: 'index', value: MISSING_INDEX }),
      registerAiIndex(DATA_STREAM_AI_INDEX_ID, { type: 'data_stream', value: DATA_STREAM }),
    ]) {
      const response = await apiClient.post(AI_INDEX_COLLECTION_PATH, {
        headers: { ...adminCredentials.apiKeyHeader, ...API_HEADERS },
        responseType: 'json',
        body,
      });
      expect(response).toHaveStatusCode(201);
    }

    const { errors } = await esClient.bulk({
      refresh: true,
      operations: [
        ...ITEM_DOCS.flatMap((doc) => [
          { index: { _index: ITEMS_INDEX, _id: String(doc.id) } },
          doc,
        ]),
        ...DUPLICATE_DOCS.flatMap((doc, i) => [
          { index: { _index: ITEMS_INDEX, _id: `${doc.id}-copy-${i}` } },
          doc,
        ]),
        ...REVISION_DOCS.flatMap((doc) => [{ create: { _index: DATA_STREAM } }, doc]),
      ],
    });
    expect(errors).toBe(false);
  });

  apiTest.afterAll(async ({ apiClient, esClient }) => {
    for (const id of AI_INDEX_IDS) {
      await apiClient.delete(`${AI_INDEX_COLLECTION_PATH}/${id}`, {
        headers: { ...adminCredentials.apiKeyHeader, ...API_HEADERS },
        responseType: 'json',
      });
    }
    await esClient.indices.delete({ index: [ITEMS_INDEX, EMPTY_INDEX] }, { ignore: [404] });
    await esClient.indices.deleteDataStream({ name: DATA_STREAM }, { ignore: [404] });
  });

  apiTest(
    'returns every live Knowledge Indicator in id order, between a snapshot line and an end line',
    async ({ apiClient }) => {
      const { header, items, end } = await readSnapshot(
        apiClient,
        aiIndexExportPath(ITEMS_AI_INDEX_ID)
      );

      const { as_of: asOf, ...snapshot } = header.snapshot;
      expect(snapshot).toStrictEqual({ ai_index: ITEMS_AI_INDEX_ID });
      expect(Object.keys(header)).toStrictEqual(['snapshot']);
      // An ISO 8601 timestamp, as Kibana writes one.
      expect(new Date(asOf).toISOString()).toBe(asOf);

      // The deleted, the expired and the other space's Knowledge Indicators are left out, and so
      // are the older copies of `b-one-tag`.
      expect(items).toStrictEqual([
        {
          id: 'a-full',
          type: 'fact.route',
          title: 'Route A',
          description: 'The first route',
          tags: ['billing', 'errors'],
          content: 'First line\nsecond line',
          updated_at: '2026-12-01T10:00:00.000Z',
        },
        {
          id: 'b-one-tag',
          type: 'fact.route',
          title: 'Route B',
          // One tag is still a list.
          tags: ['solo'],
          content: 'Second',
          updated_at: '2026-12-02T10:00:00.000Z',
        },
        // A field a Knowledge Indicator lacks is left out of its line.
        { id: 'c-bare' },
        { id: 'g-alice', title: 'Alice only' },
        { id: 'h-bob', title: 'Bob only' },
      ]);
      expect(end).toStrictEqual({ end: { items: 5 } });
    }
  );

  apiTest('limits the export to one user when user_id is given', async ({ apiClient }) => {
    const { items, end } = await readSnapshot(
      apiClient,
      withQuery(aiIndexExportPath(ITEMS_AI_INDEX_ID), { user_id: 'alice' })
    );

    // Alice's own Knowledge Indicator and the ones with no user, never Bob's.
    expect(items.map(({ id }) => id)).toStrictEqual(['a-full', 'b-one-tag', 'c-bare', 'g-alice']);
    expect(end).toStrictEqual({ end: { items: 4 } });
  });

  apiTest(
    'exports the latest revision of each Knowledge Indicator in a data stream',
    async ({ apiClient }) => {
      const { header, items, end } = await readSnapshot(
        apiClient,
        aiIndexExportPath(DATA_STREAM_AI_INDEX_ID)
      );

      expect(header.snapshot.ai_index).toBe(DATA_STREAM_AI_INDEX_ID);
      // `retired` was deleted by its latest revision, `revised` is exported once, and the document
      // without an `id` is left out.
      expect(items.map(({ id }) => id)).toStrictEqual(['revised', 'single']);
      expect(items[0]).toMatchObject({ id: 'revised', title: 'revised-v2' });
      expect(end).toStrictEqual({ end: { items: 2 } });
    }
  );

  apiTest(
    'exports an AI index that holds nothing as a file with no items',
    async ({ apiClient }) => {
      await apiTest.step('an empty backing index', async () => {
        const { header, items, end } = await readSnapshot(
          apiClient,
          aiIndexExportPath(EMPTY_AI_INDEX_ID)
        );

        expect(header.snapshot).toMatchObject({ ai_index: EMPTY_AI_INDEX_ID });
        expect(items).toStrictEqual([]);
        expect(end).toStrictEqual({ end: { items: 0 } });
      });

      await apiTest.step('a backing index that does not exist yet', async () => {
        const { header, items, end } = await readSnapshot(
          apiClient,
          aiIndexExportPath(MISSING_AI_INDEX_ID)
        );

        expect(header.snapshot).toMatchObject({ ai_index: MISSING_AI_INDEX_ID });
        expect(items).toStrictEqual([]);
        expect(end).toStrictEqual({ end: { items: 0 } });
      });
    }
  );

  apiTest('returns 404 for an unregistered AI index', async ({ apiClient }) => {
    const unknownId = `scout-export-unknown-${RUN_ID}`;
    const response = await apiClient.get(aiIndexExportPath(unknownId), {
      headers: internalHeaders(exportCredentials),
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(404);
    expect(response.body.message).toBe(`AI index '${unknownId}' not found`);
  });

  apiTest(
    'returns 403 when the caller holds no privilege on the backing index',
    async ({ apiClient }) => {
      const response = await apiClient.get(aiIndexExportPath(ITEMS_AI_INDEX_ID), {
        headers: internalHeaders(otherIndexCredentials),
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(403);
      expect(response.body.message).toContain(`AI index '${ITEMS_AI_INDEX_ID}' is not readable`);
    }
  );

  apiTest(
    'returns 403 when the caller lacks the Context Engine read privilege',
    async ({ apiClient }) => {
      const response = await apiClient.get(aiIndexExportPath(ITEMS_AI_INDEX_ID), {
        headers: internalHeaders(noContextEngineCredentials),
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(403);
    }
  );

  apiTest('rejects a parameter it does not take', async ({ apiClient }) => {
    const response = await apiClient.get(
      withQuery(aiIndexExportPath(ITEMS_AI_INDEX_ID), { limit: 10 }),
      { headers: internalHeaders(exportCredentials), responseType: 'json' }
    );

    expect(response).toHaveStatusCode(400);
  });
});
