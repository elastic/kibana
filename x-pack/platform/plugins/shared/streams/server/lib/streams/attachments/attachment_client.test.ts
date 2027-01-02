/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { rulesClientMock } from '@kbn/alerting-plugin/server/mocks';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { SavedObject } from '@kbn/core/server';
import type {
  IStorageClient,
  StorageClientBulkResponse,
  StorageClientDeleteRequest,
  StorageClientGetRequest,
  StorageClientIndexRequest,
  StorageClientIndexResponse,
  StorageClientSearchRequest,
} from '@kbn/storage-adapter';
import { AttachmentClient } from './attachment_client';
import { STREAM_NAMES, type AttachmentStorageSettings } from './storage_settings';
import type { AttachmentDocument, AttachmentLink } from './types';
import { getAttachmentLinkUuid } from './utils';

const dashboard = { type: 'dashboard', id: 'dashboard-1' } as const;
const secondDashboard = { type: 'dashboard', id: 'dashboard-2' } as const;
const dashboardUuid = getAttachmentLinkUuid(dashboard);
const secondDashboardUuid = getAttachmentLinkUuid(secondDashboard);
const indexName = '.kibana_streams_attachments-000001';

const responseError = (statusCode: number, type: string) =>
  new errors.ResponseError({
    statusCode,
    body: { error: { type } },
    headers: {},
    warnings: [],
    meta: {} as never,
  });

const versionConflict = () => responseError(409, 'version_conflict_engine_exception');

type AttachmentStorageClient = IStorageClient<AttachmentStorageSettings, AttachmentDocument>;
type BulkRequest = Parameters<AttachmentStorageClient['bulk']>[0];
type GetResult = Awaited<ReturnType<AttachmentStorageClient['get']>> & {
  _source: AttachmentDocument;
};

const createStorage = () => {
  const documents = new Map<string, GetResult>();
  let refreshed = new Map(documents);
  let seqNo = 0;

  const validateVersion = ({
    id,
    if_seq_no: expectedSeqNo,
    if_primary_term: expectedPrimaryTerm,
  }: StorageClientDeleteRequest) => {
    const current = documents.get(id);
    if (
      expectedSeqNo !== undefined &&
      (current?._seq_no !== expectedSeqNo || current?._primary_term !== expectedPrimaryTerm)
    ) {
      throw versionConflict();
    }
  };

  const applyIndex = ({
    id,
    document,
    op_type: opType,
    if_seq_no,
    if_primary_term,
  }: StorageClientIndexRequest<AttachmentDocument>): StorageClientIndexResponse => {
    if (!id || !document) {
      throw new Error('Expected a document ID and source');
    }
    validateVersion({ id, if_seq_no, if_primary_term });
    const current = documents.get(id);
    if (opType === 'create' && current) {
      throw versionConflict();
    }
    const metadata = {
      _id: id,
      _index: indexName,
      _seq_no: seqNo++,
      _primary_term: 1,
      _version: (current?._version ?? 0) + 1,
    };
    documents.set(id, { ...metadata, _source: document, found: true });
    return {
      ...metadata,
      _shards: { total: 1, successful: 1, failed: 0 },
      result: current ? 'updated' : 'created',
    };
  };

  const applyDelete = (request: StorageClientDeleteRequest) => {
    validateVersion(request);
    const deleted = documents.delete(request.id);
    return { acknowledged: true, result: deleted ? ('deleted' as const) : ('not_found' as const) };
  };

  const applyBulkItem = (
    operation: BulkRequest['operations'][number]
  ): StorageClientBulkResponse['items'][number] => {
    const action = 'create' in operation ? 'create' : 'index' in operation ? 'index' : 'delete';
    const params =
      'create' in operation
        ? operation.create
        : 'index' in operation
          ? operation.index
          : operation.delete;
    const item = { _id: params._id, _index: indexName };
    try {
      if ('delete' in operation) {
        const { _id, ...version } = operation.delete;
        const { result } = applyDelete({ id: _id, ...version });
        return { delete: { ...item, status: result === 'deleted' ? 200 : 404, result } };
      }
      const { result } =
        'create' in operation
          ? applyIndex({ id: item._id, document: operation.create.document, op_type: 'create' })
          : applyIndex({ id: item._id, ...operation.index });
      return { [action]: { ...item, status: result === 'created' ? 201 : 200, result } };
    } catch (error) {
      if (!(error instanceof errors.ResponseError)) {
        throw error;
      }
      return { [action]: { ...item, status: error.statusCode ?? 500, error: error.body.error } };
    }
  };

  const applyBulk = ({ operations }: BulkRequest): StorageClientBulkResponse => {
    const items = operations.map(applyBulkItem);
    return {
      items,
      took: 1,
      errors: items.some((item) => (item.create ?? item.index ?? item.delete)?.error),
    };
  };

  const requireDocument = (document: GetResult | undefined) => {
    if (!document) {
      throw responseError(404, 'document_missing_exception');
    }
    return {
      ...document,
      _source: { ...document._source, [STREAM_NAMES]: [...document._source[STREAM_NAMES]] },
    };
  };

  const storageClient = {
    get: jest.fn(async ({ id }: StorageClientGetRequest) => requireDocument(documents.get(id))),
    index: jest.fn(async (request: StorageClientIndexRequest<AttachmentDocument>) =>
      applyIndex(request)
    ),
    delete: jest.fn(async (request: StorageClientDeleteRequest) => applyDelete(request)),
    bulk: jest.fn(async (request: BulkRequest) => applyBulk(request)),
    search: jest.fn().mockImplementation(async ({ query }: StorageClientSearchRequest) => {
      const clauses = query?.bool?.filter ?? [];
      const filters = Array.isArray(clauses) ? clauses : [clauses];
      const hits = [...refreshed.values()].filter(({ _source }) =>
        filters.every(
          (filter) =>
            filter !== undefined &&
            'terms' in filter &&
            Object.entries(filter.terms ?? {}).every(([field, values]) => {
              const value = _source[field as keyof AttachmentDocument];
              const documentValues = Array.isArray(value) ? value : [value];
              return (
                Array.isArray(values) && documentValues.some((entry) => values.includes(entry))
              );
            })
        )
      );
      return { hits: { hits } };
    }),
    clean: jest.fn(),
    existsIndex: jest.fn(),
    esql: jest.fn(),
    reconcileMappings: jest.fn(),
  } satisfies AttachmentStorageClient;

  return {
    storageClient,
    applyBulk,
    refresh: () => {
      refreshed = new Map(documents);
    },
    raceNextReads: () => {
      const reads = Promise.withResolvers<void>();
      storageClient.get
        .mockImplementationOnce(async ({ id }) => {
          const current = documents.get(id);
          await reads.promise;
          return requireDocument(current);
        })
        .mockImplementationOnce(async ({ id }) => {
          const current = documents.get(id);
          reads.resolve();
          return requireDocument(current);
        });
    },
  };
};

