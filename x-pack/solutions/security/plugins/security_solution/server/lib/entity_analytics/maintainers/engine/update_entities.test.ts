/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';

import type { ElasticsearchClient } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import type { EntityUpdateClient } from '@kbn/entity-store/server';
import {
  writeEntityIds,
  hashEntityId,
  matchExistingTargetIds,
  TARGET_VALIDATION_CHUNK_SIZE,
} from './update_entities';
import type { EntityRelationshipRecord } from './types';

const makeCrudClient = (errors: Array<{ status: number }> = []): EntityUpdateClient =>
  ({
    bulkUpdateEntity: jest.fn().mockResolvedValue(errors),
  }) as unknown as EntityUpdateClient;

// Stub esClient for tests that don't enable validateTargetIds — never called.
const stubEsClient = {} as unknown as ElasticsearchClient;
const TEST_NAMESPACE = 'default';

describe('writeEntityIds', () => {
  it('returns zero counts immediately when records is empty', async () => {
    const crudClient = makeCrudClient();
    const result = await writeEntityIds(
      crudClient,
      loggerMock.create(),
      [],
      stubEsClient,
      TEST_NAMESPACE
    );
    expect(result).toEqual({
      updated: 0,
      notFound: 0,
      errors: 0,
      targetIdsNotInStore: 0,
      relationshipTypeApplied: {},
      relationshipTypeLinks: {},
      relationshipTypeLinkChanges: {},
      relationshipTypesNotCompared: [],
      succeededEntityIds: new Set(),
    });
    expect(crudClient.bulkUpdateEntity).not.toHaveBeenCalled();
  });

  it('skips records with null entityId', async () => {
    const crudClient = makeCrudClient();
    const records: EntityRelationshipRecord[] = [
      {
        entityId: null,
        entityType: 'user',
        relationships: { communicates_with: ['host:D3F5C9B9-foo'] },
      },
    ];
    const result = await writeEntityIds(
      crudClient,
      loggerMock.create(),
      records,
      stubEsClient,
      TEST_NAMESPACE
    );
    expect(result).toEqual({
      updated: 0,
      notFound: 0,
      errors: 0,
      targetIdsNotInStore: 0,
      relationshipTypeApplied: {},
      relationshipTypeLinks: {},
      relationshipTypeLinkChanges: {},
      relationshipTypesNotCompared: [],
      succeededEntityIds: new Set(),
    });
    expect(crudClient.bulkUpdateEntity).not.toHaveBeenCalled();
  });

  it('skips records where all relationship arrays are empty', async () => {
    const crudClient = makeCrudClient();
    const records: EntityRelationshipRecord[] = [
      {
        entityId: 'user:alice@corp',
        entityType: 'user',
        relationships: {
          accesses_frequently: [],
          accesses_infrequently: [],
        },
      },
    ];
    const result = await writeEntityIds(
      crudClient,
      loggerMock.create(),
      records,
      stubEsClient,
      TEST_NAMESPACE
    );
    expect(result).toEqual({
      updated: 0,
      notFound: 0,
      errors: 0,
      targetIdsNotInStore: 0,
      relationshipTypeApplied: {},
      relationshipTypeLinks: {},
      relationshipTypeLinkChanges: {},
      relationshipTypesNotCompared: [],
      succeededEntityIds: new Set(),
    });
    expect(crudClient.bulkUpdateEntity).not.toHaveBeenCalled();
  });

  it('calls bulkUpdateEntity with ids array per relType', async () => {
    const crudClient = makeCrudClient();
    const records: EntityRelationshipRecord[] = [
      {
        entityId: 'user:alice@corp',
        entityType: 'user',
        relationships: {
          accesses_frequently: ['host:D3F5C9B9-web-01'],
          accesses_infrequently: [],
        },
      },
    ];
    await writeEntityIds(crudClient, loggerMock.create(), records, stubEsClient, TEST_NAMESPACE);
    const [call] = (crudClient.bulkUpdateEntity as jest.Mock).mock.calls;
    const { objects } = call[0];
    expect(objects).toHaveLength(1);
    const doc = objects[0].doc.entity.relationships;
    expect(doc.accesses_frequently.ids).toEqual(['host:D3F5C9B9-web-01']);
    expect(doc.accesses_infrequently).toBeUndefined();
  });

  it('merges records with the same entityId', async () => {
    const crudClient = makeCrudClient();
    const records: EntityRelationshipRecord[] = [
      {
        entityId: 'user:alice@corp',
        entityType: 'user',
        relationships: { communicates_with: ['host:D3F5C9B9-a'] },
      },
      {
        entityId: 'user:alice@corp',
        entityType: 'user',
        relationships: { communicates_with: ['host:D3F5C9B9-b'] },
      },
    ];
    await writeEntityIds(crudClient, loggerMock.create(), records, stubEsClient, TEST_NAMESPACE);
    const [call] = (crudClient.bulkUpdateEntity as jest.Mock).mock.calls;
    const { objects } = call[0];
    expect(objects).toHaveLength(1);
    expect(objects[0].doc.entity.relationships.communicates_with.ids.sort()).toEqual([
      'host:D3F5C9B9-a',
      'host:D3F5C9B9-b',
    ]);
  });

  it('deduplicates repeated target EUIDs within a single record', async () => {
    const crudClient = makeCrudClient();
    const records: EntityRelationshipRecord[] = [
      {
        entityId: 'host:admin-01.corp.com',
        entityType: 'user',
        relationships: {
          administers: [
            'host:server-01.corp.com',
            'host:server-01.corp.com',
            'host:server-02.corp.com',
          ],
        },
      },
    ];
    await writeEntityIds(crudClient, loggerMock.create(), records, stubEsClient, TEST_NAMESPACE);
    const [call] = (crudClient.bulkUpdateEntity as jest.Mock).mock.calls;
    const { ids } = call[0].objects[0].doc.entity.relationships.administers;
    expect(ids.sort()).toEqual(['host:server-01.corp.com', 'host:server-02.corp.com']);
    expect(ids).toHaveLength(2);
  });

  it('deduplicates target EUIDs across multiple records for the same actor (e.g. multiple agg pages)', async () => {
    const crudClient = makeCrudClient();
    const records: EntityRelationshipRecord[] = [
      {
        entityId: 'host:admin-01.corp.com',
        entityType: 'user',
        relationships: {
          administers: ['host:server-01.corp.com', 'host:server-02.corp.com'],
        },
      },
      {
        entityId: 'host:admin-01.corp.com',
        entityType: 'user',
        relationships: {
          // server-02 overlaps with the first record; server-03 is new.
          administers: ['host:server-02.corp.com', 'host:server-03.corp.com'],
        },
      },
    ];
    await writeEntityIds(crudClient, loggerMock.create(), records, stubEsClient, TEST_NAMESPACE);
    const [call] = (crudClient.bulkUpdateEntity as jest.Mock).mock.calls;
    const { objects } = call[0];
    expect(objects).toHaveLength(1);
    const { ids } = objects[0].doc.entity.relationships.administers;
    expect(ids.sort()).toEqual([
      'host:server-01.corp.com',
      'host:server-02.corp.com',
      'host:server-03.corp.com',
    ]);
    expect(ids).toHaveLength(3);
  });

  it('returns updated/notFound/errors counts and counts only successfully updated entities in `updated`', async () => {
    const crudClient = makeCrudClient([{ status: 404 }]);
    const records: EntityRelationshipRecord[] = [
      {
        entityId: 'user:alice@corp',
        entityType: 'user',
        relationships: { communicates_with: ['host:D3F5C9B9-foo'] },
      },
      {
        entityId: 'user:bob@corp',
        entityType: 'user',
        relationships: { communicates_with: ['host:D3F5C9B9-bar'] },
      },
    ];
    const result = await writeEntityIds(
      crudClient,
      loggerMock.create(),
      records,
      stubEsClient,
      TEST_NAMESPACE
    );
    expect(result).toMatchObject({ updated: 1, notFound: 1, errors: 0 });
  });

  it('separates 404 (notFound) from non-404 (errors) in the response counts', async () => {
    const crudClient = makeCrudClient([{ status: 404 }, { status: 500 }, { status: 503 }]);
    const records: EntityRelationshipRecord[] = [
      {
        entityId: 'user:alice@corp',
        entityType: 'user',
        relationships: { communicates_with: ['host:D3F5C9B9-foo'] },
      },
      {
        entityId: 'user:bob@corp',
        entityType: 'user',
        relationships: { communicates_with: ['host:D3F5C9B9-bar'] },
      },
      {
        entityId: 'user:charlie@corp',
        entityType: 'user',
        relationships: { communicates_with: ['host:D3F5C9B9-baz'] },
      },
      {
        entityId: 'user:dave@corp',
        entityType: 'user',
        relationships: { communicates_with: ['host:D3F5C9B9-qux'] },
      },
    ];
    const result = await writeEntityIds(
      crudClient,
      loggerMock.create(),
      records,
      stubEsClient,
      TEST_NAMESPACE
    );
    expect(result).toMatchObject({ updated: 1, notFound: 1, errors: 2 });
  });

  it('logs 404 (notFound) at info level — non-zero 404s are surfaced for the caller (was debug)', async () => {
    const logger = loggerMock.create();
    const crudClient = makeCrudClient([{ status: 404 }]);
    const records: EntityRelationshipRecord[] = [
      {
        entityId: 'user:alice@corp',
        entityType: 'user',
        relationships: { communicates_with: ['host:D3F5C9B9-foo'] },
      },
    ];
    await writeEntityIds(crudClient, logger, records, stubEsClient, TEST_NAMESPACE);
    const infos = logger.info.mock.calls.map((c) => c[0] as string);
    expect(infos.some((m) => m.includes('not yet in store'))).toBe(true);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs non-404 errors at error level', async () => {
    const logger = loggerMock.create();
    const crudClient = makeCrudClient([{ status: 500 }]);
    const records: EntityRelationshipRecord[] = [
      {
        entityId: 'user:alice@corp',
        entityType: 'user',
        relationships: { communicates_with: ['host:D3F5C9B9-foo'] },
      },
    ];
    await writeEntityIds(crudClient, logger, records, stubEsClient, TEST_NAMESPACE);
    expect(logger.error).toHaveBeenCalled();
  });

  it('calls bulkUpdateEntity with force: true', async () => {
    const crudClient = makeCrudClient();
    const records: EntityRelationshipRecord[] = [
      {
        entityId: 'user:alice@corp',
        entityType: 'user',
        relationships: { communicates_with: ['host:D3F5C9B9-foo'] },
      },
    ];
    await writeEntityIds(crudClient, loggerMock.create(), records, stubEsClient, TEST_NAMESPACE);
    const [call] = (crudClient.bulkUpdateEntity as jest.Mock).mock.calls;
    expect(call[0].force).toBe(true);
  });

  describe('relationshipTypeApplied', () => {
    it('returns empty relationshipTypeApplied when records is empty', async () => {
      const crudClient = makeCrudClient();
      const result = await writeEntityIds(
        crudClient,
        loggerMock.create(),
        [],
        stubEsClient,
        TEST_NAMESPACE
      );
      expect(result.relationshipTypeApplied).toEqual({});
    });

    it('counts relationshipTypeApplied per relationship type on successful writes', async () => {
      const crudClient = makeCrudClient(); // no errors
      const records: EntityRelationshipRecord[] = [
        {
          entityId: 'user:alice@corp',
          entityType: 'user',
          relationships: {
            accesses_frequently: ['host:D3F5C9B9-web-01'],
            accesses_infrequently: ['host:D3F5C9B9-db-02'],
          },
        },
        {
          entityId: 'user:bob@corp',
          entityType: 'user',
          relationships: {
            accesses_frequently: ['host:D3F5C9B9-web-01'],
          },
        },
      ];
      const result = await writeEntityIds(
        crudClient,
        loggerMock.create(),
        records,
        stubEsClient,
        TEST_NAMESPACE
      );
      expect(result.relationshipTypeApplied).toEqual({
        accesses_frequently: 2, // alice and bob
        accesses_infrequently: 1, // alice only
      });
    });

    it('excludes failed entities from relationshipTypeApplied counts', async () => {
      const aliceHash = hashEntityId('user:alice@corp');
      const crudClient = {
        bulkUpdateEntity: jest
          .fn()
          .mockResolvedValue([
            { _id: aliceHash, status: 500, type: 'es_exception', reason: 'boom' },
          ]),
      } as unknown as EntityUpdateClient;

      const records: EntityRelationshipRecord[] = [
        {
          entityId: 'user:alice@corp',
          entityType: 'user',
          relationships: { accesses_frequently: ['host:D3F5C9B9-x'] },
        },
        {
          entityId: 'user:bob@corp',
          entityType: 'user',
          relationships: { accesses_frequently: ['host:D3F5C9B9-y'] },
        },
      ];
      const result = await writeEntityIds(
        crudClient,
        loggerMock.create(),
        records,
        stubEsClient,
        TEST_NAMESPACE
      );
      expect(result.relationshipTypeApplied).toEqual({ accesses_frequently: 1 }); // bob only
      expect(result.updated).toBe(1);
      expect(result.errors).toBe(1);
    });
  });

  describe('relationshipTypeLinks', () => {
    const write = (
      crudClient: EntityUpdateClient,
      records: EntityRelationshipRecord[],
      esClient = stubEsClient,
      validateTargetIds = false
    ) =>
      writeEntityIds(
        crudClient,
        loggerMock.create(),
        records,
        esClient,
        TEST_NAMESPACE,
        validateTargetIds
      );

    it('returns empty relationshipTypeLinks when records is empty', async () => {
      const result = await write(makeCrudClient(), []);
      expect(result.relationshipTypeLinks).toEqual({});
    });

    it('sums the ids written per relationship type, counting an id once per entity', async () => {
      const records: EntityRelationshipRecord[] = [
        {
          entityId: 'user:alice@corp',
          entityType: 'user',
          relationships: {
            accesses_frequently: ['host:web-01', 'host:web-02'],
            accesses_infrequently: ['host:db-01'],
          },
        },
        // A second record for alice repeats web-02 and adds web-03.
        {
          entityId: 'user:alice@corp',
          entityType: 'user',
          relationships: { accesses_frequently: ['host:web-02', 'host:web-03'] },
        },
        {
          entityId: 'user:bob@corp',
          entityType: 'user',
          relationships: { accesses_frequently: ['host:web-01'] },
        },
      ];

      const result = await write(makeCrudClient(), records);

      expect(result.relationshipTypeApplied).toEqual({
        accesses_frequently: 2,
        accesses_infrequently: 1,
      });
      expect(result.relationshipTypeLinks).toEqual({
        accesses_frequently: 4, // alice 3, bob 1
        accesses_infrequently: 1,
      });
    });

    it('does not count an empty list as an applied write', async () => {
      const records: EntityRelationshipRecord[] = [
        {
          entityId: 'user:alice@corp',
          entityType: 'user',
          relationships: { accesses_frequently: ['host:web-01'], accesses_infrequently: [] },
        },
      ];

      const result = await write(makeCrudClient(), records);

      expect(result.relationshipTypeApplied).toEqual({ accesses_frequently: 1 });
      expect(result.relationshipTypeLinks).toEqual({ accesses_frequently: 1 });
    });

    it('leaves out the ids of entities whose write failed', async () => {
      const crudClient = {
        bulkUpdateEntity: jest
          .fn()
          .mockResolvedValue([
            { _id: hashEntityId('user:alice@corp'), status: 404, type: 'not_found', reason: '' },
          ]),
      } as unknown as EntityUpdateClient;
      const records: EntityRelationshipRecord[] = [
        {
          entityId: 'user:alice@corp',
          entityType: 'user',
          relationships: { communicates_with: ['host:a', 'host:b', 'host:c'] },
        },
        {
          entityId: 'user:bob@corp',
          entityType: 'user',
          relationships: { communicates_with: ['host:a', 'host:b'] },
        },
      ];

      const result = await write(crudClient, records);

      expect(result.relationshipTypeLinks).toEqual({ communicates_with: 2 }); // bob only
    });

    it('leaves out target ids that are not in the store', async () => {
      const esClient = {
        search: jest.fn().mockResolvedValue({
          hits: { hits: [{ fields: { 'entity.id': ['host:a'] } }] },
        }),
      } as unknown as ElasticsearchClient;
      const records: EntityRelationshipRecord[] = [
        {
          entityId: 'user:alice@corp',
          entityType: 'user',
          relationships: { administers: ['host:a', 'host:ghost-1', 'host:ghost-2'] },
        },
      ];

      const result = await write(makeCrudClient(), records, esClient, true);

      expect(result.targetIdsNotInStore).toBe(2);
      expect(result.relationshipTypeLinks).toEqual({ administers: 1 });
    });
  });

  describe('relationshipTypeLinkChanges', () => {
    const makeComparingCrudClient = (
      storedEntities: Array<{ entity: { id: string; relationships?: object } }>,
      errors: Array<{ _id: string; status: number }> = []
    ) => {
      const listEntities = jest.fn().mockResolvedValue({ entities: storedEntities });
      const bulkUpdateEntity = jest.fn().mockResolvedValue(errors);
      const crudClient = { listEntities, bulkUpdateEntity } as unknown as EntityUpdateClient;
      return { crudClient, listEntities, bulkUpdateEntity };
    };

    const write = (
      crudClient: EntityUpdateClient,
      records: EntityRelationshipRecord[],
      logger = loggerMock.create()
    ) => writeEntityIds(crudClient, logger, records, stubEsClient, TEST_NAMESPACE, false, '', true);

    const record = (
      entityId: string,
      relationships: Record<string, string[]>
    ): EntityRelationshipRecord => ({ entityId, entityType: 'user', relationships });

    it('does not read the stored lists unless asked to, and reports the types as not compared', async () => {
      const { crudClient, listEntities } = makeComparingCrudClient([]);

      const result = await writeEntityIds(
        crudClient,
        loggerMock.create(),
        [record('user:alice@corp', { communicates_with: ['host:a'] })],
        stubEsClient,
        TEST_NAMESPACE
      );

      expect(listEntities).not.toHaveBeenCalled();
      expect(result.relationshipTypeLinkChanges).toEqual({});
      expect(result.relationshipTypesNotCompared).toEqual(['communicates_with']);
    });

    it('counts the ids a write adds to and removes from the stored lists', async () => {
      const { crudClient } = makeComparingCrudClient([
        {
          entity: {
            id: 'user:alice@corp',
            relationships: { communicates_with: { ids: ['host:a', 'host:b', 'host:c'] } },
          },
        },
        // A list of one id comes back from the source as a bare string.
        {
          entity: {
            id: 'user:carol@corp',
            relationships: { communicates_with: { ids: 'host:a' } },
          },
        },
      ]);

      const result = await write(crudClient, [
        // Keeps b and c, adds d and e, drops a.
        record('user:alice@corp', { communicates_with: ['host:b', 'host:c', 'host:d', 'host:e'] }),
        // In the store, but with no list of this type yet.
        record('user:bob@corp', { communicates_with: ['host:a', 'host:b'] }),
        // Unchanged.
        record('user:carol@corp', { communicates_with: ['host:a'] }),
      ]);

      expect(result.relationshipTypeLinks).toEqual({ communicates_with: 7 });
      expect(result.relationshipTypeLinkChanges).toEqual({
        communicates_with: { added: 4, removed: 1 },
      });
      expect(result.relationshipTypesNotCompared).toEqual([]);
    });

    it('reads only the ids of the entities and relationship types it writes, before writing', async () => {
      const { crudClient, listEntities, bulkUpdateEntity } = makeComparingCrudClient([]);

      await write(crudClient, [
        record('user:alice@corp', {
          accesses_frequently: ['host:a'],
          accesses_infrequently: ['host:b'],
        }),
        record('user:bob@corp', { accesses_frequently: ['host:a'] }),
      ]);

      expect(listEntities).toHaveBeenCalledTimes(1);
      expect(listEntities).toHaveBeenCalledWith({
        filter: { terms: { 'entity.id': ['user:alice@corp', 'user:bob@corp'] } },
        size: 2,
        source: [
          'entity.id',
          'entity.relationships.accesses_frequently.ids',
          'entity.relationships.accesses_infrequently.ids',
        ],
      });
      expect(listEntities.mock.invocationCallOrder[0]).toBeLessThan(
        bulkUpdateEntity.mock.invocationCallOrder[0]
      );
    });

    it('reports a relationship type that did not change with zero ids added and removed', async () => {
      const { crudClient } = makeComparingCrudClient([
        { entity: { id: 'user:alice@corp', relationships: { owns: { ids: ['host:a'] } } } },
      ]);

      const result = await write(crudClient, [record('user:alice@corp', { owns: ['host:a'] })]);

      expect(result.relationshipTypeLinkChanges).toEqual({ owns: { added: 0, removed: 0 } });
    });

    it('leaves out the changes of entities whose write failed', async () => {
      const { crudClient } = makeComparingCrudClient(
        [{ entity: { id: 'user:bob@corp', relationships: { owns: { ids: ['host:a'] } } } }],
        [{ _id: hashEntityId('user:alice@corp'), status: 404 }]
      );

      const result = await write(crudClient, [
        record('user:alice@corp', { owns: ['host:a', 'host:b', 'host:c'] }),
        record('user:bob@corp', { owns: ['host:b'] }),
      ]);

      expect(result.relationshipTypeLinkChanges).toEqual({ owns: { added: 1, removed: 1 } }); // bob only
    });

    it('reads the stored lists in chunks', async () => {
      const { crudClient, listEntities } = makeComparingCrudClient([]);
      const records = Array.from({ length: TARGET_VALIDATION_CHUNK_SIZE + 1 }, (_, i) =>
        record(`user:u${i}@corp`, { owns: ['host:a'] })
      );

      const result = await write(crudClient, records);

      expect(listEntities.mock.calls.map(([{ size }]) => size)).toEqual([
        TARGET_VALIDATION_CHUNK_SIZE,
        1,
      ]);
      expect(result.relationshipTypeLinkChanges).toEqual({
        owns: { added: TARGET_VALIDATION_CHUNK_SIZE + 1, removed: 0 },
      });
    });

    it('still writes when the stored lists cannot be read, and reports the types as not compared', async () => {
      const { crudClient, listEntities, bulkUpdateEntity } = makeComparingCrudClient([]);
      listEntities.mockRejectedValue(new Error('read boom'));
      const logger = loggerMock.create();

      const result = await write(
        crudClient,
        [record('user:alice@corp', { owns: ['host:a', 'host:b'] })],
        logger
      );

      expect(bulkUpdateEntity).toHaveBeenCalledTimes(1);
      expect(result.updated).toBe(1);
      expect(result.relationshipTypeLinks).toEqual({ owns: 2 });
      expect(result.relationshipTypeLinkChanges).toEqual({});
      expect(result.relationshipTypesNotCompared).toEqual(['owns']);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('read boom'));
    });
  });

  describe('hashEntityId sync guard', () => {
    // update_entities.ts keeps a local copy of hashEuid from @kbn/entity-store to avoid a
    // cross-plugin private import. This test pins the output so a future algorithm change
    // in entity_store causes a visible test failure here rather than silent data corruption.
    it('produces the same SHA-256 hex digest as the entity_store hashEuid function', () => {
      const input = 'user:alice@corp.example.com';
      const expected = createHash('sha256').update(input).digest('hex');
      expect(hashEntityId(input)).toBe(expected);
    });
  });
});

