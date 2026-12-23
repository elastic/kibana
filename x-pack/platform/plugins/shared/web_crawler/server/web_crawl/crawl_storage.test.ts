/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClientMock } from '@kbn/core/server/mocks';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { StorageIndexAdapter } from '@kbn/storage-adapter';
import type { CrawlDocument, CrawlStorage } from './crawl_storage';
import { WEB_CRAWLS_INDEX_NAME, createCrawlStorage } from './crawl_storage';

jest.mock('@kbn/storage-adapter', () => ({
  ...jest.requireActual('@kbn/storage-adapter'),
  StorageIndexAdapter: jest.fn(),
}));

const MockStorageIndexAdapter = StorageIndexAdapter as unknown as jest.Mock;

const CRAWL_ID = 'crawl-1';
const BACKING_INDEX = `${WEB_CRAWLS_INDEX_NAME}-000001`;

const DOCUMENT: CrawlDocument = {
  url: 'https://example.com/',
  index_name: 'web-crawl-example.com',
  inference_id: '.jina-reader',
  target_indices: ['web-crawl-example.com'],
  status: 'running',
  max_depth: 2,
  max_documents: 500,
  started_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:03.000Z',
  documents_count: 4,
  failed_count: 1,
  requested_count: 9,
  queued_count: 20,
  include_paths: [],
  exclude_paths: [],
  seed_urls: [],
  sitemap_urls: [],
  file_extensions: [],
  skipped_robots_count: 0,
  skipped_rules_count: 0,
  purged_count: 0,
};

const createEsError = (statusCode: number) =>
  Object.assign(new Error(`status ${statusCode}`), { statusCode });

const toUpdateResponse = (source?: CrawlDocument) => ({
  _id: CRAWL_ID,
  _index: BACKING_INDEX,
  _version: 2,
  result: 'updated' as const,
  _shards: { total: 1, successful: 1, failed: 0 },
  ...(source ? { get: { found: true, _source: source } } : {}),
});

