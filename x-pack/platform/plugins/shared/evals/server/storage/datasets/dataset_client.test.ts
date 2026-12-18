/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { Logger } from '@kbn/logging';
import type { InternalIStorageClient } from '@kbn/storage-adapter';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { buildSpaceFilter, getDatasetId, MAX_EXAMPLES_PER_DATASET } from '@kbn/evals-common';
import type { DatasetExampleStorageProperties } from './examples_storage';
import type { DatasetStorageProperties } from './datasets_storage';
import type {
  DatasetExamplesStorageAdapter,
  DatasetsStorageAdapter,
  DatasetExampleInput,
} from './dataset_client';
import { DatasetClient } from './dataset_client';
import { DatasetAlreadyExistsError } from './dataset_already_exists_error';
import { DatasetExamplesLimitExceededError } from './dataset_examples_limit_exceeded_error';
import { ExampleAlreadyExistsError } from './example_already_exists_error';
import { ExampleNotFoundError } from './example_not_found_error';

type DatasetStorageDocument = DatasetStorageProperties & { _id?: string };
type DatasetExampleStorageDocument = DatasetExampleStorageProperties & { _id?: string };

/**
 * Mirrors how the real StorageIndexAdapter handles `_source` projections:
 * `_source: false` is rejected at runtime (the adapter's `maybeMigrateSource`
 * throws on a non-object source), and `_source: ['field', ...]` returns a
 * partial document. Keeping the mock faithful means a regression to
 * `_source: false` blows up unit tests, not just the adapter-contract suite.
 */
const projectSource = <TDoc extends object>(source: TDoc, sourceParam: unknown): Partial<TDoc> => {
  if (sourceParam === false) {
    throw new Error(`Source must be an object, got undefined`);
  }
  if (Array.isArray(sourceParam)) {
    const projected: Record<string, unknown> = {};
    for (const field of sourceParam) {
      if (typeof field === 'string' && field in source) {
        projected[field] = (source as Record<string, unknown>)[field];
      }
    }
    return projected as Partial<TDoc>;
  }
  return source;
};

interface MockRow {
  _id: string;
  _source: DatasetStorageDocument;
}

type MockQuery = Record<string, any>;

/**
 * Applies the subset of query clauses `DatasetClient` builds. Kept as one
 * recursive matcher so the `bool.must` + `bool.filter` shape used by a filtered
 * list is evaluated the same way as a bare search query nested inside it.
 */
const matchesQuery = (row: MockRow, query: MockQuery | undefined): boolean => {
  if (!query || query.match_all) {
    return true;
  }

  if (query.term) {
    const [[field, value]] = Object.entries(query.term) as Array<[string, string]>;
    if (field === '_id') {
      return row._id === value;
    }
    if (field === 'tags') {
      return (row._source.tags ?? []).includes(value);
    }
    return (row._source as unknown as Record<string, unknown>)[field] === value;
  }

  if (query.terms) {
    const [[field, values]] = Object.entries(query.terms) as Array<[string, string[]]>;
    const actual = (row._source as unknown as Record<string, unknown>)[field];
    // Keyword fields hold either one value or many; `space_ids` is the latter.
    if (Array.isArray(actual)) {
      return actual.some((entry) => typeof entry === 'string' && values.includes(entry));
    }
    return typeof actual === 'string' && values.includes(actual);
  }

  if (query.exists) {
    return (
      (row._source as unknown as Record<string, unknown>)[query.exists.field as string] !==
      undefined
    );
  }

  if (query.wildcard?.name) {
    // Only the `*needle*` form the client builds is supported.
    const needle = String(query.wildcard.name.value).replace(/^\*/, '').replace(/\*$/, '');
    return row._source.name.toLowerCase().includes(needle.toLowerCase());
  }

  if (query.match?.description) {
    return row._source.description
      .toLowerCase()
      .includes(String(query.match.description).toLowerCase());
  }

  if (query.bool) {
    // Elasticsearch accepts a single clause where a list is allowed, as the
    // space filter's `must_not` does.
    const asClauses = (clauses: MockQuery | MockQuery[] | undefined): MockQuery[] =>
      clauses === undefined ? [] : Array.isArray(clauses) ? clauses : [clauses];

    const must = asClauses(query.bool.must);
    const filter = asClauses(query.bool.filter);
    const should = asClauses(query.bool.should);
    const mustNot = asClauses(query.bool.must_not);

    return (
      [...must, ...filter].every((clause: MockQuery) => matchesQuery(row, clause)) &&
      mustNot.every((clause: MockQuery) => !matchesQuery(row, clause)) &&
      (should.length === 0 || should.some((clause: MockQuery) => matchesQuery(row, clause)))
    );
  }

  throw new Error(`Unsupported mock query clause: ${JSON.stringify(query)}`);
};