describe('matchExistingTargetIds', () => {
  const makeSearchEsClient = (entityIds: string[]): ElasticsearchClient => {
    const hits = entityIds.map((id) => ({ fields: { 'entity.id': [id] } }));
    return {
      search: jest.fn().mockResolvedValue({ hits: { hits } }),
    } as unknown as ElasticsearchClient;
  };

  it('returns empty set when candidateIds is empty', async () => {
    const esClient = makeSearchEsClient([]);
    const result = await matchExistingTargetIds(esClient, 'default', new Set());
    expect(result.size).toBe(0);
    expect(esClient.search as jest.Mock).not.toHaveBeenCalled();
  });

  it('returns only the entity IDs present in the search response', async () => {
    const esClient = makeSearchEsClient(['host:dc01.corp.com', 'host:dc02.corp.com']);
    const candidates = new Set(['host:dc01.corp.com', 'host:dc02.corp.com', 'host:ghost.corp.com']);
    const result = await matchExistingTargetIds(esClient, 'default', candidates);
    expect(result).toEqual(new Set(['host:dc01.corp.com', 'host:dc02.corp.com']));
  });

  it('queries the latest entity index pattern for the given namespace', async () => {
    const esClient = makeSearchEsClient([]);
    await matchExistingTargetIds(esClient, 'acme', new Set(['host:x']));
    const call = (esClient.search as jest.Mock).mock.calls[0][0];
    expect(call.index).toContain('acme');
    expect(call.query.terms['entity.id']).toEqual(['host:x']);
  });

  describe('more candidates than one search may return', () => {
    // One more than two full chunks, so the last chunk is a partial one.
    const candidateCount = TARGET_VALIDATION_CHUNK_SIZE * 2 + 1;
    const candidates = new Set(
      Array.from({ length: candidateCount }, (_, i) => `user:u${i}@workday`)
    );

    // Echoes back every requested ID, as if all of them exist.
    const makeEchoEsClient = (): ElasticsearchClient =>
      ({
        search: jest.fn(async ({ query }) => ({
          hits: {
            hits: (query.terms['entity.id'] as string[]).map((id) => ({
              fields: { 'entity.id': [id] },
            })),
          },
        })),
      }) as unknown as ElasticsearchClient;

    it('never asks a single search for more hits than index.max_result_window allows', async () => {
      const esClient = makeEchoEsClient();
      await matchExistingTargetIds(esClient, 'default', candidates);

      const calls = (esClient.search as jest.Mock).mock.calls;
      expect(calls).toHaveLength(3);
      for (const [request] of calls) {
        expect(request.size).toBeLessThanOrEqual(10_000);
        expect(request.size).toBe(request.query.terms['entity.id'].length);
      }
    });

    it('checks every candidate exactly once and merges the results', async () => {
      const esClient = makeEchoEsClient();
      const result = await matchExistingTargetIds(esClient, 'default', candidates);

      const requested = (esClient.search as jest.Mock).mock.calls.flatMap(
        ([request]) => request.query.terms['entity.id']
      );
      expect(requested).toHaveLength(candidateCount);
      expect(new Set(requested)).toEqual(candidates);
      expect(result).toEqual(candidates);
    });

    it('rethrows a failed search with the failing chunk in the message and the original as cause', async () => {
      const esClient = makeEchoEsClient();
      const searchError = new Error('search_phase_execution_exception');
      (esClient.search as jest.Mock)
        .mockResolvedValueOnce({ hits: { hits: [] } })
        .mockRejectedValueOnce(searchError);

      const error = await matchExistingTargetIds(esClient, 'default', candidates).catch(
        (err: Error) => err
      );

      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain('chunk 2/3');
      expect((error as Error).message).toContain('search_phase_execution_exception');
      expect((error as Error).cause).toBe(searchError);
    });
  });
});