describe('createCrawlStorage', () => {
  let esClient: ElasticsearchClientMock;
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;
  let storageClient: { index: jest.Mock; search: jest.Mock; delete: jest.Mock };
  let storage: CrawlStorage;

  const mockSearchHits = (hits: Array<{ _id?: string; _source?: CrawlDocument }>) => {
    storageClient.search.mockResolvedValue({ hits: { hits } });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    logger = loggingSystemMock.createLogger();
    storageClient = { index: jest.fn(), search: jest.fn(), delete: jest.fn() };
    MockStorageIndexAdapter.mockImplementation(() => ({ getClient: () => storageClient }));

    storage = createCrawlStorage(esClient, logger);
  });

  it('stores crawls in a dedicated Kibana index through the given client', () => {
    const [client, adapterLogger, settings] = MockStorageIndexAdapter.mock.calls[0];
    expect(client).toBe(esClient);
    expect(adapterLogger).toBe(logger);
    expect(settings.name).toBe('.kibana_web_crawls');
    expect(settings.schema.properties).toMatchObject({
      index_name: { type: 'keyword' },
      target_indices: { type: 'keyword' },
      status: { type: 'keyword' },
      started_at: { type: 'date' },
      cancel_requested: { type: 'boolean' },
      seed_urls: { type: 'keyword', ignore_above: 2048 },
    });
  });

  describe('create', () => {
    it('creates the document under the crawl ID and makes it searchable', async () => {
      storageClient.index.mockResolvedValue({ _index: BACKING_INDEX, result: 'created' });

      await expect(storage.create(CRAWL_ID, DOCUMENT)).resolves.toBeUndefined();

      expect(storageClient.index).toHaveBeenCalledWith({
        id: CRAWL_ID,
        document: DOCUMENT,
        op_type: 'create',
        refresh: true,
      });
    });

    it('fails when a crawl with the same ID exists', async () => {
      const conflict = createEsError(409);
      storageClient.index.mockRejectedValue(conflict);

      await expect(storage.create(CRAWL_ID, DOCUMENT)).rejects.toBe(conflict);
    });
  });

  describe('get', () => {
    it('reads the live document by ID instead of searching for it', async () => {
      esClient.get.mockResolvedValue({
        _id: CRAWL_ID,
        _index: BACKING_INDEX,
        found: true,
        _source: DOCUMENT,
      });

      await expect(storage.get(CRAWL_ID)).resolves.toEqual({ ...DOCUMENT, id: CRAWL_ID });

      expect(esClient.get).toHaveBeenCalledWith({ index: WEB_CRAWLS_INDEX_NAME, id: CRAWL_ID });
      expect(storageClient.search).not.toHaveBeenCalled();
    });

    it('returns undefined when the crawl or the index does not exist, or the document has no source', async () => {
      esClient.get.mockRejectedValueOnce(createEsError(404));
      await expect(storage.get(CRAWL_ID)).resolves.toBeUndefined();

      esClient.get.mockResolvedValueOnce({ _id: CRAWL_ID, _index: BACKING_INDEX, found: true });
      await expect(storage.get(CRAWL_ID)).resolves.toBeUndefined();
    });

    it('rethrows any other failure', async () => {
      const error = createEsError(403);
      esClient.get.mockRejectedValueOnce(error);
      await expect(storage.get(CRAWL_ID)).rejects.toBe(error);

      esClient.get.mockRejectedValueOnce(new Error('connection reset'));
      await expect(storage.get(CRAWL_ID)).rejects.toThrow('connection reset');
    });
  });

  describe('update', () => {
    const PATCH: Partial<CrawlDocument> = {
      documents_count: 7,
      updated_at: '2026-01-01T00:00:06.000Z',
    };

    it('writes only the patched fields, without refreshing, and returns the crawl as stored', async () => {
      const stored: CrawlDocument = { ...DOCUMENT, ...PATCH, cancel_requested: true };
      esClient.update.mockResolvedValue(toUpdateResponse(stored));

      await expect(storage.update(CRAWL_ID, PATCH)).resolves.toEqual({ ...stored, id: CRAWL_ID });

      expect(esClient.update).toHaveBeenCalledWith(
        {
          index: WEB_CRAWLS_INDEX_NAME,
          id: CRAWL_ID,
          doc: PATCH,
          refresh: false,
          retry_on_conflict: 3,
          _source: true,
        },
        { signal: undefined }
      );
    });

    it('ties the request to the signal it is given', async () => {
      esClient.update.mockResolvedValue(toUpdateResponse(DOCUMENT));
      const { signal } = new AbortController();

      await storage.update(CRAWL_ID, PATCH, { signal });

      expect(esClient.update).toHaveBeenCalledWith(expect.anything(), { signal });
    });

    it('refreshes when asked to', async () => {
      esClient.update.mockResolvedValue(toUpdateResponse(DOCUMENT));

      await storage.update(CRAWL_ID, PATCH, { refresh: true });

      expect(esClient.update).toHaveBeenCalledWith(
        expect.objectContaining({ refresh: true }),
        expect.anything()
      );
    });

    it('returns undefined when the crawl no longer exists or Elasticsearch does not return it', async () => {
      esClient.update.mockRejectedValueOnce(createEsError(404));
      await expect(storage.update(CRAWL_ID, PATCH)).resolves.toBeUndefined();

      esClient.update.mockResolvedValueOnce(toUpdateResponse());
      await expect(storage.update(CRAWL_ID, PATCH)).resolves.toBeUndefined();
    });

    it('rethrows any other failure', async () => {
      const error = createEsError(409);
      esClient.update.mockRejectedValue(error);

      await expect(storage.update(CRAWL_ID, PATCH)).rejects.toBe(error);
    });
  });

  describe('find', () => {
    it('lists the most recently started crawls first, without filters by default', async () => {
      mockSearchHits([]);

      await expect(storage.find({ size: 200 })).resolves.toEqual([]);

      expect(storageClient.search).toHaveBeenCalledWith({
        size: 200,
        track_total_hits: false,
        sort: [{ started_at: { order: 'desc' } }],
        query: { bool: { filter: [] } },
      });
    });

    it('filters by index names, by the indices behind them, by status, or by several', async () => {
      mockSearchHits([]);
      const indexNames = [DOCUMENT.index_name, 'docs-alias'];
      const targetIndices = ['docs-000001'];

      await storage.find({ indexNames, size: 10 });
      await storage.find({ statuses: ['failed', 'canceled'], size: 10 });
      await storage.find({ targetIndices, statuses: ['running'], size: 10 });

      expect(storageClient.search.mock.calls.map(([{ query }]) => query.bool.filter)).toEqual([
        [{ terms: { index_name: indexNames } }],
        [{ terms: { status: ['failed', 'canceled'] } }],
        [{ terms: { target_indices: targetIndices } }, { terms: { status: ['running'] } }],
      ]);
    });

    it('returns each hit with its ID, in order, skipping hits without an ID or a source', async () => {
      const older: CrawlDocument = { ...DOCUMENT, status: 'completed' };
      mockSearchHits([
        { _id: 'crawl-2', _source: DOCUMENT },
        { _source: DOCUMENT },
        { _id: 'crawl-3' },
        { _id: 'crawl-1', _source: older },
      ]);

      await expect(storage.find({ size: 10 })).resolves.toEqual([
        { ...DOCUMENT, id: 'crawl-2' },
        { ...older, id: 'crawl-1' },
      ]);
    });
  });

  describe('findIndexNames', () => {
    it('returns the index names crawls wrote to, most recently crawled first', async () => {
      storageClient.search.mockResolvedValue({
        hits: { hits: [] },
        aggregations: { index_names: { buckets: [{ key: 'newer' }, { key: 'older' }] } },
      });

      await expect(storage.findIndexNames(1000)).resolves.toEqual(['newer', 'older']);

      expect(storageClient.search).toHaveBeenCalledWith({
        size: 0,
        track_total_hits: false,
        aggs: {
          index_names: {
            terms: { field: 'index_name', size: 1000, order: { last_started_at: 'desc' } },
            aggs: { last_started_at: { max: { field: 'started_at' } } },
          },
        },
      });
    });

    it('returns nothing when no crawl was recorded', async () => {
      mockSearchHits([]);

      await expect(storage.findIndexNames(1000)).resolves.toEqual([]);
    });
  });

  describe('delete', () => {
    it('deletes the crawl, makes the deletion searchable and reports whether there was one', async () => {
      storageClient.delete.mockResolvedValueOnce({ acknowledged: true, result: 'deleted' });
      await expect(storage.delete(CRAWL_ID)).resolves.toBe(true);
      expect(storageClient.delete).toHaveBeenCalledWith({ id: CRAWL_ID, refresh: true });

      storageClient.delete.mockResolvedValueOnce({ acknowledged: true, result: 'not_found' });
      await expect(storage.delete(CRAWL_ID)).resolves.toBe(false);
    });
  });
});
