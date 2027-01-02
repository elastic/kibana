/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { AgentAccessControlMode, ToolType, isBadRequestError } from '@kbn/agent-builder-common';
import { loggerMock } from '@kbn/logging-mocks';
import type { StorageClientSearchRequest } from '@kbn/storage-adapter';
import { storageResponseError } from '../test_utils/mock_storage_get';
import { createClient as createAgentClient, createSystemClient } from './agents/persisted/client';
import { createClient as createPluginClient } from './plugins/client';
import { createClient as createSkillClient } from './skills/persisted/client';
import { createClient as createToolClient } from './tools/persisted/client';

jest.mock('@kbn/storage-adapter', () => ({
  ...jest.requireActual('@kbn/storage-adapter'),
  StorageIndexAdapter: jest.fn((client) => ({ getClient: () => client })),
}));

jest.mock('./utils', () => ({
  getUserFromRequest: jest.fn(async () => ({
    id: 'owner',
    username: 'owner',
    isAdmin: false,
    canManageSecurity: true,
  })),
}));

interface StoredSource {
  id: string;
  space: string;
  name?: string;
  description: string;
  created_at: string;
}

interface StoredDocument {
  _id: string;
  _source: StoredSource;
  _seq_no: number;
  _primary_term: number;
}

interface WriteRequest {
  id?: string;
  if_seq_no?: number;
  if_primary_term?: number;
}

const matchQuery = (document: StoredDocument, query: QueryDslQueryContainer): boolean => {
  if (!query) {
    return true;
  }
  const fields: Record<string, string | undefined> = { ...document._source, _id: document._id };
  if (query.term) {
    return Object.entries(query.term).every(([field, value]) => fields[field] === value);
  }
  if (query.exists) {
    return fields[query.exists.field] !== undefined;
  }
  if (query.bool) {
    const list = (clause?: QueryDslQueryContainer | QueryDslQueryContainer[]) =>
      clause ? [clause].flat() : [];
    return (
      list(query.bool.filter).every((clause) => matchQuery(document, clause)) &&
      list(query.bool.must_not).every((clause) => !matchQuery(document, clause)) &&
      list(query.bool.should).filter((clause) => matchQuery(document, clause)).length >=
        Number(query.bool.minimum_should_match ?? 0)
    );
  }
  throw new Error(`Unsupported search query: ${JSON.stringify(query)}`);
};

const createStorageFake = () => {
  const documents = new Map<string, StoredDocument>();
  let searchable = new Map(documents);
  let sequenceNumber = 0;
  const put = (id: string, source: StoredSource) => {
    const doc: StoredDocument = {
      _id: id,
      _source: structuredClone(source),
      _seq_no: sequenceNumber++,
      _primary_term: 1,
    };
    documents.set(id, doc);
    return doc;
  };
  const checkVersion = (request: WriteRequest, current?: StoredDocument) => {
    if (
      (request.if_seq_no !== undefined || request.if_primary_term !== undefined) &&
      (!current ||
        request.if_seq_no !== current._seq_no ||
        request.if_primary_term !== current._primary_term)
    ) {
      throw storageResponseError(409);
    }
  };

  const beforeIndex = jest.fn<void, [string]>();
  const beforeDelete = jest.fn<void, [string]>();

  return {
    documents,
    put,
    beforeIndex,
    beforeDelete,
    refresh: () => {
      searchable = new Map(documents);
    },
    get: jest.fn(async ({ id }: { id: string }) => {
      const doc = documents.get(id);
      if (!doc) {
        throw storageResponseError(404);
      }
      return structuredClone(doc);
    }),
    search: jest.fn(async ({ size, query, _source }: StorageClientSearchRequest) => ({
      hits: {
        hits: [...searchable.values()]
          .filter((doc) => matchQuery(doc, query))
          .slice(0, size)
          .map((doc) =>
            Array.isArray(_source)
              ? { _id: doc._id, _source: { id: doc._source.id } }
              : structuredClone(doc)
          ),
      },
    })),
    index: jest.fn(async (request: WriteRequest & { document: StoredSource; op_type?: string }) => {
      const id = request.id ?? `random-${sequenceNumber}`;
      beforeIndex(id);
      const current = documents.get(id);
      if (current && request.op_type === 'create') {
        throw storageResponseError(409);
      }
      checkVersion(request, current);
      return put(id, request.document);
    }),
    delete: jest.fn(async (request: WriteRequest & { id: string }) => {
      beforeDelete(request.id);
      checkVersion(request, documents.get(request.id));
      return { result: documents.delete(request.id) ? 'deleted' : 'not_found' };
    }),
  };
};