const termsBuckets = (rows: MockRow[], field: 'tags' | 'maturity') => {
  const counts = new Map<string, number>();

  for (const row of rows) {
    const value = row._source[field];
    for (const key of Array.isArray(value) ? value : value ? [value] : []) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  return Array.from(counts.entries())
    .sort(([leftKey, leftCount], [rightKey, rightCount]) =>
      leftCount === rightCount ? leftKey.localeCompare(rightKey) : rightCount - leftCount
    )
    .map(([key, count]) => ({ key, doc_count: count }));
};

/**
 * Mirrors the `global` → `filter` → `terms` aggregation the dataset list uses to
 * keep facet counts independent of the tag and maturity filters: `global`
 * escapes the request query (hence `allRows`) and the `filter` sub-aggregation
 * re-applies the search term and the space scope, but not the facet filters.
 */
const buildAggregations = (aggs: MockQuery | undefined, allRows: MockRow[]) => {
  if (!aggs?.facets) {
    return {};
  }

  const scopedFilter = aggs.facets.aggs?.scoped?.filter as MockQuery | undefined;
  const scopedRows = allRows.filter((row) => matchesQuery(row, scopedFilter));

  return {
    aggregations: {
      facets: {
        doc_count: allRows.length,
        scoped: {
          doc_count: scopedRows.length,
          tags: { buckets: termsBuckets(scopedRows, 'tags') },
          maturity: { buckets: termsBuckets(scopedRows, 'maturity') },
        },
      },
    },
  };
};

const createDatasetStorageClient = ({ onReadForWrite }: { onReadForWrite?: () => void } = {}) => {
  const docs = new Map<string, DatasetStorageDocument>();
  const seqNos = new Map<string, number>();
  const PRIMARY_TERM = 1;

  const nextSeqNo = (id: string) => {
    const seqNo = (seqNos.get(id) ?? -1) + 1;
    seqNos.set(id, seqNo);
    return seqNo;
  };

  const search = jest.fn(async (params: Record<string, unknown>) => {
    const query = params.query as MockQuery | undefined;
    const allRows: MockRow[] = Array.from(docs.entries()).map(([id, document]) => ({
      _id: id,
      _source: document,
    }));
    const rows = allRows.filter((row) => matchesQuery(row, query));

    const sortClause = (
      params.sort as Array<Record<string, { order?: 'asc' | 'desc' }>> | undefined
    )?.[0];
    if (sortClause) {
      const [field, { order = 'asc' }] = Object.entries(sortClause)[0];
      rows.sort((left, right) => {
        const leftVal = (left._source as unknown as Record<string, unknown>)[field];
        const rightVal = (right._source as unknown as Record<string, unknown>)[field];

        const leftMissing = leftVal === undefined || leftVal === null;
        const rightMissing = rightVal === undefined || rightVal === null;
        if (leftMissing || rightMissing) {
          if (leftMissing && rightMissing) {
            return 0;
          }
          return leftMissing ? 1 : -1;
        }

        const comparison =
          typeof leftVal === 'number' && typeof rightVal === 'number'
            ? leftVal - rightVal
            : String(leftVal).localeCompare(String(rightVal));
        return order === 'desc' ? -comparison : comparison;
      });
    }

    const from = (params.from as number | undefined) ?? 0;
    const size = (params.size as number | undefined) ?? rows.length;
    const withVersion = params.seq_no_primary_term === true;
    const paged = rows.slice(from, from + size).map((row) => ({
      _id: row._id,
      _source: projectSource(row._source, params._source),
      ...(withVersion ? { _seq_no: seqNos.get(row._id) ?? 0, _primary_term: PRIMARY_TERM } : {}),
    }));

    if (withVersion) {
      onReadForWrite?.();
    }

    return {
      hits: {
        hits: paged,
        total: { value: rows.length },
      },
      ...buildAggregations(params.aggs as MockQuery | undefined, allRows),
    };
  });

  const conflict = () =>
    new errors.ResponseError({
      statusCode: 409,
      body: {},
      headers: {},
      warnings: [],
      meta: {} as any,
    });

  const index = jest.fn(
    async ({
      id,
      op_type: opType,
      document,
      if_seq_no: ifSeqNo,
      if_primary_term: ifPrimaryTerm,
    }: Record<string, unknown>) => {
      const docId = id as string;

      if (opType === 'create' && docs.has(docId)) {
        throw conflict();
      }

      if (ifSeqNo !== undefined || ifPrimaryTerm !== undefined) {
        const currentSeqNo = seqNos.get(docId);
        if (!docs.has(docId) || ifSeqNo !== currentSeqNo || ifPrimaryTerm !== PRIMARY_TERM) {
          throw conflict();
        }
      }

      docs.set(docId, document as DatasetStorageDocument);
      return { result: 'created', _seq_no: nextSeqNo(docId), _primary_term: PRIMARY_TERM };
    }
  );

  const remove = jest.fn(async ({ id }: Record<string, unknown>) => {
    const deleted = docs.delete(id as string);
    seqNos.delete(id as string);
    return { result: deleted ? 'deleted' : 'not_found' };
  });

  const bulk = jest.fn(
    async ({
      operations,
    }: {
      operations: Array<{
        index?: { _id: string; document: DatasetStorageDocument };
        delete?: { _id: string };
      }>;
    }) => {
      const items: Array<{ index?: { status: number }; delete?: { status: number } }> = [];

      for (const operation of operations) {
        if (operation.index) {
          // ES `index` action overwrites (no 409), matching the storage adapter.
          docs.set(operation.index._id, operation.index.document);
          nextSeqNo(operation.index._id);
          items.push({ index: { status: 200 } });
          continue;
        }

        if (operation.delete) {
          docs.delete(operation.delete._id);
          seqNos.delete(operation.delete._id);
          items.push({ delete: { status: 200 } });
        }
      }

      return { items };
    }
  );

  const client = {
    search,
    index,
    delete: remove,
    bulk,
  } as unknown as InternalIStorageClient<DatasetStorageDocument>;

  return { docs, seqNos, client };
};

const createExamplesStorageClient = () => {
  const docs = new Map<string, DatasetExampleStorageDocument>();

  const search = jest.fn(async (params: Record<string, unknown>) => {
    const termQuery = (params.query as { term?: Record<string, string> } | undefined)?.term;
    const termsQuery = (params.query as { terms?: { dataset_id?: string[] } } | undefined)?.terms
      ?.dataset_id;
    const boolFilter = (
      params.query as
        | {
            bool?: { filter?: Array<{ term?: { dataset_id: string }; terms?: { _id: string[] } }> };
          }
        | undefined
    )?.bool?.filter;

    let rows = Array.from(docs.entries()).map(([id, document]) => ({ _id: id, _source: document }));

    if (boolFilter) {
      rows = rows.filter((row) =>
        boolFilter.every(
          ({ term, terms }) =>
            (!term || row._source.dataset_id === term.dataset_id) &&
            (!terms || terms._id.includes(row._id))
        )
      );
    } else if (termQuery?.dataset_id) {
      rows = rows.filter((row) => row._source.dataset_id === termQuery.dataset_id);
    } else if (termQuery?._id) {
      rows = rows.filter((row) => row._id === termQuery._id);
    } else if (termsQuery) {
      rows = rows.filter((row) => termsQuery.includes(row._source.dataset_id));
    }

    const sortOrder = (
      params.sort as Array<{ created_at?: { order?: 'asc' | 'desc' } }> | undefined
    )?.[0]?.created_at?.order;
    if (sortOrder) {
      rows.sort((left, right) => {
        const leftAt = left._source.created_at ?? '';
        const rightAt = right._source.created_at ?? '';
        return sortOrder === 'desc' ? rightAt.localeCompare(leftAt) : leftAt.localeCompare(rightAt);
      });
    }

    const from = (params.from as number | undefined) ?? 0;
    const size = (params.size as number | undefined) ?? rows.length;
    const hits = rows.slice(from, from + size).map((row) => ({
      _id: row._id,
      _source: projectSource(row._source, params._source),
    }));

    if ((params.aggs as { by_dataset_id?: unknown } | undefined)?.by_dataset_id) {
      const countsByDatasetId = new Map<string, number>();
      for (const row of rows) {
        countsByDatasetId.set(
          row._source.dataset_id,
          (countsByDatasetId.get(row._source.dataset_id) ?? 0) + 1
        );
      }
      return {
        hits: { hits, total: { value: rows.length } },
        aggregations: {
          by_dataset_id: {
            buckets: Array.from(countsByDatasetId.entries()).map(([key, docCount]) => ({
              key,
              doc_count: docCount,
            })),
          },
        },
      };
    }

    return {
      hits: {
        hits,
        total: { value: rows.length },
      },
    };
  });

  const index = jest.fn(async ({ id, document }: Record<string, unknown>) => {
    docs.set(id as string, document as DatasetExampleStorageDocument);
    return { result: 'created' };
  });

  const remove = jest.fn(async ({ id }: Record<string, unknown>) => {
    const deleted = docs.delete(id as string);
    return { result: deleted ? 'deleted' : 'not_found' };
  });

  const bulk = jest.fn(
    async ({
      operations,
      throwOnFail,
    }: {
      operations: Array<{
        index?: { _id: string; document: DatasetExampleStorageDocument };
        create?: { _id: string; document: DatasetExampleStorageDocument };
        delete?: { _id: string };
      }>;
      throwOnFail?: boolean;
    }) => {
      const items: Array<{
        index?: { status: number };
        create?: { status: number };
        delete?: { status: number };
      }> = [];

      for (const operation of operations) {
        if (operation.create) {
          const { _id: id, document } = operation.create;
          if (docs.has(id)) {
            items.push({ create: { status: 409 } });
          } else {
            docs.set(id, document);
            items.push({ create: { status: 201 } });
          }
          continue;
        }

        if (operation.index) {
          const { _id: id, document } = operation.index;
          docs.set(id, document);
          items.push({ index: { status: 200 } });
          continue;
        }

        if (operation.delete) {
          docs.delete(operation.delete._id);
          items.push({ delete: { status: 200 } });
        }
      }

      if (
        throwOnFail &&
        items.some(
          (item) => (item.index?.status ?? item.create?.status ?? item.delete?.status ?? 200) >= 400
        )
      ) {
        throw new Error('bulk operation failed');
      }

      return { items };
    }
  );

  const client = {
    search,
    index,
    delete: remove,
    bulk,
  } as unknown as InternalIStorageClient<DatasetExampleStorageDocument>;

  return { docs, client };
};

const createClient = ({
  onReadForWrite,
  spaceId = DEFAULT_SPACE_ID,
  storage,
}: {
  onReadForWrite?: () => void;
  spaceId?: string;
  storage?: {
    datasetsStorage: ReturnType<typeof createDatasetStorageClient>;
    examplesStorage: ReturnType<typeof createExamplesStorageClient>;
  };
} = {}) => {
  const datasetsStorage =
    storage?.datasetsStorage ?? createDatasetStorageClient({ onReadForWrite });
  const examplesStorage = storage?.examplesStorage ?? createExamplesStorageClient();

  const datasetsStorageAdapter = {
    getClient: () => datasetsStorage.client,
  } as unknown as DatasetsStorageAdapter;
  const examplesStorageAdapter = {
    getClient: () => examplesStorage.client,
  } as unknown as DatasetExamplesStorageAdapter;

  const logger = { warn: jest.fn(), debug: jest.fn() } as unknown as Logger;

  const client = new DatasetClient({
    datasetsStorageAdapter,
    examplesStorageAdapter,
    logger,
    spaceId,
  });

  return { client, datasetsStorage, examplesStorage, logger };
};

/** Two clients over one index, as two spaces of a deployment see it. */
const createClientsInSpaces = (spaceIds: [string, string]) => {
  const storage = {
    datasetsStorage: createDatasetStorageClient(),
    examplesStorage: createExamplesStorageClient(),
  };

  return spaceIds.map((spaceId) => createClient({ spaceId, storage }).client) as [
    DatasetClient,
    DatasetClient,
  ];
};

/**
 * Leaves a document where a write can collide with it but a search cannot find
 * it, as Elasticsearch does between indexing one and refreshing.
 */
const hideFromSearch = (
  storage: ReturnType<typeof createDatasetStorageClient>,
  datasetId: string
) => {
  const search = storage.client.search as jest.Mock;
  const refreshed = search.getMockImplementation()!;

  search.mockImplementation(async (params: Record<string, unknown>) => {
    const response = await refreshed(params);

    return {
      ...response,
      hits: {
        ...response.hits,
        hits: response.hits.hits.filter((hit: { _id: string }) => hit._id !== datasetId),
      },
    };
  });
};

describe('DatasetClient', () => {
  const baseExampleA: DatasetExampleInput = {
    input: { question: 'What is Kibana?' },
    output: { expected: 'An observability and security UI' },
    metadata: { source: 'docs' },
  };
  const baseExampleB: DatasetExampleInput = {
    input: { question: 'What is Elasticsearch?' },
    output: { expected: 'A search and analytics engine' },
    metadata: { source: 'docs' },
  };
  const baseExampleC: DatasetExampleInput = {
    input: { question: 'What is an index?' },
    output: { expected: 'A logical namespace for documents' },
    metadata: { source: 'guide' },
  };

  it('creates and lists datasets with example counts', async () => {
    const { client } = createClient();

    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA, baseExampleB],
    });
    const listing = await client.list({ page: 1, perPage: 10 });
    const fetched = await client.get(created.id);

    expect(created.name).toBe('dataset-1');
    expect(created.examples).toHaveLength(2);
    expect(fetched?.examples).toHaveLength(2);
    expect(listing.total).toBe(1);
    expect(listing.datasets[0]).toMatchObject({
      id: created.id,
      name: 'dataset-1',
      description: 'A dataset',
      examples_count: 2,
    });
  });

  it('reads one page of examples in the order get returns them, with the total', async () => {
    const { client, examplesStorage } = createClient();
    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA, baseExampleB, baseExampleC],
    });

    const page = await client.getExamplesPage(created.id, { from: 1, size: 1 });

    expect(page).toEqual({ examples: [created.examples[1]], total: 3 });
    expect(examplesStorage.client.search).toHaveBeenLastCalledWith(
      expect.objectContaining({ from: 1, size: 1 })
    );
  });

  it('keeps an example page inside the dataset limit', async () => {
    const { client, examplesStorage } = createClient();
    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA],
    });

    const page = await client.getExamplesPage(created.id, {
      from: MAX_EXAMPLES_PER_DATASET,
      size: 50,
    });

    expect(page).toEqual({ examples: [], total: 1 });
    expect(examplesStorage.client.search).toHaveBeenLastCalledWith(
      expect.objectContaining({ from: MAX_EXAMPLES_PER_DATASET, size: 0 })
    );
  });

  it('returns no example page for a dataset outside the space', async () => {
    const [ownClient, otherClient] = createClientsInSpaces(['default', 'marketing']);
    const created = await ownClient.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA],
    });

    await expect(otherClient.getExamplesPage(created.id, { from: 0, size: 10 })).resolves.toBe(
      undefined
    );
  });

  it('updates dataset description without changing the ID', async () => {
    const { client } = createClient();

    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA],
    });
    const updated = await client.update(created.id, {
      description: 'Updated description',
    });

    expect(updated).toBeDefined();
    expect(updated?.id).toBe(created.id);
    expect(updated?.name).toBe('dataset-1');
    expect(updated?.description).toBe('Updated description');
    expect(updated?.examples).toHaveLength(1);
  });

  it('deletes dataset and all associated examples', async () => {
    const { client } = createClient();

    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA, baseExampleB],
    });
    const deleted = await client.delete(created.id);
    const fetched = await client.get(created.id);

    expect(deleted).toBe('deleted');
    expect(fetched).toBeUndefined();
  });

  it('returns true for datasetExists when the dataset exists', async () => {
    const { client, datasetsStorage } = createClient();

    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA],
    });

    await expect(client.datasetExists(created.id)).resolves.toBe(true);
    expect(datasetsStorage.client.search).toHaveBeenLastCalledWith(
      expect.objectContaining({ _source: ['name'] })
    );
  });

  it('returns false for datasetExists when the dataset does not exist', async () => {
    const { client } = createClient();

    await expect(client.datasetExists('non-existent-id')).resolves.toBe(false);
  });

  it('deletes a single example and preserves remaining examples', async () => {
    const { client, examplesStorage } = createClient();

    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA, baseExampleB],
    });
    const exampleToDelete = created.examples[0];

    await client.deleteExample(exampleToDelete.id, created.id);
    const fetched = await client.get(created.id);

    expect(fetched?.examples).toHaveLength(1);
    expect(fetched?.examples[0].input).toEqual(baseExampleB.input);
    expect(examplesStorage.client.search).toHaveBeenCalledWith(
      expect.objectContaining({ _source: ['dataset_id'] })
    );
  });

  it('deletes several examples in one bulk request and touches the dataset once', async () => {
    const { client, datasetsStorage, examplesStorage } = createClient();
    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA, baseExampleB, baseExampleC],
    });
    const [exampleA, exampleB, exampleC] = created.examples;
    (examplesStorage.client.bulk as jest.Mock).mockClear();
    (datasetsStorage.client.index as jest.Mock).mockClear();

    const result = await client.deleteExamples(created.id, [
      exampleA.id,
      exampleB.id,
      exampleA.id,
      'missing',
    ]);

    expect(result).toEqual({ deleted: [exampleA.id, exampleB.id], notFound: ['missing'] });
    expect(examplesStorage.client.bulk).toHaveBeenCalledTimes(1);
    expect(datasetsStorage.client.index).toHaveBeenCalledTimes(1);
    const fetched = await client.get(created.id);
    expect(fetched?.examples.map(({ id }) => id)).toEqual([exampleC.id]);
    expect(fetched?.examples_count).toBe(1);
  });

  it('does not delete examples that belong to another dataset', async () => {
    const { client } = createClient();
    const first = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA],
    });
    const second = await client.create({
      name: 'dataset-2',
      description: 'Another dataset',
      examples: [baseExampleB],
    });

    const result = await client.deleteExamples(first.id, [second.examples[0].id]);

    expect(result).toEqual({ deleted: [], notFound: [second.examples[0].id] });
    expect((await client.get(second.id))?.examples).toHaveLength(1);
  });

  it('refuses to delete examples from a dataset outside the space', async () => {
    const [ownClient, otherClient] = createClientsInSpaces(['default', 'marketing']);
    const created = await ownClient.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA],
    });

    await expect(
      otherClient.deleteExamples(created.id, [created.examples[0].id])
    ).resolves.toBeUndefined();
    expect((await ownClient.get(created.id))?.examples).toHaveLength(1);
  });

  it('throws ExampleNotFoundError when deleting a non-existent example', async () => {
    const { client } = createClient();

    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA],
    });

    await expect(client.deleteExample('non-existent-example-id', created.id)).rejects.toThrow(
      ExampleNotFoundError
    );
  });

  it('deletes an example when expectedDatasetId matches', async () => {
    const { client } = createClient();

    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA],
    });
    const exampleToDelete = created.examples[0];

    await client.deleteExample(exampleToDelete.id, created.id);
    const fetched = await client.get(created.id);

    expect(fetched?.examples).toHaveLength(0);
  });

  it('throws ExampleNotFoundError when expectedDatasetId does not match', async () => {
    const { client } = createClient();

    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA],
    });
    const exampleToDelete = created.examples[0];

    await expect(client.deleteExample(exampleToDelete.id, 'wrong-dataset-id')).rejects.toThrow(
      ExampleNotFoundError
    );

    const fetched = await client.get(created.id);
    expect(fetched?.examples).toHaveLength(1);
  });

  it('updates an example when expectedDatasetId matches', async () => {
    const { client } = createClient();

    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA],
    });
    const exampleToUpdate = created.examples[0];

    const updated = await client.updateExample(
      exampleToUpdate.id,
      { output: { expected: 'updated' } },
      created.id
    );

    expect(updated).toBeDefined();
    expect(updated?.output).toEqual({ expected: 'updated' });
  });

  it('throws ExampleNotFoundError when updating with non-matching expectedDatasetId', async () => {
    const { client } = createClient();

    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA],
    });
    const exampleToUpdate = created.examples[0];

    await expect(
      client.updateExample(
        exampleToUpdate.id,
        { output: { expected: 'updated' } },
        'wrong-dataset-id'
      )
    ).rejects.toThrow(ExampleNotFoundError);

    const fetched = await client.get(created.id);
    expect(fetched?.examples[0].output).toEqual(baseExampleA.output);
  });

  it('deleteExamplesByDatasetId removes all examples for a dataset', async () => {
    const { client, examplesStorage } = createClient();

    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA, baseExampleB],
    });
    const result = await client.deleteExamplesByDatasetId(created.id);

    expect(result).toEqual({ deleted: 2 });

    const fetched = await client.get(created.id);
    expect(fetched?.examples).toHaveLength(0);
    expect(examplesStorage.client.search).toHaveBeenCalledWith(
      expect.objectContaining({
        _source: ['dataset_id'],
        query: { term: { dataset_id: created.id } },
      })
    );
  });

  it('deleteExamplesByDatasetId returns zero when dataset has no examples', async () => {
    const { client } = createClient();

    const created = await client.create({ name: 'dataset-1', description: 'A dataset' });
    const result = await client.deleteExamplesByDatasetId(created.id);

    expect(result).toEqual({ deleted: 0 });
  });

  it('throws DatasetAlreadyExistsError when creating a dataset with a duplicate name', async () => {
    const { client } = createClient();

    await client.create({ name: 'dataset-1', description: 'A dataset' });
    await expect(client.create({ name: 'dataset-1', description: 'Duplicate' })).rejects.toThrow(
      DatasetAlreadyExistsError
    );
  });

  it('rolls back a new dataset when adding examples fails', async () => {
    const { client, examplesStorage } = createClient();
    (examplesStorage.client.bulk as jest.Mock).mockResolvedValueOnce({
      items: [{ index: { status: 500 } }],
    });

    await expect(
      client.create({
        name: 'dataset-1',
        description: 'A dataset',
        examples: [baseExampleA],
      })
    ).rejects.toThrow('Failed to add 1 examples to dataset');

    expect(await client.list()).toMatchObject({ total: 0, datasets: [] });
    expect(await client.get(getDatasetId(DEFAULT_SPACE_ID, 'dataset-1'))).toBeUndefined();

    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA],
    });
    expect(created.examples).toHaveLength(1);
  });

  it('copies a dataset with new identifiers', async () => {
    const { client, datasetsStorage } = createClient();
    const source = await client.create({
      name: 'source-dataset',
      description: 'Source description',
      tags: ['source-tag'],
      maturity: 'golden',
    });
    await client.addExamples(source.id, [baseExampleA, baseExampleB]);
    const sourceBeforeCopy = await client.get(source.id);
    (datasetsStorage.client.index as jest.Mock).mockClear();

    const copy = await client.copy(source.id, { name: 'copied-dataset' });
    const sourceAfterCopy = await client.get(source.id);

    expect(copy).toBeDefined();
    expect(copy?.id).not.toBe(source.id);
    expect(copy).toMatchObject({
      name: 'copied-dataset',
      description: 'Source description',
      tags: ['source-tag'],
      maturity: 'golden',
      examples_count: 2,
    });
    expect(
      copy?.examples.map(({ input, output, metadata }) => ({ input, output, metadata }))
    ).toEqual(
      sourceBeforeCopy?.examples.map(({ input, output, metadata }) => ({ input, output, metadata }))
    );
    copy?.examples.forEach(({ id }, index) => {
      expect(id).not.toBe(sourceBeforeCopy?.examples[index].id);
    });
    expect(sourceAfterCopy?.updated_at).toBe(sourceBeforeCopy?.updated_at);
    expect(sourceAfterCopy?.examples_count).toBe(sourceBeforeCopy?.examples_count);
    expect(datasetsStorage.client.index).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: source.id })
    );
  });

  it('uses an overridden description when copying a dataset', async () => {
    const { client } = createClient();
    const source = await client.create({
      name: 'source-dataset',
      description: 'Source description',
    });

    const copy = await client.copy(source.id, {
      name: 'copied-dataset',
      description: 'Copy description',
    });

    expect(copy?.description).toBe('Copy description');
  });

  it('throws DatasetAlreadyExistsError when copying with the source dataset name', async () => {
    const { client } = createClient();
    const source = await client.create({
      name: 'source-dataset',
      description: 'Source description',
    });

    await expect(client.copy(source.id, { name: source.name })).rejects.toThrow(
      DatasetAlreadyExistsError
    );
  });

  it('returns undefined when copying a missing dataset', async () => {
    const { client } = createClient();

    await expect(
      client.copy('missing-dataset', { name: 'copied-dataset' })
    ).resolves.toBeUndefined();
  });

  it('upsert diffs examples and reports added removed unchanged', async () => {
    const { client } = createClient();

    await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA, baseExampleB],
    });
    const result = await client.upsert({
      name: 'dataset-1',
      description: 'Updated description',
      examples: [baseExampleB, baseExampleC],
    });
    const dataset = await client.get(result.dataset_id);

    expect(result).toEqual({
      dataset_id: getDatasetId(DEFAULT_SPACE_ID, 'dataset-1'),
      added: 1,
      removed: 1,
      unchanged: 1,
    });
    expect(dataset?.description).toBe('Updated description');
    expect(dataset?.examples).toHaveLength(2);
    expect(dataset?.examples.map((example) => example.input)).toEqual([
      baseExampleB.input,
      baseExampleC.input,
    ]);
  });

  it('throws ExampleAlreadyExistsError when updating an example to match another existing example', async () => {
    const { client } = createClient();

    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA, baseExampleB],
    });
    const exampleToUpdate = created.examples[0];

    await expect(
      client.updateExample(
        exampleToUpdate.id,
        {
          input: baseExampleB.input,
          output: baseExampleB.output,
          metadata: baseExampleB.metadata ?? undefined,
        },
        created.id
      )
    ).rejects.toThrow(ExampleAlreadyExistsError);

    const dataset = await client.get(created.id);
    expect(dataset?.examples).toHaveLength(2);
  });

  it('throws ExampleAlreadyExistsError when adding a duplicate example', async () => {
    const { client } = createClient();

    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA],
    });

    await expect(client.addExamples(created.id, [baseExampleA])).rejects.toThrow(
      ExampleAlreadyExistsError
    );

    const dataset = await client.get(created.id);
    expect(dataset?.examples).toHaveLength(1);
  });

  it('rejects additions that would exceed the dataset example limit before writing', async () => {
    const { client, examplesStorage } = createClient();
    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [],
    });
    const search = examplesStorage.client.search as jest.Mock;
    search.mockResolvedValueOnce({ hits: { hits: [], total: MAX_EXAMPLES_PER_DATASET } });

    await expect(client.addExamples(created.id, [baseExampleA])).rejects.toThrow(
      DatasetExamplesLimitExceededError
    );
    expect(examplesStorage.client.bulk).not.toHaveBeenCalled();
  });

  it('keeps numeric and boolean metadata values when adding examples', async () => {
    const { client } = createClient();
    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [],
    });

    await client.addExamples(created.id, [
      {
        input: { question: 'How do I upgrade Elasticsearch?' },
        output: { expected: 'Follow the upgrade docs' },
        metadata: {
          example_id: 'RGF0YXNldA==',
          metadata_num_hops: 2,
          metadata_query_id: 0,
          enabled: false,
          blank: '',
          emptyObject: {},
        },
      },
    ]);

    const dataset = await client.get(created.id);
    expect(dataset?.examples[0]?.metadata).toEqual({
      example_id: 'RGF0YXNldA==',
      metadata_num_hops: 2,
      metadata_query_id: 0,
      enabled: false,
    });
  });

  it('stamps imported examples with their source', async () => {
    const { client, examplesStorage } = createClient();
    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [],
    });

    await client.addExamples(created.id, [baseExampleA], { source: 'import' });

    expect(Array.from(examplesStorage.docs.values())).toEqual([
      expect.objectContaining({ source: 'import' }),
    ]);
  });

  it('uses the same example ID regardless of the stored source', async () => {
    const { client, examplesStorage } = createClient();
    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [],
    });

    await client.addExamples(created.id, [baseExampleA], { source: 'import' });
    const regularAdd = await client.addExamples(created.id, [baseExampleA], {
      rejectDuplicates: false,
    });

    expect(regularAdd).toEqual({ added: 0, conflicts: 1 });
    expect(Array.from(examplesStorage.docs.keys())).toEqual([
      DatasetClient.getExampleId({ datasetId: created.id, example: baseExampleA }),
    ]);
  });

  // Captured with object-hash 3.0.0. Stored examples use these IDs, so they must not change.
  it.each<[string, DatasetExampleInput, string]>([
    [
      'a full example',
      {
        input: { question: 'What is 2+2?' },
        output: { answer: '4' },
        metadata: { tags: ['math'], difficulty: 1, note: '' },
      },
      '9534fab1c96cba00609f1ec8f584ca4cc9197397',
    ],
    ['an empty example', {}, '494326b43f453691cf763c0af39b32981239b8ee'],
  ])('keeps the existing example ID for %s', (_, example, expectedId) => {
    expect(DatasetClient.getExampleId({ datasetId: 'dataset-1', example })).toBe(expectedId);
  });

  it('preserves an imported example source when updating it', async () => {
    const { client } = createClient();
    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [],
    });
    await client.addExamples(created.id, [baseExampleA], { source: 'import' });
    const exampleId = DatasetClient.getExampleId({ datasetId: created.id, example: baseExampleA });

    const updated = await client.updateExample(
      exampleId,
      { output: { expected: 'updated' } },
      created.id
    );

    expect(updated.source).toBe('import');
  });

  it('filters datasets by name via search', async () => {
    const { client } = createClient();

    await client.create({
      name: 'kibana-dataset',
      description: 'About dashboards',
      examples: [baseExampleA],
    });
    await client.create({
      name: 'elasticsearch-dataset',
      description: 'About queries',
      examples: [baseExampleB],
    });

    const result = await client.list({ search: 'kibana' });

    expect(result.total).toBe(1);
    expect(result.datasets.map((dataset) => dataset.name)).toEqual(['kibana-dataset']);
  });

  it('filters datasets by description via search', async () => {
    const { client } = createClient();

    await client.create({
      name: 'dataset-a',
      description: 'covers dashboards',
      examples: [baseExampleA],
    });
    await client.create({
      name: 'dataset-b',
      description: 'covers ingest pipelines',
      examples: [baseExampleB],
    });

    const result = await client.list({ search: 'ingest' });

    expect(result.total).toBe(1);
    expect(result.datasets.map((dataset) => dataset.name)).toEqual(['dataset-b']);
  });

  it('sorts datasets by example count', async () => {
    const { client } = createClient();

    await client.create({ name: 'few', description: 'A dataset', examples: [baseExampleA] });
    await client.create({
      name: 'many',
      description: 'A dataset',
      examples: [baseExampleA, baseExampleB, baseExampleC],
    });

    const ascending = await client.list({ sortField: 'examples_count', sortOrder: 'asc' });
    expect(ascending.datasets.map((dataset) => dataset.name)).toEqual(['few', 'many']);

    const descending = await client.list({ sortField: 'examples_count', sortOrder: 'desc' });
    expect(descending.datasets.map((dataset) => dataset.name)).toEqual(['many', 'few']);
  });

  it('maintains examples_count as examples are added and removed', async () => {
    const { client } = createClient();

    const created = await client.create({
      name: 'dataset-1',
      description: 'A dataset',
      examples: [baseExampleA],
    });
    expect((await client.list()).datasets[0].examples_count).toBe(1);

    await client.addExamples(created.id, [baseExampleB]);
    expect((await client.list()).datasets[0].examples_count).toBe(2);

    await client.deleteExample(created.examples[0].id, created.id);
    expect((await client.list()).datasets[0].examples_count).toBe(1);
  });

  it('recovers a stale examples_count on the next example change', async () => {
    const { client, datasetsStorage } = createClient();

    const created = await client.create({
      name: 'legacy',
      description: 'legacy dataset',
      examples: [baseExampleA],
    });

    // Simulate a dataset written before examples_count existed.
    delete (datasetsStorage.docs.get(created.id) as { examples_count?: number }).examples_count;
    expect((await client.list()).datasets[0].examples_count).toBe(0);

    await client.addExamples(created.id, [baseExampleB]);
    expect(datasetsStorage.docs.get(created.id)?.examples_count).toBe(2);
  });

  describe('spaces', () => {
    it('narrows reads with the shared space filter', async () => {
      for (const spaceId of [DEFAULT_SPACE_ID, 'marketing']) {
        const { client, datasetsStorage } = createClient({ spaceId });

        await client.datasetExists('dataset-1');

        expect(datasetsStorage.client.search).toHaveBeenLastCalledWith(
          expect.objectContaining({
            query: {
              bool: {
                must: [{ term: { _id: 'dataset-1' } }],
                filter: [buildSpaceFilter(spaceId)],
              },
            },
          })
        );
      }
    });

    it('hides a dataset created in one space from another', async () => {
      const [marketing, sales] = createClientsInSpaces(['marketing', 'sales']);

      const created = await marketing.create({
        name: 'dataset-1',
        description: 'A dataset',
        examples: [baseExampleA],
      });

      await expect(marketing.get(created.id)).resolves.toBeDefined();
      await expect(sales.get(created.id)).resolves.toBeUndefined();
      await expect(sales.datasetExists(created.id)).resolves.toBe(false);
      await expect(sales.getByName('dataset-1')).resolves.toBeUndefined();
      expect((await sales.list()).total).toBe(0);
    });

    it('keeps facet counts inside the space', async () => {
      const [marketing, sales] = createClientsInSpaces(['marketing', 'sales']);

      await marketing.create({ name: 'dataset-1', description: 'A dataset', tags: ['golden'] });
      await sales.create({ name: 'dataset-2', description: 'A dataset', tags: ['regression'] });

      // The facet aggregation is `global`, so it escapes the request query and
      // would count both datasets without the space filter re-applied.
      const { facets } = await marketing.list();
      expect(facets.tags).toEqual([{ value: 'golden', count: 1 }]);
    });

    it('lets the same name be created in two spaces', async () => {
      const [marketing, sales] = createClientsInSpaces(['marketing', 'sales']);

      const first = await marketing.create({ name: 'shared-name', description: 'Marketing' });
      const second = await sales.create({ name: 'shared-name', description: 'Sales' });

      expect(first.id).not.toBe(second.id);
      expect((await marketing.list()).datasets.map(({ description }) => description)).toEqual([
        'Marketing',
      ]);
    });

    it('refuses a name a dataset shared into the space already holds', async () => {
      const [marketing, sales] = createClientsInSpaces(['marketing', 'sales']);

      await marketing.create({
        name: 'shared-name',
        description: 'Marketing',
        spaceIds: ['marketing', 'sales'],
      });

      await expect(sales.create({ name: 'shared-name', description: 'Sales' })).rejects.toThrow(
        DatasetAlreadyExistsError
      );
    });

    it('does not adopt examples left behind under the id its name derives', async () => {
      const storage = {
        datasetsStorage: createDatasetStorageClient(),
        examplesStorage: createExamplesStorageClient(),
      };
      const { client } = createClient({ spaceId: 'marketing', storage });

      // A delete writes the dataset and its examples separately, so one that
      // died in between leaves these for the next dataset of the same name.
      storage.examplesStorage.docs.set('orphan-1', {
        dataset_id: getDatasetId('marketing', 'dataset-1'),
        input: { question: 'from a dataset that was deleted' },
        created_at: '2024-01-01T00:00:00.000Z',
        updated_at: '2024-01-01T00:00:00.000Z',
      });

      const created = await client.create({
        name: 'dataset-1',
        description: 'A dataset',
        examples: [baseExampleA],
      });

      expect(created.examples).toHaveLength(1);
      expect(created.examples[0].input).toEqual(baseExampleA.input);
      expect(created.examples_count).toBe(1);
    });

    it('refuses a name already held in another space the dataset is created for', async () => {
      const [marketing, sales] = createClientsInSpaces(['marketing', 'sales']);

      await sales.create({ name: 'shared-name', description: 'Sales' });

      await expect(
        marketing.create({
          name: 'shared-name',
          description: 'Marketing',
          spaceIds: ['marketing', 'sales'],
        })
      ).rejects.toThrow(DatasetAlreadyExistsError);
    });

    it('refuses to share a dataset into a space that already holds its name', async () => {
      const [marketing, sales] = createClientsInSpaces(['marketing', 'sales']);

      await marketing.create({ name: 'shared-name', description: 'Marketing' });
      const salesDataset = await sales.create({ name: 'shared-name', description: 'Sales' });

      // Two datasets under one name in a space would make resolving that name
      // a coin toss, which `create` already refuses to set up.
      await expect(
        sales.update(salesDataset.id, { spaceIds: ['sales', 'marketing'] })
      ).rejects.toThrow(DatasetAlreadyExistsError);

      await expect(marketing.getByName('shared-name')).resolves.toEqual(
        expect.objectContaining({ description: 'Marketing' })
      );
    });

    it('lets a shared dataset be edited while its name is taken elsewhere', async () => {
      const [marketing, sales] = createClientsInSpaces(['marketing', 'sales']);

      await marketing.create({ name: 'shared-name', description: 'Marketing' });
      const salesDataset = await sales.create({ name: 'shared-name', description: 'Sales' });

      // Only the spaces it is joining are checked, so an edit that leaves the
      // assignment where it is goes through.
      await expect(
        sales.update(salesDataset.id, { spaceIds: ['sales'], description: 'Renamed' })
      ).resolves.toEqual(expect.objectContaining({ description: 'Renamed' }));
    });

    it('reuses a name whose derived id is held by a dataset that moved away', async () => {
      const storage = {
        datasetsStorage: createDatasetStorageClient(),
        examplesStorage: createExamplesStorageClient(),
      };
      const { client } = createClient({ spaceId: 'marketing', storage });

      // Ids encode the space a dataset was created in, so one reassigned
      // elsewhere keeps holding the slot the name derives to here. The name is
      // free, so creating it again has to succeed rather than 409 on a dataset
      // this space can't see.
      const moved = await client.create({ name: 'shared-name', description: 'Marketing' });
      await client.update(moved.id, { spaceIds: ['sales'] });

      const recreated = await client.create({
        name: 'shared-name',
        description: 'Marketing again',
      });

      expect(recreated.id).not.toBe(moved.id);
      await expect(client.getByName('shared-name')).resolves.toEqual(
        expect.objectContaining({ id: recreated.id, description: 'Marketing again' })
      );
    });

    it('refuses a name another create took while it was looking', async () => {
      const storage = {
        datasetsStorage: createDatasetStorageClient(),
        examplesStorage: createExamplesStorageClient(),
      };
      const { client } = createClient({ spaceId: 'marketing', storage });

      const winner = await client.create({ name: 'race-name', description: 'Winner' });
      hideFromSearch(storage.datasetsStorage, winner.id);

      // Both creates derive one id, so the write itself decides between them.
      // Searching for the winner instead would find nothing this soon and leave
      // two datasets answering to a name only one may hold here.
      await expect(client.create({ name: 'race-name', description: 'Loser' })).rejects.toThrow(
        DatasetAlreadyExistsError
      );

      expect(
        Array.from(storage.datasetsStorage.docs.values())
          .filter((document) => document.name === 'race-name')
          .map((document) => document.description)
      ).toEqual(['Winner']);
    });

    it('refuses a name another create took under a later derivation of its id', async () => {
      const storage = {
        datasetsStorage: createDatasetStorageClient(),
        examplesStorage: createExamplesStorageClient(),
      };
      const { client } = createClient({ spaceId: 'marketing', storage });

      // The first derivation is held by a dataset that moved away, so creates of
      // this name fall through to the next one and race there instead.
      const moved = await client.create({ name: 'race-name', description: 'Moved' });
      await client.update(moved.id, { spaceIds: ['sales'] });

      const winner = await client.create({ name: 'race-name', description: 'Winner' });
      hideFromSearch(storage.datasetsStorage, winner.id);

      await expect(client.create({ name: 'race-name', description: 'Loser' })).rejects.toThrow(
        DatasetAlreadyExistsError
      );
    });

    it('resolves a name to the same dataset every time when duplicates predate the check', async () => {
      const storage = {
        datasetsStorage: createDatasetStorageClient(),
        examplesStorage: createExamplesStorageClient(),
      };
      const { client } = createClient({ spaceId: 'marketing', storage });

      const older = await client.create({ name: 'first', description: 'Older' });
      storage.datasetsStorage.docs.set('duplicate-id', {
        ...storage.datasetsStorage.docs.get(older.id)!,
        name: 'first',
        description: 'Newer',
        created_at: '2999-01-01T00:00:00.000Z',
      });

      expect((await client.resolveByName('first'))?.id).toBe(older.id);
      expect((await client.getByName('first'))?.id).toBe(older.id);
    });

    it('treats a dataset without a stored assignment as belonging to the default space', async () => {
      const storage = {
        datasetsStorage: createDatasetStorageClient(),
        examplesStorage: createExamplesStorageClient(),
      };
      const { client: defaultClient } = createClient({ spaceId: DEFAULT_SPACE_ID, storage });
      const { client: otherClient } = createClient({ spaceId: 'marketing', storage });

      const created = await defaultClient.create({ name: 'legacy', description: 'A dataset' });
      // Simulate a dataset written before space awareness.
      delete storage.datasetsStorage.docs.get(created.id)!.space_ids;

      const fetched = await defaultClient.get(created.id);
      expect(fetched?.space_ids).toEqual([DEFAULT_SPACE_ID]);
      await expect(otherClient.get(created.id)).resolves.toBeUndefined();
    });

    it('keeps the assignment when an unrelated field is written', async () => {
      const storage = {
        datasetsStorage: createDatasetStorageClient(),
        examplesStorage: createExamplesStorageClient(),
      };
      const { client } = createClient({ spaceId: 'marketing', storage });

      const created = await client.create({
        name: 'dataset-1',
        description: 'A dataset',
        spaceIds: ['marketing', 'sales'],
      });

      // Writes replace the whole document, so an example insert is the likeliest
      // path to drop a field nobody restated.
      await client.addExamples(created.id, [baseExampleA]);
      await client.update(created.id, { description: 'Updated' });

      expect(storage.datasetsStorage.docs.get(created.id)?.space_ids).toEqual([
        'marketing',
        'sales',
      ]);
    });

    it('detaches a shared dataset from one space instead of deleting it', async () => {
      const [marketing, sales] = createClientsInSpaces(['marketing', 'sales']);

      const created = await marketing.create({
        name: 'dataset-1',
        description: 'A dataset',
        examples: [baseExampleA],
        spaceIds: ['marketing', 'sales'],
      });

      await expect(marketing.delete(created.id)).resolves.toBe('unshared');
      await expect(marketing.get(created.id)).resolves.toBeUndefined();

      const remaining = await sales.get(created.id);
      expect(remaining?.space_ids).toEqual(['sales']);
      expect(remaining?.examples).toHaveLength(1);
    });

    it('cannot delete or detach a dataset from a space it is not assigned to', async () => {
      const [marketing, sales] = createClientsInSpaces(['marketing', 'sales']);

      const created = await marketing.create({
        name: 'dataset-1',
        description: 'A dataset',
        examples: [baseExampleA],
      });

      await expect(sales.delete(created.id)).resolves.toBe('not_found');
      await expect(sales.delete(created.id, { intent: 'delete' })).resolves.toBe('not_found');
      await expect(sales.delete(created.id, { intent: 'unshare' })).resolves.toBe('not_found');

      const untouched = await marketing.get(created.id);
      expect(untouched?.space_ids).toEqual(['marketing']);
      expect(untouched?.examples).toHaveLength(1);
    });

    it('deletes for real once the last space lets go', async () => {
      const [marketing, sales] = createClientsInSpaces(['marketing', 'sales']);

      const created = await marketing.create({
        name: 'dataset-1',
        description: 'A dataset',
        examples: [baseExampleA],
        spaceIds: ['marketing', 'sales'],
      });

      await marketing.delete(created.id);

      await expect(sales.delete(created.id)).resolves.toBe('deleted');
      await expect(sales.get(created.id)).resolves.toBeUndefined();
    });

    it('refuses to delete a dataset the caller meant to only stop sharing', async () => {
      const [marketing, sales] = createClientsInSpaces(['marketing', 'sales']);

      const created = await marketing.create({
        name: 'dataset-1',
        description: 'A dataset',
        examples: [baseExampleA],
        spaceIds: ['marketing', 'sales'],
      });
      await sales.delete(created.id);

      // Marketing is the last space holding it now, so honouring the request
      // would destroy the examples the caller was told would survive.
      await expect(marketing.delete(created.id, { intent: 'unshare' })).resolves.toBe(
        'intent_mismatch'
      );
      await expect(marketing.get(created.id)).resolves.toBeDefined();
    });

    it('refuses to unshare a dataset the caller meant to delete', async () => {
      const [marketing, sales] = createClientsInSpaces(['marketing', 'sales']);

      const created = await marketing.create({ name: 'dataset-1', description: 'A dataset' });
      await marketing.update(created.id, { spaceIds: ['marketing', 'sales'] });

      await expect(marketing.delete(created.id, { intent: 'delete' })).resolves.toBe(
        'intent_mismatch'
      );
      await expect(sales.get(created.id)).resolves.toBeDefined();
    });

    it('carries out the delete the caller asked for when it still fits', async () => {
      const [marketing, sales] = createClientsInSpaces(['marketing', 'sales']);

      const shared = await marketing.create({
        name: 'dataset-1',
        description: 'A dataset',
        spaceIds: ['marketing', 'sales'],
      });
      const alone = await marketing.create({ name: 'dataset-2', description: 'A dataset' });

      await expect(marketing.delete(shared.id, { intent: 'unshare' })).resolves.toBe('unshared');
      await expect(marketing.delete(alone.id, { intent: 'delete' })).resolves.toBe('deleted');
      await expect(sales.get(shared.id)).resolves.toBeDefined();
    });

    it('refuses to reach an example through a dataset the space cannot see', async () => {
      const [marketing, sales] = createClientsInSpaces(['marketing', 'sales']);

      const created = await marketing.create({
        name: 'dataset-1',
        description: 'A dataset',
        examples: [baseExampleA],
      });
      const [example] = created.examples;

      await expect(sales.deleteExample(example.id, created.id)).rejects.toThrow(
        ExampleNotFoundError
      );
      await expect(
        sales.updateExample(example.id, { output: { expected: 'changed' } }, created.id)
      ).rejects.toThrow(ExampleNotFoundError);

      const untouched = await marketing.get(created.id);
      expect(untouched?.examples).toHaveLength(1);
      expect(untouched?.examples[0].output).toEqual(baseExampleA.output);
    });

    it('never stores an empty assignment, which would read as the default space', async () => {
      const storage = {
        datasetsStorage: createDatasetStorageClient(),
        examplesStorage: createExamplesStorageClient(),
      };
      const { client } = createClient({ spaceId: 'marketing', storage });

      const created = await client.create({
        name: 'dataset-1',
        description: 'A dataset',
        spaceIds: [],
      });

      expect(storage.datasetsStorage.docs.get(created.id)?.space_ids).toEqual(['marketing']);
    });
  });

  describe('tags and maturity', () => {
    it('normalizes tags on create and stores maturity', async () => {
      const { client } = createClient();

      const created = await client.create({
        name: 'dataset-1',
        description: 'A dataset',
        tags: ['  Golden  ', 'golden', 'Regression-Suite', ''],
        maturity: 'golden',
      });

      expect(created.tags).toEqual(['golden', 'regression-suite']);
      expect(created.maturity).toBe('golden');
    });

    it('leaves untagged datasets without tag fields', async () => {
      const { client, datasetsStorage } = createClient();

      const created = await client.create({ name: 'dataset-1', description: 'A dataset' });

      expect(created.tags).toBeUndefined();
      expect(created.maturity).toBeUndefined();
      expect(datasetsStorage.docs.get(created.id)).not.toHaveProperty('tags');
      expect(datasetsStorage.docs.get(created.id)).not.toHaveProperty('maturity');
    });

    it('updates tags and maturity independently of the description', async () => {
      const { client } = createClient();

      const created = await client.create({
        name: 'dataset-1',
        description: 'A dataset',
        tags: ['raw-capture'],
        maturity: 'raw',
      });

      const withNewTags = await client.update(created.id, { tags: ['cleaned-up'] });
      expect(withNewTags?.tags).toEqual(['cleaned-up']);
      expect(withNewTags?.maturity).toBe('raw');
      expect(withNewTags?.description).toBe('A dataset');

      const withNewDescription = await client.update(created.id, { description: 'Updated' });
      expect(withNewDescription?.description).toBe('Updated');
      expect(withNewDescription?.tags).toEqual(['cleaned-up']);
      expect(withNewDescription?.maturity).toBe('raw');
    });

    it('clears tags with an empty array and maturity with null', async () => {
      const { client } = createClient();

      const created = await client.create({
        name: 'dataset-1',
        description: 'A dataset',
        tags: ['golden'],
        maturity: 'golden',
      });

      const cleared = await client.update(created.id, { tags: [], maturity: null });

      expect(cleared?.tags).toBeUndefined();
      expect(cleared?.maturity).toBeUndefined();
    });

    // Dataset documents are rewritten wholesale on every example change, so a
    // regression here silently wipes curation metadata.
    it('preserves tags and maturity when examples change', async () => {
      const { client } = createClient();

      const created = await client.create({
        name: 'dataset-1',
        description: 'A dataset',
        tags: ['golden'],
        maturity: 'golden',
        examples: [baseExampleA],
      });
      expect(created.tags).toEqual(['golden']);

      await client.addExamples(created.id, [baseExampleB]);
      const afterAdd = await client.get(created.id);
      expect(afterAdd?.tags).toEqual(['golden']);
      expect(afterAdd?.maturity).toBe('golden');
      expect(afterAdd?.examples_count).toBe(2);

      await client.deleteExample(created.examples[0].id, created.id);
      const afterDelete = await client.get(created.id);
      expect(afterDelete?.tags).toEqual(['golden']);
      expect(afterDelete?.maturity).toBe('golden');
    });

    // Omitting tags from a write is one way to lose them; the other is timing.
    // A suite adding examples reads the dataset, then writes it back, and a tag
    // edit landing in that gap must not be rolled back by the stale copy.
    it('keeps tags saved concurrently with an example write', async () => {
      let raceNextRead: (() => void) | undefined;
      const { client, datasetsStorage } = createClient({
        onReadForWrite: () => raceNextRead?.(),
      });

      const created = await client.create({
        name: 'dataset-1',
        description: 'A dataset',
        tags: ['stale'],
      });

      raceNextRead = () => {
        // One-shot: the retry must see the competing write, not another race.
        raceNextRead = undefined;
        const current = datasetsStorage.docs.get(created.id)!;
        datasetsStorage.docs.set(created.id, { ...current, tags: ['curated'], maturity: 'golden' });
        datasetsStorage.seqNos.set(created.id, (datasetsStorage.seqNos.get(created.id) ?? 0) + 1);
      };

      await client.addExamples(created.id, [baseExampleA]);

      const afterRace = await client.get(created.id);
      expect(afterRace?.tags).toEqual(['curated']);
      expect(afterRace?.maturity).toBe('golden');
      // The retry still lands the count it was asked to write.
      expect(afterRace?.examples_count).toBe(1);
    });

    it('reports an update as a miss when the dataset is deleted mid-write', async () => {
      const harness: { current?: () => void } = {};
      const { client, datasetsStorage } = createClient({
        onReadForWrite: () => harness.current?.(),
      });

      const created = await client.create({ name: 'dataset-1', description: 'A dataset' });

      harness.current = () => {
        harness.current = undefined;
        datasetsStorage.docs.delete(created.id);
        datasetsStorage.seqNos.delete(created.id);
      };

      await expect(client.update(created.id, { tags: ['golden'] })).resolves.toBeUndefined();
    });

    // Under sustained contention the retries run out. What happens then depends on
    // what the write was carrying, because only one of the two is recoverable.
    describe('when conflicts outlast the retries', () => {
      const withoutRetryDelays = async <T>(run: () => Promise<T>): Promise<T> => {
        jest.useFakeTimers();
        try {
          const settled = run().then(
            (value) => () => value,
            (error) => () => {
              throw error;
            }
          );
          await jest.advanceTimersByTimeAsync(10_000);
          return (await settled)();
        } finally {
          jest.useRealTimers();
        }
      };

      // Never disarmed, so every attempt reads a version that is stale by the time
      // it writes.
      const raceEveryRead =
        (storage: { docs: Map<string, DatasetStorageDocument>; seqNos: Map<string, number> }) =>
        () => {
          for (const [id, document] of storage.docs) {
            storage.docs.set(id, { ...document, description: `touched-${Date.now()}` });
            storage.seqNos.set(id, (storage.seqNos.get(id) ?? 0) + 1);
          }
        };

      it('lets an example write through, leaving the count to self-correct', async () => {
        const harness: { current?: () => void } = {};
        const { client, datasetsStorage, logger } = createClient({
          onReadForWrite: () => harness.current?.(),
        });

        const created = await client.create({ name: 'dataset-1', description: 'A dataset' });
        harness.current = raceEveryRead(datasetsStorage);

        // The examples themselves are written before the dataset is touched, so
        // failing here would report an error for work that already succeeded.
        await expect(
          withoutRetryDelays(() => client.addExamples(created.id, [baseExampleA]))
        ).resolves.toEqual({ added: 1, conflicts: 0 });
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(created.id));
      });

      it('surfaces a metadata edit that could not be applied', async () => {
        const harness: { current?: () => void } = {};
        const { client, datasetsStorage } = createClient({
          onReadForWrite: () => harness.current?.(),
        });

        const created = await client.create({ name: 'dataset-1', description: 'A dataset' });
        harness.current = raceEveryRead(datasetsStorage);

        await expect(
          withoutRetryDelays(() => client.update(created.id, { tags: ['golden'] }))
        ).rejects.toThrow(/conflict/i);
      });
    });

    it('preserves tags and maturity when the example count is rewritten', async () => {
      const { client, datasetsStorage } = createClient();

      const created = await client.create({
        name: 'dataset-1',
        description: 'A dataset',
        tags: ['golden'],
        maturity: 'golden',
        examples: [baseExampleA],
      });

      await client.addExamples(created.id, [baseExampleB]);

      expect(datasetsStorage.docs.get(created.id)).toMatchObject({
        tags: ['golden'],
        maturity: 'golden',
        examples_count: 2,
      });
    });

    it('applies declared tags on upsert and keeps undeclared ones', async () => {
      const { client } = createClient();

      const created = await client.create({
        name: 'dataset-1',
        description: 'A dataset',
        tags: ['golden'],
        maturity: 'golden',
        examples: [baseExampleA],
      });

      // A suite that doesn't mention tags must not wipe tags set in the UI.
      await client.upsert({
        name: 'dataset-1',
        description: 'A dataset',
        examples: [baseExampleA, baseExampleB],
      });
      expect((await client.get(created.id))?.tags).toEqual(['golden']);

      await client.upsert({
        name: 'dataset-1',
        description: 'A dataset',
        tags: ['cleaned-up'],
        maturity: 'cleaned',
        examples: [baseExampleA, baseExampleB],
      });
      const upserted = await client.get(created.id);
      expect(upserted?.tags).toEqual(['cleaned-up']);
      expect(upserted?.maturity).toBe('cleaned');
    });

    it('requires every filter tag to be present and matches case-insensitively', async () => {
      const { client } = createClient();

      await client.create({
        name: 'both',
        description: 'A dataset',
        tags: ['golden', 'esql'],
      });
      await client.create({ name: 'one', description: 'A dataset', tags: ['golden'] });
      await client.create({ name: 'none', description: 'A dataset' });

      const singleTag = await client.list({ tags: ['golden'] });
      expect(singleTag.datasets.map(({ name }) => name).sort()).toEqual(['both', 'one']);

      const bothTags = await client.list({ tags: ['GOLDEN', 'esql'] });
      expect(bothTags.total).toBe(1);
      expect(bothTags.datasets.map(({ name }) => name)).toEqual(['both']);
    });

    it('filters by any of the requested maturity levels', async () => {
      const { client } = createClient();

      await client.create({ name: 'raw-one', description: 'A dataset', maturity: 'raw' });
      await client.create({ name: 'cleaned-one', description: 'A dataset', maturity: 'cleaned' });
      await client.create({ name: 'golden-one', description: 'A dataset', maturity: 'golden' });

      const result = await client.list({ maturity: ['raw', 'golden'] });

      expect(result.total).toBe(2);
      expect(result.datasets.map(({ name }) => name).sort()).toEqual(['golden-one', 'raw-one']);
    });

    it('sorts by maturity alphabetically, leaving datasets without one last', async () => {
      const { client } = createClient();

      await client.create({ name: 'raw-one', description: 'A dataset', maturity: 'raw' });
      await client.create({ name: 'unset', description: 'A dataset' });
      await client.create({ name: 'golden-one', description: 'A dataset', maturity: 'golden' });
      await client.create({ name: 'cleaned-one', description: 'A dataset', maturity: 'cleaned' });

      const ascending = await client.list({ sortField: 'maturity', sortOrder: 'asc' });
      expect(ascending.datasets.map(({ name }) => name)).toEqual([
        'cleaned-one',
        'golden-one',
        'raw-one',
        'unset',
      ]);

      // Reversing the order flips the levels but keeps the unset dataset last.
      const descending = await client.list({ sortField: 'maturity', sortOrder: 'desc' });
      expect(descending.datasets.map(({ name }) => name)).toEqual([
        'raw-one',
        'golden-one',
        'cleaned-one',
        'unset',
      ]);
    });

    it('reports facet counts that ignore the active filters but honour the search term', async () => {
      const { client } = createClient();

      await client.create({
        name: 'kibana-golden',
        description: 'A dataset',
        tags: ['golden'],
        maturity: 'golden',
      });
      await client.create({
        name: 'kibana-raw',
        description: 'A dataset',
        tags: ['raw-capture'],
        maturity: 'raw',
      });
      await client.create({
        name: 'other',
        description: 'Unrelated',
        tags: ['golden'],
        maturity: 'golden',
      });

      // Filtering to one tag must still offer the others as options.
      const filtered = await client.list({ tags: ['golden'] });
      expect(filtered.total).toBe(2);
      expect(filtered.facets.tags).toEqual([
        { value: 'golden', count: 2 },
        { value: 'raw-capture', count: 1 },
      ]);
      expect(filtered.facets.maturity).toEqual([
        { value: 'golden', count: 2 },
        { value: 'raw', count: 1 },
      ]);

      // Searching does narrow the facets, since it narrows what's on the page.
      const searched = await client.list({ search: 'kibana' });
      expect(searched.facets.tags).toEqual([
        { value: 'golden', count: 1 },
        { value: 'raw-capture', count: 1 },
      ]);
    });
  });
});