const createClient = () => {
  const storage = createStorage();
  const soClient = savedObjectsClientMock.create();
  soClient.bulkGet.mockImplementation(async (links) => ({
    saved_objects: links.map(({ id, type }): SavedObject => ({
      id,
      type,
      attributes: { title: id },
      references: [],
    })),
  }));
  const client = new AttachmentClient({
    storageClient: storage.storageClient,
    soClient,
    internalSoClient: savedObjectsClientMock.create(),
    rulesClient: rulesClientMock.create(),
  });
  const getStreamNames = async (link: AttachmentLink = dashboard) => {
    const result = await storage.storageClient.get({ id: getAttachmentLinkUuid(link) });
    return result._source[STREAM_NAMES];
  };
  return { ...storage, client, getStreamNames };
};

describe('AttachmentClient versioned writes', () => {
  it('keeps both concurrent links to an existing dashboard', async () => {
    const { client, raceNextReads, getStreamNames, storageClient } = createClient();
    await client.linkAttachment('logs.original', dashboard);
    raceNextReads();

    await Promise.all([
      client.linkAttachment('logs.otel', dashboard),
      client.linkAttachment('logs.ecs', dashboard),
    ]);

    expect(storageClient.index.mock.calls).toHaveLength(4);
    expect((await getStreamNames()).sort()).toEqual(['logs.ecs', 'logs.original', 'logs.otel']);
  });

  it('keeps a concurrent link and unlink when the document has another link', async () => {
    const { client, raceNextReads, getStreamNames } = createClient();
    await client.linkAttachment('logs.original', dashboard);
    await client.linkAttachment('logs.ecs', dashboard);
    raceNextReads();

    await Promise.all([
      client.linkAttachment('logs.otel', dashboard),
      client.unlinkAttachment('logs.ecs', dashboard),
    ]);

    expect((await getStreamNames()).sort()).toEqual(['logs.original', 'logs.otel']);
  });

  it('rejects a stale last unlink and keeps the concurrent new link', async () => {
    const { client, raceNextReads, getStreamNames, storageClient } = createClient();
    await client.linkAttachment('logs.ecs', dashboard);
    raceNextReads();

    await Promise.all([
      client.linkAttachment('logs.otel', dashboard),
      client.unlinkAttachment('logs.ecs', dashboard),
    ]);

    expect(storageClient.delete).toHaveBeenCalledWith({
      id: dashboardUuid,
      if_seq_no: 0,
      if_primary_term: 1,
    });
    expect(await getStreamNames()).toEqual(['logs.otel']);
  });

  it('retries the losing create as a versioned update', async () => {
    const { client, raceNextReads, getStreamNames, storageClient } = createClient();
    raceNextReads();

    await Promise.all([
      client.linkAttachment('logs.otel', dashboard),
      client.linkAttachment('logs.ecs', dashboard),
    ]);

    expect(storageClient.index).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ op_type: 'create' })
    );
    expect(storageClient.index).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ op_type: 'create' })
    );
    expect(storageClient.index).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ if_seq_no: 0, if_primary_term: 1 })
    );
    expect((await getStreamNames()).sort()).toEqual(['logs.ecs', 'logs.otel']);
  });

  it('retries only the conflicting bulk sync item and retains links invisible to search', async () => {
    const { client, applyBulk, getStreamNames, refresh, storageClient } = createClient();
    await client.linkAttachment('logs.original', dashboard);
    refresh();
    await client.linkAttachment('logs.ecs', dashboard);
    storageClient.get.mockClear();
    storageClient.bulk.mockImplementationOnce(async (request) => {
      await client.linkAttachment('logs.concurrent', dashboard);
      return applyBulk(request);
    });

    await client.syncAttachmentList('logs.otel', [dashboard, secondDashboard]);

    expect(storageClient.bulk).toHaveBeenCalledTimes(2);
    expect(storageClient.bulk).toHaveBeenNthCalledWith(1, {
      operations: [
        {
          index: expect.objectContaining({ _id: dashboardUuid, if_seq_no: 1, if_primary_term: 1 }),
        },
        { create: expect.objectContaining({ _id: secondDashboardUuid }) },
      ],
    });
    expect(storageClient.bulk).toHaveBeenNthCalledWith(2, {
      operations: [
        {
          index: expect.objectContaining({ _id: dashboardUuid, if_seq_no: 2, if_primary_term: 1 }),
        },
      ],
    });
    expect(
      storageClient.get.mock.calls.filter(([{ id }]) => id === secondDashboardUuid)
    ).toHaveLength(1);
    expect((await getStreamNames()).sort()).toEqual([
      'logs.concurrent',
      'logs.ecs',
      'logs.original',
      'logs.otel',
    ]);
    expect(await getStreamNames(secondDashboard)).toEqual(['logs.otel']);
  });

  it('retries a bulk delete conflict as an update when another stream links the dashboard', async () => {
    const { client, applyBulk, getStreamNames, storageClient } = createClient();
    await client.linkAttachment('logs.ecs', dashboard);
    storageClient.bulk.mockImplementationOnce(async (request) => {
      await client.linkAttachment('logs.otel', dashboard);
      return applyBulk(request);
    });

    await client.bulk('logs.ecs', [{ delete: { attachment: dashboard } }]);

    expect(storageClient.bulk).toHaveBeenNthCalledWith(1, {
      operations: [{ delete: { _id: dashboardUuid, if_seq_no: 0, if_primary_term: 1 } }],
    });
    expect(storageClient.bulk).toHaveBeenNthCalledWith(2, {
      operations: [
        {
          index: expect.objectContaining({ _id: dashboardUuid, if_seq_no: 1, if_primary_term: 1 }),
        },
      ],
    });
    expect(await getStreamNames()).toEqual(['logs.otel']);
  });

  it('uses the last bulk operation for each attachment on the stream', async () => {
    const { client, getStreamNames, storageClient } = createClient();
    await client.linkAttachment('logs.otel', secondDashboard);

    await client.bulk('logs.otel', [
      { delete: { attachment: dashboard } },
      { index: { attachment: secondDashboard } },
      { index: { attachment: dashboard } },
      { delete: { attachment: secondDashboard } },
    ]);

    expect(await getStreamNames()).toEqual(['logs.otel']);
    await expect(storageClient.get({ id: secondDashboardUuid })).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it('stops retrying single writes after four conflicting attempts', async () => {
    const { client, storageClient } = createClient();
    storageClient.index.mockRejectedValue(versionConflict());

    await expect(client.linkAttachment('logs.otel', dashboard)).rejects.toThrow(
      'Could not link attachment dashboard:dashboard-1 after 4 attempts due to version conflicts'
    );
    expect(storageClient.get).toHaveBeenCalledTimes(4);
    expect(storageClient.index).toHaveBeenCalledTimes(4);
  });

  it('bounds bulk conflicts and reports other failures without retrying them', async () => {
    const { client, storageClient } = createClient();
    storageClient.bulk.mockImplementation(async ({ operations }) => ({
      took: 1,
      errors: true,
      items: operations.map((operation) => {
        if (!('create' in operation) || !operation.create._id) {
          throw new Error('Expected a create with an ID');
        }
        const { _id } = operation.create;
        const status = _id === dashboardUuid ? 409 : 400;
        return {
          create: { _id, _index: indexName, status, error: { type: `test_error_${status}` } },
        };
      }),
    }));

    await expect(
      client.bulk('logs.otel', [
        { index: { attachment: dashboard } },
        { index: { attachment: secondDashboard } },
      ])
    ).rejects.toThrow(/version conflicts after 4 attempts.*test_error_409.*test_error_400/);

    expect(storageClient.bulk.mock.calls.map(([{ operations }]) => operations.length)).toEqual([
      2, 1, 1, 1,
    ]);
    expect(
      storageClient.get.mock.calls.filter(([{ id }]) => id === secondDashboardUuid)
    ).toHaveLength(1);
  });
});