const setup = (kind: 'agent' | 'tool' | 'skill' | 'plugin') => {
  const logger = loggerMock.create();
  const storage = createStorageFake();
  const serviceAccounts = {
    isEnabled: jest.fn(() => true),
    bindWorkload: jest.fn(),
    unbindWorkload: jest.fn(),
  };
  const client = async (space = 'default') => {
    const deps = { space, logger, esClient: storage as never };
    switch (kind) {
      case 'agent': {
        const agent = await createAgentClient({
          space,
          logger,
          request: {} as never,
          security: { serviceAccounts } as never,
          elasticsearch: {
            client: {
              asScoped: () => ({ asCurrentUser: {}, asInternalUser: storage }),
            },
          } as never,
          toolsService: { getRegistry: async () => ({}) } as never,
        });
        return {
          create: (key: string, description: string) =>
            agent.create({ id: key, name: key, description, configuration: { tools: [] } }),
          get: agent.get.bind(agent),
          update: (id: string) => agent.update(id, { description: 'updated' }),
          delete: (id: string) => agent.delete({ id }),
          agent,
        };
      }
      case 'tool': {
        const tool = createToolClient(deps);
        return {
          create: (key: string, description: string) =>
            tool.create({
              id: key,
              type: ToolType.index_search,
              description,
              configuration: { pattern: 'test-*' },
            }),
          get: tool.get.bind(tool),
          update: (id: string) => tool.update(id, { description: 'updated' }),
          delete: tool.delete.bind(tool),
        };
      }
      case 'skill': {
        const skill = createSkillClient(deps);
        return {
          create: (key: string, description: string) =>
            skill.create({
              id: key,
              name: key,
              description,
              content: 'Instructions',
              tool_ids: [],
            }),
          get: skill.get.bind(skill),
          update: (id: string) => skill.update(id, { description: 'updated' }),
          delete: skill.delete.bind(skill),
        };
      }
      case 'plugin': {
        const plugin = createPluginClient(deps);
        return {
          create: (key: string, description: string) =>
            plugin.create({
              id: `uuid-${description}`,
              name: key,
              description,
              version: '1.0.0',
              manifest: {},
              unmanaged_assets: {
                agents: [],
                hooks: [],
                mcp_servers: [],
                output_styles: [],
                lsp_servers: [],
              },
            }),
          get: plugin.get.bind(plugin),
          update: (id: string) => plugin.update(id, { description: 'updated' }),
          delete: plugin.delete.bind(plugin),
          find: plugin.findByName.bind(plugin),
        };
      }
    }
  };
  return { client, logger, storage, serviceAccounts };
};

const key = 'example';
const documentId = 'default_example';

describe.each(['agent', 'tool', 'skill', 'plugin'] as const)('%s persistence', (kind) => {
  it('creates atomically and reads the unique key before refresh', async () => {
    const { client, storage } = setup(kind);
    const first = await client();
    const second = await client();

    const results = await Promise.allSettled([
      first.create(key, 'first'),
      second.create(key, 'second'),
    ]);
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected?.reason.message).toContain('already exists');
    expect(isBadRequestError(rejected?.reason)).toBe(true);
    expect(storage.index).toHaveBeenCalledTimes(2);
    expect(storage.index).toHaveBeenCalledWith(
      expect.objectContaining({ op_type: 'create', id: documentId })
    );
    expect([...storage.documents.keys()]).toEqual([documentId]);
    expect((await storage.search({ size: 10, track_total_hits: false })).hits.hits).toEqual([]);
    expect(await (first.find ? first.find(key) : first.get(key))).toMatchObject({
      description: storage.documents.get(documentId)?._source.description,
    });
  });

  it('reads, rejects duplicate create, updates and deletes a legacy document', async () => {
    const { client, storage } = setup(kind);
    const entity = await client();
    const { id } = await entity.create(key, 'legacy');
    const source = (await storage.get({ id: documentId }))._source;
    storage.documents.delete(documentId);
    storage.put('legacy-es-id', source);
    storage.refresh();

    await expect(entity.get(id)).resolves.toMatchObject({ id, description: 'legacy' });
    await expect(entity.create(key, 'another')).rejects.toThrow('already exists');
    await expect(entity.update(id)).resolves.toMatchObject({ id, description: 'updated' });
    expect([...storage.documents.keys()]).toEqual(['legacy-es-id']);
    await expect(entity.get(id)).resolves.toMatchObject({ description: 'updated' });
    await entity.delete(id);
    expect(storage.documents.size).toBe(0);
    await expect(entity.get(id)).rejects.toThrow();
  });

  it('retries a stale update from the current document and stops after three attempts', async () => {
    const { client, storage } = setup(kind);
    const entity = await client();
    const { id } = await entity.create(key, 'initial');
    storage.refresh();

    const modifyDocument = () => {
      const current = storage.documents.get(documentId);
      if (current) {
        storage.put(documentId, { ...current._source, created_at: '2025-02-03T00:00:00.000Z' });
      }
    };
    storage.beforeIndex.mockImplementationOnce(modifyDocument);
    await expect(entity.update(id)).resolves.toMatchObject({
      description: 'updated',
      created_at: '2025-02-03T00:00:00.000Z',
    });
    expect(storage.index).toHaveBeenCalledTimes(3);

    storage.index.mockClear();
    storage.beforeIndex.mockImplementation(modifyDocument);
    await expect(entity.update(id)).rejects.toThrow(/after 3 attempts.*kept changing/);
    expect(storage.index).toHaveBeenCalledTimes(3);
  });

  it('retries a stale delete with the latest document version', async () => {
    const { client, storage } = setup(kind);
    const entity = await client();
    const { id } = await entity.create(key, 'initial');
    storage.refresh();
    const { _source } = await storage.get({ id: documentId });
    storage.beforeDelete.mockImplementationOnce(() => {
      storage.put(documentId, { ..._source, description: 'concurrent update' });
    });

    await entity.delete(id);

    expect(storage.delete).toHaveBeenCalledTimes(2);
    expect(storage.documents.size).toBe(0);
  });

  it('warns about duplicates, preserves them, and prefers the predictable document', async () => {
    const { client, logger, storage } = setup(kind);
    const entity = await client();
    const { id } = await entity.create(key, 'preferred');
    const source = (await storage.get({ id: documentId }))._source;
    storage.documents.delete(documentId);
    storage.put('legacy-first', { ...source, description: 'legacy first' });
    storage.put('legacy-second', { ...source, description: 'legacy second' });
    storage.refresh();
    const read = () => (entity.find ? entity.find(key) : entity.get(id));

    await expect(read()).resolves.toMatchObject({ description: 'legacy first' });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(/example.*default.*legacy-first.*legacy-second/)
    );

    storage.put(documentId, source);
    await expect(read()).resolves.toMatchObject({ description: 'preferred' });
    await expect(entity.get(id)).resolves.toMatchObject({ description: 'preferred' });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(/example.*default.*default_example.*legacy-first.*legacy-second/)
    );
    expect(storage.documents.size).toBe(3);
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('allows the same unique key in different spaces', async () => {
    const { client, storage } = setup(kind);
    const first = await client('first');
    const second = await client('second');
    await Promise.all([first.create(key, 'one'), second.create(key, 'two')]);
    expect([...storage.documents.keys()].sort()).toEqual(['first_example', 'second_example']);
  });

  it('distinguishes underscore-containing IDs from underscore-containing spaces', async () => {
    const { client, storage } = setup(kind);
    const first = await client('foo');
    const second = await client('foo_bar');

    await Promise.all([first.create('bar_baz', 'one'), second.create('baz', 'two')]);

    expect(storage.documents.size).toBe(2);
  });
});

