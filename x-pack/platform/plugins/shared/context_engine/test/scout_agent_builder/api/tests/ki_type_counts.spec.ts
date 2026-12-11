/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { KibanaRole, RoleApiCredentials } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import {
  MAX_KI_TYPE_COUNTS_PATTERNS,
  MAX_KI_TYPE_FILTER_LENGTH,
} from '../../../../common/constants';
import { apiTest, registerAiIndex, testData } from '../fixtures';

const {
  AI_INDEX_COLLECTION_PATH,
  API_HEADERS,
  CONTEXT_ENGINE_READ,
  INTERNAL_API_HEADERS,
  kiListPath,
} = testData;
const RUN_ID = randomUUID().slice(0, 8);
const AI_INDEX_ID = `scout_ki_type_counts_${RUN_ID}`;
const DEST = `ai-index-idx-scout-ki-type-counts-${RUN_ID}`;
const EMPTY_AI_INDEX_ID = `scout_ki_type_counts_empty_${RUN_ID}`;
const EMPTY_DEST = `ai-index-idx-scout-ki-type-counts-empty-${RUN_ID}`;

const PAST = '2000-01-01T00:00:00Z';
const LONG_TYPE = 'x'.repeat(300);

const NO_INDEX_READ_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [CONTEXT_ENGINE_READ],
};

const MAPPINGS = {
  properties: {
    '@timestamp': { type: 'date' },
    id: { type: 'keyword' },
    type: { type: 'keyword' },
    title: { type: 'text' },
    expires_at: { type: 'date' },
    governance: {
      properties: {
        lifecycle: { properties: { status: { type: 'keyword' } } },
      },
    },
  },
} as const;

interface KiDoc {
  id: string;
  type?: string | string[];
  title?: string;
  timestamp?: string;
  expiresAt?: string;
  status?: 'deleted';
}

const kiDoc = ({ id, type, title, timestamp, expiresAt, status }: KiDoc) => ({
  '@timestamp': timestamp ?? '2026-09-01T00:00:00Z',
  id,
  title: title ?? `${id} doc`,
  ...(type !== undefined ? { type } : {}),
  ...(expiresAt ? { expires_at: expiresAt } : {}),
  ...(status ? { governance: { lifecycle: { status } } } : {}),
});

const typed = (type: string, count: number, extra: Partial<KiDoc> = {}): KiDoc[] =>
  Array.from({ length: count }, (_, i) => ({ id: `${type}-${i + 1}`, type, ...extra }));

const KI_DOCS: Array<{ docId: string; doc: KiDoc }> = [
  ...typed('alpha', 3),
  { id: 'alpha-refund', type: 'alpha', title: 'Refund policy' },
  { id: 'multi', type: ['omega', 'alpha'] },
  ...typed('beta', 4),
  ...typed('gamma', 3),
  ...typed('delta', 1),
  { id: 'retyped', type: 'epsilon', title: 'Old revision', timestamp: '2026-08-01T00:00:00Z' },
  ...typed('epsilon', 2),
  { id: 'zeta-refund', type: 'zeta', title: 'Refund steps' },
  { id: 'no-type', title: 'Refund notes' },
  { id: 'empty-type', type: '' },
  { id: 'long-type', type: LONG_TYPE },
  { id: 'fact-one', type: 'fact.one' },
  { id: 'fact-two', type: 'fact.two' },
  { id: 'deleted-typed', type: 'orphan', status: 'deleted' as const },
  { id: 'alpha-expired', type: 'alpha', expiresAt: PAST },
  { id: 'zeta-expired', type: 'zeta', expiresAt: PAST },
]
  .map((doc) => ({ docId: doc.id, doc }))
  .concat({
    docId: 'retyped-new',
    doc: { id: 'retyped', type: 'delta', title: 'New revision', timestamp: '2026-09-02T00:00:00Z' },
  });

interface TypeCountsResponse {
  types: Array<{ type: string; count: number }>;
  truncated: boolean;
  total: number;
  untyped: number;
}

const toQuery = (params: Record<string, string | number | string[]>): string => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const item of [value].flat()) {
      search.append(key, String(item));
    }
  }
  return search.toString();
};