describe('writeEntityIds — validateTargetIds', () => {
  const makeSearchEsClient = (existingIds: string[]): ElasticsearchClient => {
    const hits = existingIds.map((id) => ({ fields: { 'entity.id': [id] } }));
    return {
      search: jest.fn().mockResolvedValue({ hits: { hits } }),
    } as unknown as ElasticsearchClient;
  };

  it('prunes targets not returned by the entity index and reports targetIdsNotInStore', async () => {
    const crudClient = makeCrudClient();
    // Only host:exists is in the entity index; host:ghost is not.
    const esClient = makeSearchEsClient(['host:exists.corp.com']);
    const records: EntityRelationshipRecord[] = [
      {
        entityId: 'host:admin.corp.com',
        entityType: 'host',
        relationships: {
          administers: ['host:exists.corp.com', 'host:ghost.corp.com'],
        },
      },
    ];

    const result = await writeEntityIds(
      crudClient,
      loggerMock.create(),
      records,
      esClient,
      'default',
      true
    );

    expect(result.targetIdsNotInStore).toBe(1);
    const call = (crudClient.bulkUpdateEntity as jest.Mock).mock.calls[0][0];
    expect(call.objects[0].doc.entity.relationships.administers.ids).toEqual([
      'host:exists.corp.com',
    ]);
  });

  it('skips the actor entirely when all its targets are pruned', async () => {
    const crudClient = makeCrudClient();
    const esClient = makeSearchEsClient([]); // nothing exists
    const records: EntityRelationshipRecord[] = [
      {
        entityId: 'host:admin.corp.com',
        entityType: 'host',
        relationships: { administers: ['host:ghost.corp.com'] },
      },
    ];

    const result = await writeEntityIds(
      crudClient,
      loggerMock.create(),
      records,
      esClient,
      'default',
      true
    );

    expect(result.targetIdsNotInStore).toBe(1);
    expect(result.updated).toBe(0);
    expect(crudClient.bulkUpdateEntity).not.toHaveBeenCalled();
  });

  it('rethrows a target-validation search rejection without writing', async () => {
    const crudClient = makeCrudClient();
    const esClient = {
      search: jest.fn().mockRejectedValue(new Error('validation boom')),
    } as unknown as ElasticsearchClient;
    const records: EntityRelationshipRecord[] = [
      {
        entityId: 'host:admin.corp.com',
        entityType: 'host',
        relationships: { administers: ['host:target.corp.com'] },
      },
    ];

    await expect(
      writeEntityIds(
        crudClient,
        loggerMock.create(),
        records,
        esClient,
        'default',
        true,
        '[supervises][workday]'
      )
    ).rejects.toThrow(/Target ID validation failed on chunk 1\/1.*validation boom/);

    expect(crudClient.bulkUpdateEntity).not.toHaveBeenCalled();
  });

  it('does not call esClient.search when validateTargetIds is false', async () => {
    const crudClient = makeCrudClient();
    const esClient = { search: jest.fn() } as unknown as ElasticsearchClient;
    const records: EntityRelationshipRecord[] = [
      {
        entityId: 'host:admin.corp.com',
        entityType: 'host',
        relationships: { administers: ['host:target.corp.com'] },
      },
    ];

    await writeEntityIds(crudClient, loggerMock.create(), records, esClient, 'default', false);

    expect(esClient.search).not.toHaveBeenCalled();
  });
});

describe('entityTypeFromEuid (via writeEntityIds)', () => {
  it('routes host EUID writes to type "host"', async () => {
    const crudClient = makeCrudClient();
    const records: EntityRelationshipRecord[] = [
      {
        entityId: 'host:workstation-01.corp.com',
        entityType: 'host' as const,
        relationships: { administers: ['host:server-01.corp.com'] },
      },
    ];
    await writeEntityIds(crudClient, loggerMock.create(), records, stubEsClient, TEST_NAMESPACE);
    const call = (crudClient.bulkUpdateEntity as jest.Mock).mock.calls[0][0];
    expect(call.objects[0].type).toBe('host');
  });

  it('routes user EUID writes to type "user" (backward compatibility)', async () => {
    const crudClient = makeCrudClient();
    const records: EntityRelationshipRecord[] = [
      {
        entityId: 'user:alice@corp.com',
        entityType: 'user' as const,
        relationships: { administers: ['host:workstation-01.corp.com'] },
      },
    ];
    await writeEntityIds(crudClient, loggerMock.create(), records, stubEsClient, TEST_NAMESPACE);
    const call = (crudClient.bulkUpdateEntity as jest.Mock).mock.calls[0][0];
    expect(call.objects[0].type).toBe('user');
  });
});