describe('legacy agent lookup', () => {
  it('matches the Elasticsearch ID even when the stored agent ID differs', async () => {
    const { client, storage } = setup('agent');
    const agent = await client();
    await agent.create(key, 'legacy');
    const { _source } = await storage.get({ id: documentId });
    storage.documents.delete(documentId);
    storage.put('legacy-agent-id', _source);
    storage.refresh();

    await expect(agent.get('legacy-agent-id')).resolves.toMatchObject({ id: key });
    await expect(agent.create('legacy-agent-id', 'duplicate')).rejects.toThrow('already exists');
    expect([...storage.documents.keys()]).toEqual(['legacy-agent-id']);
  });

  it('preserves the old system agent document ID in an underscore-containing space', async () => {
    const storage = createStorageFake();
    const space = 'test_space';
    const client = createSystemClient({
      space,
      logger: loggerMock.create(),
      elasticsearch: { client: { asInternalUser: storage } } as never,
    });
    const profile = { id: key, name: key, description: 'system', configuration: { tools: [] } };
    await client.ensureAgent(profile);
    const escapedId = `:${space}:${key}`;
    const legacyId = `${space}_${key}`;
    const { _source } = await storage.get({ id: escapedId });
    storage.documents.delete(escapedId);
    storage.put(legacyId, _source);
    storage.refresh();
    storage.index.mockClear();

    await client.ensureAgent(profile);

    expect(storage.get).toHaveBeenCalledWith({ id: legacyId });
    expect(storage.index).not.toHaveBeenCalled();
    expect([...storage.documents.keys()]).toEqual([legacyId]);
  });
});

describe('agent access checks on concurrent writes', () => {
  it.each(['update', 'access control', 'service account'] as const)(
    'checks access again before retrying an %s write',
    async (action) => {
      const { client, storage, serviceAccounts } = setup('agent');
      const { agent } = await client();
      if (!agent) {
        throw new Error('Expected an agent client');
      }
      await agent.create({
        id: key,
        name: key,
        description: 'initial',
        configuration: { tools: [] },
      });
      const { _source } = await storage.get({ id: documentId });
      storage.beforeIndex.mockImplementationOnce(() => {
        const changedOwner = {
          ..._source,
          created_by_id: 'another-owner',
          created_by_name: 'another-owner',
          access_control: { access_mode: AgentAccessControlMode.Private, entries: [] },
        };
        storage.put(documentId, changedOwner);
      });

      const write = () => {
        switch (action) {
          case 'update':
            return agent.update(key, { description: 'updated' });
          case 'access control':
            return agent.updateAccessControl(key, { entries: [] });
          case 'service account':
            return agent.setServiceAccount(key, 'test-account');
        }
      };
      await expect(write()).rejects.toThrow();
      expect(storage.index).toHaveBeenCalledTimes(2);
      expect(storage.documents.get(documentId)?._source.description).toBe('initial');
      expect(serviceAccounts.bindWorkload).toHaveBeenCalledTimes(
        action === 'service account' ? 1 : 0
      );
    }
  );
});