const typeCountsPath = (
  aiIndexId: string,
  params: Record<string, string | number | string[]> = {}
) => `${kiListPath(aiIndexId)}/_type_counts?${toQuery(params)}`;

const counts = ({ types }: TypeCountsResponse) =>
  types.map(({ type, count }) => `${type}=${count}`).join(',');

// agent_builder Scout config pins contextEngine:enabled through uiSettings.overrides.
apiTest.describe('context engine KI type counts', { tag: tags.stateful.classic }, () => {
  let adminApiCredentials: RoleApiCredentials;
  let adminInternalHeaders: Record<string, string>;
  let noIndexReadCredentials: RoleApiCredentials;

  apiTest.beforeAll(async ({ requestAuth, esClient, apiClient }) => {
    adminApiCredentials = await requestAuth.getApiKey('admin');
    adminInternalHeaders = { ...INTERNAL_API_HEADERS, ...adminApiCredentials.apiKeyHeader };
    noIndexReadCredentials = await requestAuth.getApiKeyForCustomRole(NO_INDEX_READ_ROLE);

    for (const [aiIndexId, dest] of [
      [AI_INDEX_ID, DEST],
      [EMPTY_AI_INDEX_ID, EMPTY_DEST],
    ]) {
      await esClient.indices.create({ index: dest, mappings: MAPPINGS });
      const response = await apiClient.post(AI_INDEX_COLLECTION_PATH, {
        headers: { ...adminApiCredentials.apiKeyHeader, ...API_HEADERS },
        responseType: 'json',
        body: registerAiIndex(aiIndexId, { type: 'index', value: dest }),
      });
      expect(response).toHaveStatusCode(201);
    }

    const { errors } = await esClient.bulk({
      refresh: 'wait_for',
      operations: KI_DOCS.flatMap(({ docId, doc }) => [
        { index: { _index: DEST, _id: docId } },
        kiDoc(doc),
      ]),
    });
    expect(errors).toBe(false);
  });

  apiTest.afterAll(async ({ apiClient, esClient }) => {
    for (const [aiIndexId, dest] of [
      [AI_INDEX_ID, DEST],
      [EMPTY_AI_INDEX_ID, EMPTY_DEST],
    ]) {
      await apiClient.delete(`${AI_INDEX_COLLECTION_PATH}/${aiIndexId}`, {
        headers: { ...adminApiCredentials.apiKeyHeader, ...API_HEADERS },
        responseType: 'json',
      });
      await esClient.indices.delete({ index: dest }, { ignore: [404] });
    }
  });

  apiTest(
    'serves /kis/_type_counts from its own route, not as a KI id, next to the get-one route',
    async ({ apiClient }) => {
      const typeCounts = await apiClient.get(typeCountsPath(AI_INDEX_ID), {
        headers: adminInternalHeaders,
        responseType: 'json',
      });
      expect(typeCounts).toHaveStatusCode(200);
      expect(Array.isArray(typeCounts.body.types)).toBe(true);

      const one = await apiClient.get(`${kiListPath(AI_INDEX_ID)}/alpha-1?index=${DEST}`, {
        headers: adminInternalHeaders,
        responseType: 'json',
      });
      expect(one).toHaveStatusCode(200);
      expect(one.body.id).toBe('alpha-1');
    }
  );

  apiTest(
    'returns counts ordered by count desc then type asc, excluding deleted KIs and types without a groupable type',
    async ({ apiClient }) => {
      const response = await apiClient.get(typeCountsPath(AI_INDEX_ID), {
        headers: adminInternalHeaders,
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      const body = response.body as TypeCountsResponse;
      expect(body.truncated).toBe(false);
      // Multi-value type counts once (alpha); retyped only under delta; expired KIs stay in.
      expect(counts(body)).toBe(
        'alpha=6,beta=4,gamma=3,delta=2,epsilon=2,zeta=2,fact.one=1,fact.two=1'
      );
      // No type, an empty type and an over-long type are counted as untyped, and in the total.
      expect(body.untyped).toBe(3);
      expect(body.total).toBe(24);
      expect(
        body.types.every(({ type }) => type.length > 0 && type.length <= MAX_KI_TYPE_FILTER_LENGTH)
      ).toBe(true);
    }
  );

  apiTest(
    'filters types with a wildcard pattern through ES|QL LIKE params',
    async ({ apiClient }) => {
      const response = await apiClient.get(typeCountsPath(AI_INDEX_ID, { types: 'fact.*' }), {
        headers: adminInternalHeaders,
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      const body = response.body as TypeCountsResponse;
      expect(counts(body)).toBe('fact.one=1,fact.two=1');
      expect(body.truncated).toBe(false);
    }
  );

  apiTest('filters types with repeated types query params', async ({ apiClient }) => {
    const response = await apiClient.get(
      typeCountsPath(AI_INDEX_ID, { types: ['alpha', 'beta'] }),
      {
        headers: adminInternalHeaders,
        responseType: 'json',
      }
    );

    expect(response).toHaveStatusCode(200);
    const body = response.body as TypeCountsResponse;
    expect(counts(body)).toBe('alpha=6,beta=4');
  });

  apiTest('filters to one exact type', async ({ apiClient }) => {
    const response = await apiClient.get(typeCountsPath(AI_INDEX_ID, { types: 'gamma' }), {
      headers: adminInternalHeaders,
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(200);
    expect(response.body).toStrictEqual({
      types: [{ type: 'gamma', count: 3 }],
      truncated: false,
      total: 3,
      untyped: 0,
    });
  });

  apiTest('matches a single-character ? wildcard in a pattern', async ({ apiClient }) => {
    const response = await apiClient.get(typeCountsPath(AI_INDEX_ID, { types: 'bet?' }), {
      headers: adminInternalHeaders,
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(200);
    expect(response.body).toStrictEqual({
      types: [{ type: 'beta', count: 4 }],
      truncated: false,
      total: 4,
      untyped: 0,
    });
  });

  apiTest('returns an empty types list when the pattern matches nothing', async ({ apiClient }) => {
    const response = await apiClient.get(typeCountsPath(AI_INDEX_ID, { types: 'nomatch.*' }), {
      headers: adminInternalHeaders,
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(200);
    expect(response.body).toStrictEqual({ types: [], truncated: false, total: 0, untyped: 0 });
  });

  apiTest('returns empty types for an AI index without KIs', async ({ apiClient }) => {
    const response = await apiClient.get(typeCountsPath(EMPTY_AI_INDEX_ID), {
      headers: adminInternalHeaders,
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(200);
    expect(response.body).toStrictEqual({ types: [], truncated: false, total: 0, untyped: 0 });
  });

  apiTest('returns 404 for an unknown AI index id', async ({ apiClient }) => {
    const missingId = `scout_ki_type_counts_missing_${RUN_ID}`;
    const response = await apiClient.get(typeCountsPath(missingId), {
      headers: adminInternalHeaders,
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(404);
    expect(response.body.message).toBe(`AI index '${missingId}' not found`);
  });

  apiTest('returns Elasticsearch 403 when the caller lacks index read', async ({ apiClient }) => {
    const response = await apiClient.get(typeCountsPath(AI_INDEX_ID), {
      headers: { ...INTERNAL_API_HEADERS, ...noIndexReadCredentials.apiKeyHeader },
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(403);
    expect(response.body.message).toMatch(/security_exception|unauthorized/i);
  });

  apiTest('rejects unbounded types query params with 400', async ({ apiClient }) => {
    const tooManyPatterns = Array.from(
      { length: MAX_KI_TYPE_COUNTS_PATTERNS + 1 },
      (_, i) => `t${i}.*`
    );
    const invalid: Array<Record<string, string | string[]>> = [
      { types: tooManyPatterns },
      { types: '' },
      { types: 'a'.repeat(MAX_KI_TYPE_FILTER_LENGTH + 1) },
    ];
    for (const params of invalid) {
      const response = await apiClient.get(typeCountsPath(AI_INDEX_ID, params), {
        headers: adminInternalHeaders,
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(400);
    }
  });
});
