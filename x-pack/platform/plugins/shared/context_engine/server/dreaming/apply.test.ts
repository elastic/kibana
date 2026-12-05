/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { KiConflictError } from '../ai_indices/errors';
import { findKiRevision, type KiRevision } from '../ai_indices/ki_revision';
import { findLinkingRelationshipIds } from '../ai_indices/ki_relationships';
import { addReferences, applyOperations, type ApplyContext } from './apply';
import type { DreamedKi } from './dreamed_ki';
import type { DreamingOperation } from './resolve_change_set';

jest.mock('../ai_indices/ki_revision', () => ({
  ...jest.requireActual('../ai_indices/ki_revision'),
  findKiRevision: jest.fn(),
}));
jest.mock('../ai_indices/ki_relationships', () => ({
  findLinkingRelationshipIds: jest.fn(async () => []),
}));

const writer = { uri: 'workflow://dreaming', metadata: { run_id: 'exec-1' } };

let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;

const context = (
  dest: ApplyContext['dest'] = { type: 'index', value: 'ai-index-idx-a' },
  memoryPermissions: ApplyContext['memoryPermissions'] = new Map()
): ApplyContext => ({
  esClient,
  aiIndexId: 'a',
  dest,
  writer,
  spaceId: 'team-a',
  memoryPermissions,
});

const restrictedTo = (...groups: Array<{ space: string; name?: string[] }>) => ({
  kibana: { privileges: groups.map((group) => ({ ...group, count: group.name?.length ?? 0 })) },
});

const revisionOf = (source: DreamedKi): KiRevision => ({
  index: 'ai-index-idx-a',
  documentId: source.id,
  seqNo: 3,
  primaryTerm: 1,
  source,
});

const stored = new Map<string, DreamedKi>();

type BulkOperation = Record<string, Record<string, unknown>>;

/** The [action, document] pairs of each bulk request, in order. */
const bulkRequests = () =>
  esClient.bulk.mock.calls.map(([request]) => {
    const operations = (request as unknown as { operations: unknown[] }).operations;
    const pairs: Array<{ action: BulkOperation; document: DreamedKi }> = [];
    for (let index = 0; index < operations.length; index += 2) {
      pairs.push({
        action: operations[index] as BulkOperation,
        document: operations[index + 1] as DreamedKi,
      });
    }
    return pairs;
  });
const written = () => bulkRequests().flatMap((pairs) => pairs.map(({ document }) => document));
const actions = () => bulkRequests().flatMap((pairs) => pairs.map(({ action }) => action));
const bulkResult = (...statuses: number[]) => ({
  errors: statuses.some((status) => status >= 300),
  items: statuses.map((status) => ({
    index: {
      status,
      ...(status >= 300 && { error: { type: 'boom', reason: 'it broke' } }),
    },
  })),
});

describe('applyOperations', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    stored.clear();
    jest.mocked(findKiRevision).mockImplementation(async ({ kiId }) => {
      const source = stored.get(kiId);
      return source ? revisionOf(source) : undefined;
    });
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.bulk.mockImplementation((async ({ operations }: { operations: unknown[] }) => {
      const statuses: number[] = [];
      for (let index = 0; index < operations.length; index += 2) {
        const [{ _id: id }] = Object.values(operations[index] as BulkOperation);
        const document = operations[index + 1] as DreamedKi;
        stored.set((id as string | undefined) ?? document.id, document);
        statuses.push(200);
      }
      return bulkResult(...statuses);
    }) as never);
    jest.mocked(findLinkingRelationshipIds).mockResolvedValue([]);
  });

  it('cites turns read from session events as session://, keeping the permissions of their space', async () => {
    const roundPermissions = { kibana: { privileges: [{ space: 'team-a' }] } };
    const counts = await applyOperations(
      context(undefined, new Map([['session:s-1/turn-1', roundPermissions]])),
      [
        {
          op: 'upsert_fact',
          id: 'fact-1',
          type: 'preference',
          title: 'Tom Becker eats vegetarian',
          content: 'Tom Becker always wants vegetarian meals.',
          sourceMemoryIds: ['session:s-1/turn-1'],
          lastSeenAt: '2026-11-11T13:12:03.357Z',
        },
      ]
    );

    expect(counts).toEqual(expect.objectContaining({ created: 1, rejected: [] }));
    expect(written()[0]).toEqual(
      expect.objectContaining({
        references: [{ uri: 'session://s-1/turn-1', relation: 'derived_from' }],
        attributes: {
          'memory.number_of_occurrences': 1,
          'memory.last_seen_at': '2026-11-11T13:12:03.357Z',
        },
        permissions: roundPermissions,
      })
    );
  });

  it('creates an entity with its attributes, sighting and the memories it came from', async () => {
    const counts = await applyOperations(context(), [
      {
        op: 'upsert_entity',
        id: 'entity-customer-825464',
        type: 'customer',
        title: 'Customer 825464',
        content: 'Nova member in Montreal.',
        attributes: { tier: 'Nova' },
        sourceMemoryIds: ['m-1', 'm-2'],
        lastSeenAt: '2026-11-02T18:40:12.000Z',
      },
    ]);

    expect(counts).toEqual({ created: 1, updated: 0, deleted: 0, rejected: [] });
    expect(esClient.bulk).toHaveBeenCalledWith(
      expect.objectContaining({ refresh: 'wait_for' }),
      expect.anything()
    );
    expect(actions()).toEqual([
      { create: { _index: 'ai-index-idx-a', _id: 'entity-customer-825464' } },
    ]);
    expect(written()[0]).toEqual(
      expect.objectContaining({
        id: 'entity-customer-825464',
        type: 'entity.customer',
        title: 'Customer 825464',
        content: 'Nova member in Montreal.',
        attributes: {
          tier: 'Nova',
          'memory.number_of_occurrences': 2,
          'memory.last_seen_at': '2026-11-02T18:40:12.000Z',
        },
        references: [
          { uri: 'ki://m-1', relation: 'derived_from' },
          { uri: 'ki://m-2', relation: 'derived_from' },
        ],
        governance: {
          provenance: { created_by: writer, updated_by: writer },
          lifecycle: { status: 'active' },
        },
      })
    );
  });

  it('labels the memories an item cites, keeping a stored label when a memory has none', async () => {
    stored.set('fact-1', {
      id: 'fact-1',
      type: 'fact.preference',
      title: 'Tom eats vegetarian',
      references: [{ uri: 'ki://m-1', relation: 'derived_from', description: 'Lunch order' }],
    });

    await applyOperations(
      {
        ...context(),
        memoryLabels: new Map([
          ['m-2', 'Dinner order'],
          ['session:s-1/turn-1', '2026-11-11T13:12:03.357Z'],
        ]),
      },
      [
        {
          op: 'upsert_fact',
          id: 'fact-1',
          type: 'preference',
          title: 'Tom eats vegetarian',
          content: 'Tom always wants vegetarian meals.',
          sourceMemoryIds: ['m-1', 'm-2', 'session:s-1/turn-1'],
        },
      ]
    );

    expect(written()[0].references).toEqual([
      { uri: 'ki://m-1', relation: 'derived_from', description: 'Lunch order' },
      { uri: 'ki://m-2', relation: 'derived_from', description: 'Dinner order' },
      {
        uri: 'session://s-1/turn-1',
        relation: 'derived_from',
        description: '2026-11-11T13:12:03.357Z',
      },
    ]);
  });

  it('counts only memories an item does not cite yet, and keeps the latest sighting', async () => {
    stored.set('entity-person-bob', {
      id: 'entity-person-bob',
      type: 'entity.person',
      title: 'Bob',
      content: 'Bob.',
      attributes: {
        role: 'SRE',
        'memory.number_of_occurrences': 1,
        'memory.last_seen_at': '2026-11-03T00:00:00.000Z',
      },
      references: [{ uri: 'ki://m-1', relation: 'derived_from' }],
      governance: { provenance: { created_by: { uri: 'workflow://first', metadata: {} } } },
    });

    const counts = await applyOperations(context(), [
      {
        op: 'upsert_entity',
        id: 'entity-person-bob',
        type: 'person',
        title: 'Bob',
        attributes: {},
        sourceMemoryIds: ['m-1', 'm-2'],
        lastSeenAt: '2026-11-01T00:00:00.000Z',
      },
    ]);

    expect(counts).toEqual({ created: 0, updated: 1, deleted: 0, rejected: [] });
    const [document] = written();
    expect(document.attributes).toEqual({
      role: 'SRE',
      'memory.number_of_occurrences': 2,
      'memory.last_seen_at': '2026-11-03T00:00:00.000Z',
    });
    expect(document.content).toBe('Bob.');
    expect(document.governance?.provenance?.created_by).toEqual({
      uri: 'workflow://first',
      metadata: {},
    });
    expect(actions()).toEqual([
      {
        index: {
          _index: 'ai-index-idx-a',
          _id: 'entity-person-bob',
          if_seq_no: 3,
          if_primary_term: 1,
        },
      },
    ]);
  });

  it('updates a fact, adding the new memory and rendering its access patterns', async () => {
    stored.set('fact-1', {
      id: 'fact-1',
      type: 'fact.preference',
      title: 'Old',
      content: 'Old.',
      references: [{ uri: 'ki://m-1', relation: 'derived_from' }],
    });
    const pattern = {
      question_type: 'member profile',
      esql_template: 'FROM loyalty | WHERE id == ?customer | LIMIT 1',
      esql_example: 'FROM loyalty | WHERE id == 825464 | LIMIT 1',
      returns: 'The member',
    };

    await applyOperations(context(), [
      {
        op: 'upsert_fact',
        id: 'fact-1',
        type: 'preference',
        title: 'Customer 825464 prefers early departures',
        content: 'Customer 825464 prefers early morning departures.',
        accessPatterns: [pattern],
        sourceMemoryIds: ['m-2'],
      },
    ]);

    const [document] = written();
    expect(document.references).toEqual([
      { uri: 'ki://m-1', relation: 'derived_from' },
      { uri: 'ki://m-2', relation: 'derived_from' },
    ]);
    expect(document.content).toBe(
      [
        'Customer 825464 prefers early morning departures.',
        '',
        '## Access patterns',
        '- [member profile] The member',
        '  Template: `FROM loyalty | WHERE id == ?customer | LIMIT 1`',
        '  Example: `FROM loyalty | WHERE id == 825464 | LIMIT 1`',
      ].join('\n')
    );
    expect(document.attributes).toEqual(
      expect.objectContaining({
        esql: [pattern.esql_example],
        access_patterns: [JSON.stringify(pattern)],
        'memory.number_of_occurrences': 2,
      })
    );
  });

  it('appends a new revision to a data stream instead of overwriting', async () => {
    stored.set('entity-person-bob', {
      id: 'entity-person-bob',
      type: 'entity.person',
      title: 'Bob',
    });

    await applyOperations(context({ type: 'data_stream', value: 'ai-index-ds-a' }), [
      {
        op: 'upsert_entity',
        id: 'entity-person-bob',
        type: 'person',
        title: 'Bob',
        attributes: {},
        sourceMemoryIds: ['m-1'],
      },
    ]);

    expect(actions()).toEqual([{ create: { _index: 'ai-index-ds-a' } }]);
  });

  it('keeps the first @timestamp when it rewrites a KI on an index dest, but not on a data stream', async () => {
    const bob: DreamedKi = {
      id: 'entity-person-bob',
      type: 'entity.person',
      title: 'Bob',
      '@timestamp': '2026-10-01T08:00:00.000Z',
    };
    const upsertBob: DreamingOperation = {
      op: 'upsert_entity',
      id: 'entity-person-bob',
      type: 'person',
      title: 'Bob',
      attributes: {},
      sourceMemoryIds: ['m-1'],
    };
    stored.set(bob.id, bob);

    await applyOperations(context(), [upsertBob]);
    await applyOperations(context({ type: 'data_stream', value: 'ai-index-ds-a' }), [upsertBob]);

    const [onIndex, onDataStream] = written();
    expect(onIndex['@timestamp']).toBe('2026-10-01T08:00:00.000Z');
    expect(onDataStream['@timestamp']).not.toBe('2026-10-01T08:00:00.000Z');
  });

  describe('when a write loses to a concurrent one', () => {
    const upsertOps = (title: string): DreamingOperation[] => [
      {
        op: 'upsert_entity',
        id: 'entity-team-ops',
        type: 'team',
        title,
        attributes: {},
        sourceMemoryIds: ['m-1'],
      },
    ];

    it('reads the KI again, rebuilds it and sends it again', async () => {
      esClient.bulk.mockResolvedValueOnce(bulkResult(409) as never);
      jest.mocked(findKiRevision).mockImplementationOnce(async () => undefined);
      stored.set('entity-team-ops', {
        id: 'entity-team-ops',
        type: 'entity.team',
        title: 'Theirs',
        attributes: { 'memory.number_of_occurrences': 1 },
        references: [{ uri: 'ki://m-9', relation: 'derived_from' }],
      });

      const counts = await applyOperations(context(), upsertOps('Ops'));

      expect(counts).toEqual({ created: 0, updated: 1, deleted: 0, rejected: [] });
      expect(esClient.bulk).toHaveBeenCalledTimes(2);
      expect(findKiRevision).toHaveBeenCalledTimes(2);
      const [first, second] = actions();
      expect(first).toEqual({
        create: { _index: 'ai-index-idx-a', _id: 'entity-team-ops' },
      });
      expect(second).toEqual({
        index: {
          _index: 'ai-index-idx-a',
          _id: 'entity-team-ops',
          if_seq_no: 3,
          if_primary_term: 1,
        },
      });
      expect(written()[1].references).toEqual([
        { uri: 'ki://m-9', relation: 'derived_from' },
        { uri: 'ki://m-1', relation: 'derived_from' },
      ]);
    });

    it('counts a rebuilt KI by its new outcome, and drops it when nothing is left to write', async () => {
      esClient.bulk.mockResolvedValueOnce(bulkResult(409) as never);
      jest.mocked(findKiRevision).mockImplementationOnce(async () => undefined);
      stored.set('entity-team-ops', {
        id: 'entity-team-ops',
        type: 'entity.team',
        title: 'Ops',
        attributes: { 'memory.number_of_occurrences': 1 },
        references: [{ uri: 'ki://m-1', relation: 'derived_from' }],
        permissions: restrictedTo({ space: 'team-a', name: ['ai_index:a/read'] }),
      });

      const counts = await applyOperations(context(), upsertOps('Ops'));

      expect(counts).toEqual({
        created: 0,
        updated: 0,
        deleted: 0,
        rejected: [
          {
            item: 'entity entity-team-ops',
            reason: 'it has different permissions than its memories',
          },
        ],
      });
      expect(esClient.bulk).toHaveBeenCalledTimes(1);
    });

    it('gives up after 3 retries', async () => {
      esClient.bulk.mockResolvedValue(bulkResult(409) as never);

      await expect(applyOperations(context(), upsertOps('Ops'))).rejects.toBeInstanceOf(
        KiConflictError
      );

      expect(esClient.bulk).toHaveBeenCalledTimes(4);
    });

    it('fails the step on any other error, leaving the writes that succeeded', async () => {
      esClient.bulk.mockResolvedValueOnce(bulkResult(200, 500) as never);

      await expect(
        applyOperations(context(), [
          ...upsertOps('Ops'),
          {
            op: 'upsert_fact',
            id: 'fact-2',
            type: 'note',
            title: 'A',
            content: 'A.',
            sourceMemoryIds: ['m-1'],
          },
        ])
      ).rejects.toThrow("Could not write the KI 'fact-2': boom: it broke");

      expect(esClient.bulk).toHaveBeenCalledTimes(1);
    });
  });

  describe('in one bulk request', () => {
    const fact = (id: string): DreamingOperation => ({
      op: 'upsert_fact',
      id,
      type: 'note',
      title: id,
      content: `${id}.`,
      sourceMemoryIds: ['m-1'],
    });

    it('stores every KI of the batch, in the order it first appears, with the mode of the revision it read', async () => {
      stored.set('fact-b', { id: 'fact-b', type: 'fact.note', title: 'Old' });

      await applyOperations(context(), [fact('fact-a'), fact('fact-b'), fact('fact-c')]);

      expect(esClient.bulk).toHaveBeenCalledTimes(1);
      expect(esClient.bulk).toHaveBeenCalledWith(
        expect.objectContaining({ refresh: 'wait_for' }),
        expect.anything()
      );
      expect(actions()).toEqual([
        { create: { _index: 'ai-index-idx-a', _id: 'fact-a' } },
        {
          index: {
            _index: 'ai-index-idx-a',
            _id: 'fact-b',
            if_seq_no: 3,
            if_primary_term: 1,
          },
        },
        { create: { _index: 'ai-index-idx-a', _id: 'fact-c' } },
      ]);
      expect(written().map(({ id }) => id)).toEqual(['fact-a', 'fact-b', 'fact-c']);
      expect(esClient.index).not.toHaveBeenCalled();
      expect(esClient.indices.refresh).not.toHaveBeenCalled();
    });

    it('appends to a data stream', async () => {
      stored.set('fact-b', { id: 'fact-b', type: 'fact.note', title: 'Old' });

      await applyOperations(context({ type: 'data_stream', value: 'ai-index-ds-a' }), [
        fact('fact-a'),
        fact('fact-b'),
      ]);

      expect(actions()).toEqual([
        { create: { _index: 'ai-index-ds-a' } },
        { create: { _index: 'ai-index-ds-a' } },
      ]);
    });

    it('waits for one refresh however many KIs it stores', async () => {
      const operations = Array.from({ length: 60 }, (_, index) => fact(`fact-${index}`));

      const counts = await applyOperations(context(), operations);

      expect(counts.created).toBe(60);
      expect(esClient.bulk).toHaveBeenCalledTimes(1);
      expect(bulkRequests()[0]).toHaveLength(60);
    });

    it('sends nothing when no KI changes', async () => {
      stored.set('fact-1', { id: 'fact-1', type: 'fact.note', title: 'A' });

      await applyOperations(context(), [{ op: 'delete', id: 'fact-missing' }]);

      expect(esClient.bulk).not.toHaveBeenCalled();
    });
  });

  describe('a KI that more than one operation targets', () => {
    const entity = (title: string, sourceMemoryIds: string[]): DreamingOperation => ({
      op: 'upsert_entity',
      id: 'entity-person-bob',
      type: 'person',
      title,
      attributes: {},
      sourceMemoryIds,
    });
    const bob: DreamedKi = {
      id: 'entity-person-bob',
      type: 'entity.person',
      title: 'Bob',
      attributes: { 'memory.number_of_occurrences': 1 },
      references: [{ uri: 'ki://m-0', relation: 'derived_from' }],
    };

    it('is read once and stored once, with both changes', async () => {
      stored.set(bob.id, bob);

      const counts = await applyOperations(context(), [
        entity('Bob 2', ['m-1']),
        entity('Bob 3', ['m-2']),
      ]);

      expect(counts).toEqual({ created: 0, updated: 2, deleted: 0, rejected: [] });
      expect(findKiRevision).toHaveBeenCalledTimes(1);
      expect(written()).toHaveLength(1);
      expect(written()[0]).toMatchObject({
        title: 'Bob 3',
        attributes: { 'memory.number_of_occurrences': 3 },
        references: [
          { uri: 'ki://m-0', relation: 'derived_from' },
          { uri: 'ki://m-1', relation: 'derived_from' },
          { uri: 'ki://m-2', relation: 'derived_from' },
        ],
      });
    });

    it('is overwritten, guarded by its revision, when it is deleted and written again', async () => {
      stored.set(bob.id, bob);

      const counts = await applyOperations(context(), [
        { op: 'delete', id: bob.id },
        entity('Bob 2', ['m-1']),
      ]);

      expect(counts).toEqual({ created: 1, updated: 0, deleted: 1, rejected: [] });
      expect(actions()).toEqual([
        {
          index: {
            _index: 'ai-index-idx-a',
            _id: bob.id,
            if_seq_no: 3,
            if_primary_term: 1,
          },
        },
      ]);
      expect(written()[0]).toMatchObject({
        title: 'Bob 2',
        references: [{ uri: 'ki://m-1', relation: 'derived_from' }],
        governance: { lifecycle: { status: 'active' } },
      });
    });

    it('stores nothing when it is new and deleted in the same batch', async () => {
      const collected = new Map();

      const counts = await applyOperations({ ...context(), written: collected }, [
        entity('Bob', ['m-1']),
        { op: 'delete', id: bob.id },
      ]);

      expect(counts).toEqual({ created: 1, updated: 0, deleted: 1, rejected: [] });
      expect(esClient.bulk).not.toHaveBeenCalled();
      expect(collected.size).toBe(0);
    });

    it('is not deleted when a person edited it, on a dry run or not', async () => {
      stored.set(bob.id, {
        ...bob,
        attributes: {
          'memory.number_of_occurrences': 1,
          'memory.edited_by': 'api://x',
        },
      });

      for (const dryRun of [new Map(), undefined]) {
        const counts = await applyOperations({ ...context(), dryRun }, [
          entity('Bob 2', ['m-1']),
          { op: 'delete', id: bob.id },
        ]);

        expect(counts).toEqual({
          created: 0,
          updated: 1,
          deleted: 0,
          rejected: [{ item: `delete ${bob.id}`, reason: 'a person edited it' }],
        });
      }
      expect(written()).toHaveLength(1);
      expect(written()[0].governance?.lifecycle?.status).toBe('active');
    });

    it("is not deleted when its permissions differ from the batch's memories, on a dry run or not", async () => {
      const restricted = restrictedTo({ space: 'team-a', name: ['ai_index:a/read'] });
      const memoryPermissions = new Map([
        ['m-1', restricted],
        ['m-2', undefined],
      ]);
      const open: DreamingOperation = {
        op: 'upsert_fact',
        id: 'fact-new',
        type: 'note',
        title: 'A',
        content: 'A.',
        sourceMemoryIds: ['m-2'],
      };

      for (const dryRun of [new Map(), undefined]) {
        const counts = await applyOperations({ ...context(undefined, memoryPermissions), dryRun }, [
          open,
          { op: 'delete', id: 'fact-new' },
        ]);

        expect(counts.created).toBe(1);
        expect(counts.deleted).toBe(0);
        expect(counts.rejected).toEqual([
          {
            item: 'delete fact-new',
            reason: "it has different permissions than this batch's memories",
          },
        ]);
      }
    });
  });

  describe('a KI a person edited', () => {
    const person = { uri: 'api://context_engine.ki.update', metadata: { space_id: 'team-a' } };

    beforeEach(() => {
      stored.set('entity-person-bob', {
        id: 'entity-person-bob',
        type: 'entity.person',
        title: 'Robert',
        content: 'Robert, the on-call SRE.',
        attributes: {
          role: 'SRE',
          'memory.number_of_occurrences': 1,
          'memory.edited_by': person.uri,
          'memory.edited_at': '2026-11-01T00:00:00.000Z',
        },
        references: [{ uri: 'ki://m-1', relation: 'derived_from' }],
        governance: { provenance: { updated_by: writer } },
      });
    });

    it('keeps what it says, recording only the sighting and the new memory', async () => {
      const counts = await applyOperations(context(), [
        {
          op: 'upsert_entity',
          id: 'entity-person-bob',
          type: 'contractor',
          title: 'Bob',
          content: 'Bob.',
          attributes: { role: 'DBA', team: 'Data' },
          sourceMemoryIds: ['m-2'],
          lastSeenAt: '2026-11-03T00:00:00.000Z',
        },
      ]);

      expect(counts).toEqual({ created: 0, updated: 1, deleted: 0, rejected: [] });
      expect(written()[0]).toEqual(
        expect.objectContaining({
          type: 'entity.person',
          title: 'Robert',
          content: 'Robert, the on-call SRE.',
          attributes: {
            role: 'SRE',
            'memory.number_of_occurrences': 2,
            'memory.last_seen_at': '2026-11-03T00:00:00.000Z',
            'memory.edited_by': person.uri,
            'memory.edited_at': '2026-11-01T00:00:00.000Z',
          },
          references: [
            { uri: 'ki://m-1', relation: 'derived_from' },
            { uri: 'ki://m-2', relation: 'derived_from' },
          ],
        })
      );
    });

    it('updates a KI the update API wrote without marking it edited, such as a tag change', async () => {
      stored.set('entity-person-bob', {
        id: 'entity-person-bob',
        type: 'entity.person',
        title: 'Robert',
        updated_at: '2026-10-01T00:00:00.000Z',
        attributes: { 'memory.number_of_occurrences': 1 },
        references: [{ uri: 'ki://m-1', relation: 'derived_from' }],
        governance: { provenance: { updated_by: person } },
      });

      await applyOperations(context(), [
        {
          op: 'upsert_entity',
          id: 'entity-person-bob',
          type: 'person',
          title: 'Bob',
          attributes: {},
          sourceMemoryIds: ['m-2'],
        },
      ]);

      expect(written()[0]).toEqual(expect.objectContaining({ title: 'Bob' }));
      expect(written()[0].attributes).not.toHaveProperty('memory.edited_by');
    });

    it('writes nothing when the memory is already cited', async () => {
      const counts = await applyOperations(context(), [
        {
          op: 'upsert_entity',
          id: 'entity-person-bob',
          type: 'person',
          title: 'Bob',
          attributes: {},
          sourceMemoryIds: ['m-1'],
        },
      ]);

      expect(counts).toEqual({ created: 0, updated: 0, deleted: 0, rejected: [] });
      expect(esClient.bulk).not.toHaveBeenCalled();
    });

    it('refuses to delete it', async () => {
      const counts = await applyOperations(context(), [{ op: 'delete', id: 'entity-person-bob' }]);

      expect(counts).toEqual({
        created: 0,
        updated: 0,
        deleted: 0,
        rejected: [{ item: 'delete entity-person-bob', reason: 'a person edited it' }],
      });
      expect(esClient.bulk).not.toHaveBeenCalled();
    });
  });

  it('makes a KI built from restricted memories visible only in this space, to whoever can see them all', async () => {
    const memoryPermissions = new Map([
      ['m-1', restrictedTo({ space: 'team-a', name: ['ai_index:a/read'] }, { space: 'team-b' })],
      ['m-2', restrictedTo({ space: '*', name: ['ai_index:b/read'] })],
      ['m-3', undefined],
    ]);

    await applyOperations(context(undefined, memoryPermissions), [
      {
        op: 'upsert_fact',
        id: 'fact-1',
        type: 'note',
        title: 'A',
        content: 'A.',
        sourceMemoryIds: ['m-1', 'm-2'],
      },
      {
        op: 'upsert_fact',
        id: 'fact-2',
        type: 'note',
        title: 'B',
        content: 'B.',
        sourceMemoryIds: ['m-3'],
      },
    ]);

    const [restricted, open] = written();
    expect(restricted.permissions).toEqual(
      restrictedTo({ space: 'team-a', name: ['ai_index:a/read', 'ai_index:b/read'] })
    );
    expect(open).not.toHaveProperty('permissions');
  });

  it('gives a KI built from memories with the same permissions exactly those permissions', async () => {
    const shared = restrictedTo({ space: '*', name: ['ai_index:a/read'] });
    const memoryPermissions = new Map([
      ['m-1', shared],
      ['m-2', shared],
    ]);

    await applyOperations(context(undefined, memoryPermissions), [
      {
        op: 'upsert_fact',
        id: 'fact-1',
        type: 'note',
        title: 'A',
        content: 'A.',
        sourceMemoryIds: ['m-1', 'm-2'],
      },
    ]);

    expect(written()[0].permissions).toEqual(shared);
  });

  it('updates an existing KI only from memories with the same permissions', async () => {
    const teamA = restrictedTo({ space: 'team-a', name: ['ai_index:a/read'] });
    const teamB = restrictedTo({ space: 'team-a', name: ['ai_index:b/read'] });
    stored.set('fact-1', { id: 'fact-1', type: 'fact.note', title: 'A', permissions: teamA });
    stored.set('entity-person--bob', {
      id: 'entity-person--bob',
      type: 'entity.person',
      title: 'Bob',
    });
    const memoryPermissions = new Map([
      ['m-a', teamA],
      ['m-b', teamB],
    ]);
    const update = (id: string, sourceMemoryIds: string[]) =>
      id.startsWith('fact')
        ? {
            op: 'upsert_fact' as const,
            id,
            type: 'note',
            title: 'A2',
            content: 'A2.',
            sourceMemoryIds,
          }
        : {
            op: 'upsert_entity' as const,
            id,
            type: 'person',
            title: 'Bob',
            attributes: {},
            sourceMemoryIds,
          };

    const reason = 'it has different permissions than its memories';

    for (const dryRun of [undefined, new Map()]) {
      const counts = await applyOperations({ ...context(undefined, memoryPermissions), dryRun }, [
        update('fact-1', ['m-1']),
        update('fact-1', ['m-b']),
        update('entity-person--bob', ['m-a']),
      ]);

      expect(counts).toEqual({
        created: 0,
        updated: 0,
        deleted: 0,
        rejected: [
          { item: 'fact fact-1', reason },
          { item: 'fact fact-1', reason },
          { item: 'entity entity-person--bob', reason },
        ],
      });
      expect(dryRun?.size ?? 0).toBe(0);
    }
    expect(esClient.bulk).not.toHaveBeenCalled();

    await applyOperations(context(undefined, memoryPermissions), [update('fact-1', ['m-a'])]);

    expect(written()[0]).toMatchObject({ title: 'A2', permissions: teamA });
  });

  it('updates a KI that also cites memories from earlier batches, keeping its permissions', async () => {
    const teamA = restrictedTo({ space: '*', name: ['ai_index:a/read'] });
    stored.set('fact-1', {
      id: 'fact-1',
      type: 'fact.note',
      title: 'A',
      references: [{ uri: 'ki://m-old', relation: 'derived_from' }],
      permissions: teamA,
    });
    const fact = (title: string, sourceMemoryIds: string[]) => ({
      op: 'upsert_fact' as const,
      id: 'fact-1',
      type: 'note',
      title,
      content: `${title}.`,
      sourceMemoryIds,
    });

    const counts = await applyOperations(context(undefined, new Map([['m-new', teamA]])), [
      fact('A2', ['m-old']),
      fact('A3', ['m-old', 'm-new']),
    ]);

    expect(counts).toEqual({ created: 0, updated: 2, deleted: 0, rejected: [] });
    expect(written().map(({ title, permissions }) => ({ title, permissions }))).toEqual([
      { title: 'A3', permissions: teamA },
    ]);
  });

  it("changes or deletes only KIs with the permissions of the batch's memories", async () => {
    const teamA = restrictedTo({ space: '*', name: ['ai_index:a/read'] });
    const teamB = restrictedTo({ space: '*', name: ['ai_index:b/read'] });
    stored.set('fact-a', { id: 'fact-a', type: 'fact.note', title: 'A', permissions: teamA });
    stored.set('fact-b', {
      id: 'fact-b',
      type: 'fact.note',
      title: 'B',
      references: [{ uri: 'ki://m-old', relation: 'derived_from' }],
      permissions: teamB,
    });
    const memoryPermissions = new Map([['m-a', teamA]]);
    const operations: DreamingOperation[] = [
      {
        op: 'upsert_fact',
        id: 'fact-b',
        type: 'note',
        title: 'B2',
        content: 'B2.',
        sourceMemoryIds: ['m-old'],
      },
      { op: 'delete', id: 'fact-b' },
      { op: 'delete', id: 'fact-a' },
    ];

    for (const dryRun of [new Map(), undefined]) {
      const counts = await applyOperations(
        { ...context(undefined, memoryPermissions), dryRun },
        operations
      );

      expect(counts).toEqual({
        created: 0,
        updated: 0,
        deleted: 1,
        rejected: [
          { item: 'fact fact-b', reason: 'it has different permissions than its memories' },
          {
            item: 'delete fact-b',
            reason: "it has different permissions than this batch's memories",
          },
        ],
      });
    }
    expect(esClient.bulk).toHaveBeenCalledTimes(1);
    expect(written().map(({ id, governance }) => [id, governance?.lifecycle?.status])).toEqual([
      ['fact-a', 'deleted'],
    ]);
  });

  it('leaves alone a KI this space cannot see', async () => {
    const hidden = restrictedTo({ space: 'team-b' });
    stored.set('entity-team--ops', {
      id: 'entity-team--ops',
      type: 'entity.team',
      title: 'Ops',
      permissions: hidden,
    });
    stored.set('fact-1', { id: 'fact-1', type: 'fact.note', title: 'A', permissions: hidden });

    for (const dryRun of [undefined, new Map()]) {
      const counts = await applyOperations({ ...context(), dryRun }, [
        {
          op: 'upsert_entity',
          id: 'entity-team--ops',
          type: 'team',
          title: 'Ops',
          attributes: {},
          sourceMemoryIds: ['m-1'],
        },
        { op: 'delete', id: 'fact-1' },
      ]);

      expect(counts).toEqual({ created: 0, updated: 0, deleted: 0, rejected: [] });
      expect(dryRun?.size ?? 0).toBe(0);
    }
    expect(esClient.bulk).not.toHaveBeenCalled();
  });

  describe('relationships', () => {
    const relationship = {
      op: 'upsert_relationship' as const,
      id: 'relationship-1',
      key: 'entity-person--bob|member_of|entity-team--ops',
      relation: 'member_of',
      from: { id: 'entity-person--bob', title: 'Bob' },
      to: { id: 'entity-team--ops', title: 'Ops' },
      description: 'Bob joined Ops in March.',
      sourceMemoryIds: ['m-1'],
    };

    it('writes a relationship with its type, key, ends and memories', async () => {
      const counts = await applyOperations(context(), [relationship]);

      expect(counts).toEqual({ created: 1, updated: 0, deleted: 0, rejected: [] });
      expect(written()[0]).toEqual(
        expect.objectContaining({
          id: 'relationship-1',
          type: 'memory.relationship',
          title: 'Bob member of Ops',
          description: 'Bob joined Ops in March.',
          content: 'Bob member of Ops.\nBob joined Ops in March.',
          attributes: {
            'relationship.relation': 'member_of',
            'memory.key': 'entity-person--bob|member_of|entity-team--ops',
          },
          references: [
            { uri: 'ki://entity-person--bob', relation: 'relates_to', description: 'Bob' },
            { uri: 'ki://entity-team--ops', relation: 'relates_to', description: 'Ops' },
            { uri: 'ki://m-1', relation: 'derived_from' },
          ],
        })
      );
    });

    it('labels the memories a relationship cites', async () => {
      await applyOperations({ ...context(), memoryLabels: new Map([['m-1', 'Bob moved teams']]) }, [
        relationship,
      ]);

      expect(written()[0].references).toContainEqual({
        uri: 'ki://m-1',
        relation: 'derived_from',
        description: 'Bob moved teams',
      });
    });

    it('relabels the ends of a stored relationship, dropping their old labels', async () => {
      stored.set('relationship-1', {
        id: 'relationship-1',
        type: 'memory.relationship',
        title: 'Bob member of Ops',
        description: 'Bob joined Ops in March.',
        references: [
          { uri: 'ki://entity-person--bob', relation: 'relates_to', description: 'from' },
          { uri: 'ki://entity-team--ops', relation: 'relates_to', description: 'to' },
          { uri: 'ki://m-1', relation: 'derived_from' },
        ],
      });

      const counts = await applyOperations(context(), [relationship]);

      expect(counts).toEqual({ created: 0, updated: 1, deleted: 0, rejected: [] });
      expect(written()[0].references).toEqual([
        { uri: 'ki://entity-person--bob', relation: 'relates_to', description: 'Bob' },
        { uri: 'ki://entity-team--ops', relation: 'relates_to', description: 'Ops' },
        { uri: 'ki://m-1', relation: 'derived_from' },
      ]);
    });

    it('caps a long end title, and does not rewrite the relationship for it again', async () => {
      const longTitle = `${'a'.repeat(130)}\nsecond line`;
      const longRelationship = {
        ...relationship,
        from: { id: 'entity-person--bob', title: longTitle },
      };

      await applyOperations(context(), [longRelationship]);
      const [first] = written();
      stored.set('relationship-1', first);
      esClient.bulk.mockClear();
      const counts = await applyOperations(context(), [longRelationship]);

      expect(first.references?.[0]).toEqual({
        uri: 'ki://entity-person--bob',
        relation: 'relates_to',
        description: `${'a'.repeat(120)} […]`,
      });
      expect(counts).toEqual({ created: 0, updated: 0, deleted: 0, rejected: [] });
      expect(esClient.bulk).not.toHaveBeenCalled();
    });

    it('leaves a relationship alone when nothing about it changed, and updates it otherwise', async () => {
      await applyOperations(context(), [relationship]);
      stored.set('relationship-1', written()[0]);
      esClient.bulk.mockClear();

      const unchanged = await applyOperations(context(), [relationship]);
      const updated = await applyOperations(context(), [
        { ...relationship, description: 'Bob leads Ops.', sourceMemoryIds: ['m-2'] },
      ]);

      expect(unchanged).toEqual({ created: 0, updated: 0, deleted: 0, rejected: [] });
      expect(updated).toEqual({ created: 0, updated: 1, deleted: 0, rejected: [] });
      expect(written()).toHaveLength(1);
      expect(written()[0]).toMatchObject({
        description: 'Bob leads Ops.',
        content: 'Bob member of Ops.\nBob leads Ops.',
      });
      expect(written()[0].references).toContainEqual({ uri: 'ki://m-1', relation: 'derived_from' });
      expect(written()[0].references).toContainEqual({ uri: 'ki://m-2', relation: 'derived_from' });
    });

    it('rejects an update to a relationship with different permissions than its memories', async () => {
      stored.set('relationship-1', {
        id: 'relationship-1',
        type: 'memory.relationship',
        title: 'Bob member of Ops',
        permissions: restrictedTo({ space: 'team-a', name: ['ai_index:a/read'] }),
      });

      const counts = await applyOperations(context(), [relationship]);

      expect(counts.rejected).toEqual([
        {
          item: 'relationship entity-person--bob member_of entity-team--ops',
          reason: 'it has different permissions than its memories',
        },
      ]);
      expect(esClient.bulk).not.toHaveBeenCalled();
    });

    it("rejects a delete of a relationship with different permissions than the batch's memories", async () => {
      stored.set('relationship-1', {
        id: 'relationship-1',
        type: 'memory.relationship',
        title: 'Bob member of Ops',
        permissions: restrictedTo({ space: 'team-a', name: ['ai_index:a/read'] }),
      });

      const counts = await applyOperations(context(), [{ op: 'delete', id: 'relationship-1' }]);

      expect(counts).toEqual({
        created: 0,
        updated: 0,
        deleted: 0,
        rejected: [
          {
            item: 'delete relationship-1',
            reason: "it has different permissions than this batch's memories",
          },
        ],
      });
      expect(esClient.bulk).not.toHaveBeenCalled();
    });

    it('does not look for linked relationships when it deletes a relationship', async () => {
      stored.set('relationship-1', {
        id: 'relationship-1',
        type: 'memory.relationship',
        title: 'Bob member of Ops',
      });

      const counts = await applyOperations(context(), [{ op: 'delete', id: 'relationship-1' }]);

      expect(counts).toEqual({ created: 0, updated: 0, deleted: 1, rejected: [] });
      expect(findLinkingRelationshipIds).not.toHaveBeenCalled();
    });

    it('plans the deletes of linked relationships on a dry run', async () => {
      stored.set('fact-1', { id: 'fact-1', type: 'fact.note', title: 'A' });
      jest.mocked(findLinkingRelationshipIds).mockResolvedValueOnce(['relationship-1']);
      const applyContext = context();
      const dryRun = new Map();

      await applyOperations({ ...applyContext, dryRun }, [{ op: 'delete', id: 'fact-1' }]);

      expect(esClient.bulk).not.toHaveBeenCalled();
      expect(findLinkingRelationshipIds).toHaveBeenCalledWith(
        expect.objectContaining({ dest: applyContext.dest, kiId: 'fact-1' })
      );
      expect([...dryRun]).toEqual([
        ['fact-1', { change: 'deleted' }],
        ['relationship-1', { change: 'deleted' }],
      ]);
    });

    describe('when it deletes a KI that relationships link', () => {
      const bob: DreamedKi = {
        id: 'entity-person--bob',
        type: 'entity.person',
        title: 'Bob',
        attributes: { 'memory.number_of_occurrences': 1 },
        references: [],
      };
      const linking = (id: string): DreamedKi => ({
        id,
        type: 'memory.relationship',
        title: `Bob member of ${id}`,
        references: [
          {
            uri: 'ki://entity-person--bob',
            relation: 'relates_to',
            description: 'from',
          },
        ],
      });

      beforeEach(() => {
        stored.set(bob.id, bob);
        stored.set('relationship-1', linking('relationship-1'));
        jest.mocked(findLinkingRelationshipIds).mockResolvedValue(['relationship-1']);
      });

      it('tombstones them in a second request, after the KI and with its own refresh wait', async () => {
        const counts = await applyOperations(context(), [{ op: 'delete', id: bob.id }]);

        expect(counts).toEqual({ created: 0, updated: 0, deleted: 1, rejected: [] });
        expect(esClient.bulk).toHaveBeenCalledTimes(2);
        for (const [request] of esClient.bulk.mock.calls) {
          expect(request).toEqual(expect.objectContaining({ refresh: 'wait_for' }));
        }
        const [owner, relationships] = bulkRequests();
        expect(
          owner.map(({ document }) => [document.id, document.governance?.lifecycle?.status])
        ).toEqual([[bob.id, 'deleted']]);
        expect(relationships).toHaveLength(1);
        expect(relationships[0].action).toEqual({
          index: {
            _index: 'ai-index-idx-a',
            _id: 'relationship-1',
            if_seq_no: 3,
            if_primary_term: 1,
          },
        });
        expect(relationships[0].document).toMatchObject({
          title: 'Bob member of relationship-1',
          governance: {
            provenance: { updated_by: writer },
            lifecycle: { status: 'deleted' },
          },
        });
      });

      it('tombstones a relationship the batch wrote, as it was written', async () => {
        stored.delete('relationship-1');

        await applyOperations(context(), [
          {
            op: 'upsert_relationship',
            id: 'relationship-1',
            key: 'k',
            relation: 'member_of',
            from: { id: bob.id, title: 'Bob' },
            to: { id: 'entity-team--ops', title: 'Ops' },
            sourceMemoryIds: ['m-1'],
          },
          { op: 'delete', id: bob.id },
        ]);

        const [, relationships] = bulkRequests();
        expect(relationships[0].document).toMatchObject({
          title: 'Bob member of Ops',
          governance: { lifecycle: { status: 'deleted' } },
        });
        expect(relationships[0].action.index).toEqual(
          expect.objectContaining({ if_seq_no: 3, if_primary_term: 1 })
        );
      });

      it('tombstones them even when the KI is already deleted, without writing the KI', async () => {
        stored.set(bob.id, {
          ...bob,
          governance: { lifecycle: { status: 'deleted' } },
        });

        const counts = await applyOperations(context(), [{ op: 'delete', id: bob.id }]);

        expect(counts.deleted).toBe(1);
        expect(esClient.bulk).toHaveBeenCalledTimes(1);
        expect(written().map(({ id }) => id)).toEqual(['relationship-1']);
      });

      it('tombstones them when the KI is deleted and then written again', async () => {
        const counts = await applyOperations(context(), [
          { op: 'delete', id: bob.id },
          {
            op: 'upsert_entity',
            id: bob.id,
            type: 'person',
            title: 'Bob',
            attributes: {},
            sourceMemoryIds: ['m-1'],
          },
        ]);

        expect(counts).toEqual({ created: 1, updated: 0, deleted: 1, rejected: [] });
        const [owner, relationships] = bulkRequests();
        expect(owner.map(({ document }) => document.governance?.lifecycle?.status)).toEqual([
          'active',
        ]);
        expect(relationships.map(({ document }) => document.id)).toEqual(['relationship-1']);
        expect(relationships[0].document.governance?.lifecycle?.status).toBe('deleted');
      });

      it('leaves them alone when a conflict retry finds the KI edited by a person', async () => {
        esClient.bulk.mockResolvedValueOnce(bulkResult(409) as never);
        jest
          .mocked(findKiRevision)
          .mockImplementationOnce(async () => revisionOf(bob))
          .mockImplementationOnce(async () =>
            revisionOf({ ...bob, attributes: { 'memory.edited_by': 'api://x' } })
          );

        const counts = await applyOperations(context(), [{ op: 'delete', id: bob.id }]);

        expect(counts).toEqual({
          created: 0,
          updated: 0,
          deleted: 0,
          rejected: [{ item: `delete ${bob.id}`, reason: 'a person edited it' }],
        });
        expect(esClient.bulk).toHaveBeenCalledTimes(1);
        expect(findLinkingRelationshipIds).not.toHaveBeenCalled();
      });

      it('leaves them alone when the KI is not deleted', async () => {
        stored.set(bob.id, {
          ...bob,
          attributes: { 'memory.edited_by': 'api://x' },
        });

        const counts = await applyOperations(context(), [{ op: 'delete', id: bob.id }]);

        expect(counts.rejected).toHaveLength(1);
        expect(esClient.bulk).not.toHaveBeenCalled();
        expect(findLinkingRelationshipIds).not.toHaveBeenCalled();
      });

      it('sends a tombstone again when it conflicts, and drops it when the relationship changed meanwhile', async () => {
        esClient.bulk.mockResolvedValueOnce(bulkResult(200) as never);
        esClient.bulk.mockResolvedValueOnce(bulkResult(409) as never);
        jest
          .mocked(findKiRevision)
          .mockImplementationOnce(async () => revisionOf(bob))
          .mockImplementationOnce(async () => revisionOf(linking('relationship-1')))
          .mockImplementationOnce(async () => ({
            ...revisionOf(linking('relationship-1')),
            source: {
              ...linking('relationship-1'),
              governance: { lifecycle: { status: 'deleted' } },
            },
          }));

        await applyOperations(context(), [{ op: 'delete', id: bob.id }]);

        expect(esClient.bulk).toHaveBeenCalledTimes(2);
      });

      it('resends a tombstone that conflicts while the relationship is still active', async () => {
        esClient.bulk.mockResolvedValueOnce(bulkResult(200) as never);
        esClient.bulk.mockResolvedValueOnce(bulkResult(409) as never);

        await applyOperations(context(), [{ op: 'delete', id: bob.id }]);

        expect(esClient.bulk).toHaveBeenCalledTimes(3);
      });

      it('still tombstones the relationships of KIs that were deleted when another write in the first request fails', async () => {
        esClient.bulk.mockResolvedValueOnce(bulkResult(200, 500) as never);

        await expect(
          applyOperations(context(), [
            { op: 'delete', id: bob.id },
            {
              op: 'upsert_fact',
              id: 'fact-2',
              type: 'note',
              title: 'A',
              content: 'A.',
              sourceMemoryIds: ['m-1'],
            },
          ])
        ).rejects.toThrow("Could not write the KI 'fact-2'");

        expect(esClient.bulk).toHaveBeenCalledTimes(2);
        expect(bulkRequests()[1].map(({ document }) => document.id)).toEqual(['relationship-1']);
      });

      it('keeps both errors when the cleanup fails too', async () => {
        esClient.bulk.mockResolvedValueOnce(bulkResult(200, 500) as never);
        esClient.bulk.mockResolvedValueOnce(bulkResult(500) as never);

        await expect(
          applyOperations(context(), [
            { op: 'delete', id: bob.id },
            {
              op: 'upsert_fact',
              id: 'fact-2',
              type: 'note',
              title: 'A',
              content: 'A.',
              sourceMemoryIds: ['m-1'],
            },
          ])
        ).rejects.toThrow(/fact-2.*cleanup.*relationship-1/s);
      });

      it('does not tombstone the relationships of a KI whose delete conflicted when another write fails', async () => {
        esClient.bulk.mockResolvedValueOnce(bulkResult(409, 500) as never);

        await expect(
          applyOperations(context(), [
            { op: 'delete', id: bob.id },
            {
              op: 'upsert_fact',
              id: 'fact-2',
              type: 'note',
              title: 'A',
              content: 'A.',
              sourceMemoryIds: ['m-1'],
            },
          ])
        ).rejects.toThrow("Could not write the KI 'fact-2'");

        expect(esClient.bulk).toHaveBeenCalledTimes(1);
        expect(findLinkingRelationshipIds).not.toHaveBeenCalled();
      });

      it('rethrows the original error without cleaning up when the run was aborted', async () => {
        const abortController = new AbortController();
        const aborted = Object.assign(new Error('aborted'), { name: 'AbortError' });
        esClient.bulk.mockImplementationOnce((async () => {
          abortController.abort();
          throw aborted;
        }) as never);

        await expect(
          applyOperations({ ...context(), abortSignal: abortController.signal }, [
            { op: 'delete', id: bob.id },
          ])
        ).rejects.toBe(aborted);

        expect(findLinkingRelationshipIds).not.toHaveBeenCalled();
      });

      it('does not tombstone a relationship that no longer links a deleted KI when it is read', async () => {
        jest
          .mocked(findKiRevision)
          .mockImplementationOnce(async () => revisionOf(bob))
          .mockImplementationOnce(async () =>
            revisionOf({ ...linking('relationship-1'), references: [] })
          );

        await applyOperations(context(), [{ op: 'delete', id: bob.id }]);

        expect(esClient.bulk).toHaveBeenCalledTimes(1);
      });

      it('does not tombstone the relationships of a KI that only existed in the batch when another write fails', async () => {
        esClient.bulk.mockResolvedValueOnce(bulkResult(500) as never);
        const fact = (id: string): DreamingOperation => ({
          op: 'upsert_fact',
          id,
          type: 'note',
          title: id,
          content: `${id}.`,
          sourceMemoryIds: ['m-1'],
        });

        await expect(
          applyOperations(context(), [
            fact('fact-new'),
            { op: 'delete', id: 'fact-new' },
            fact('fact-2'),
          ])
        ).rejects.toThrow("Could not write the KI 'fact-2'");

        expect(esClient.bulk).toHaveBeenCalledTimes(1);
        expect(findLinkingRelationshipIds).not.toHaveBeenCalled();
      });

      it('does not tombstone the relationships of a KI read as deleted, written and deleted again, when its write conflicts and another fails', async () => {
        stored.set(bob.id, { ...bob, governance: { lifecycle: { status: 'deleted' } } });
        esClient.bulk.mockResolvedValueOnce(bulkResult(409, 500) as never);

        await expect(
          applyOperations(context(), [
            {
              op: 'upsert_entity',
              id: bob.id,
              type: 'person',
              title: 'Bob',
              attributes: {},
              sourceMemoryIds: ['m-1'],
            },
            { op: 'delete', id: bob.id },
            {
              op: 'upsert_fact',
              id: 'fact-2',
              type: 'note',
              title: 'A',
              content: 'A.',
              sourceMemoryIds: ['m-1'],
            },
          ])
        ).rejects.toThrow("Could not write the KI 'fact-2'");

        expect(esClient.bulk).toHaveBeenCalledTimes(1);
        expect(findLinkingRelationshipIds).not.toHaveBeenCalled();
      });

      it('still tombstones the relationships of a KI that was already deleted when another write fails', async () => {
        stored.set(bob.id, { ...bob, governance: { lifecycle: { status: 'deleted' } } });
        esClient.bulk.mockResolvedValueOnce(bulkResult(500) as never);

        await expect(
          applyOperations(context(), [
            { op: 'delete', id: bob.id },
            {
              op: 'upsert_fact',
              id: 'fact-2',
              type: 'note',
              title: 'A',
              content: 'A.',
              sourceMemoryIds: ['m-1'],
            },
          ])
        ).rejects.toThrow("Could not write the KI 'fact-2'");

        expect(esClient.bulk).toHaveBeenCalledTimes(2);
        expect(bulkRequests()[1].map(({ document }) => document.id)).toEqual(['relationship-1']);
      });

      it('does not tombstone the relationships of a KI whose delete did not commit', async () => {
        esClient.bulk.mockResolvedValueOnce(bulkResult(500) as never);

        await expect(applyOperations(context(), [{ op: 'delete', id: bob.id }])).rejects.toThrow(
          `Could not write the KI '${bob.id}'`
        );

        expect(esClient.bulk).toHaveBeenCalledTimes(1);
      });

      it('resends a tombstone when another deleted KI is still linked after the first one was unlinked', async () => {
        const carol: DreamedKi = { ...bob, id: 'entity-person--carol', title: 'Carol' };
        const linksBoth: DreamedKi = {
          ...linking('relationship-1'),
          references: [
            { uri: `ki://${bob.id}`, relation: 'relates_to', description: 'from' },
            { uri: `ki://${carol.id}`, relation: 'relates_to', description: 'to' },
          ],
        };
        const linksCarol: DreamedKi = { ...linksBoth, references: linksBoth.references?.slice(1) };
        esClient.bulk.mockResolvedValueOnce(bulkResult(200, 200) as never);
        esClient.bulk.mockResolvedValueOnce(bulkResult(409) as never);
        jest
          .mocked(findKiRevision)
          .mockImplementationOnce(async () => revisionOf(bob))
          .mockImplementationOnce(async () => revisionOf(carol))
          .mockImplementationOnce(async () => revisionOf(linksBoth))
          .mockImplementationOnce(async () => revisionOf(linksCarol));

        await applyOperations(context(), [
          { op: 'delete', id: bob.id },
          { op: 'delete', id: carol.id },
        ]);

        expect(esClient.bulk).toHaveBeenCalledTimes(3);
        expect(bulkRequests()[2].map(({ document }) => document.id)).toEqual(['relationship-1']);
      });

      it('fails the step when a tombstone fails for another reason', async () => {
        esClient.bulk.mockResolvedValueOnce(bulkResult(200) as never);
        esClient.bulk.mockResolvedValueOnce(bulkResult(500) as never);

        await expect(applyOperations(context(), [{ op: 'delete', id: bob.id }])).rejects.toThrow(
          "Could not write the KI 'relationship-1'"
        );
      });
    });
  });

  it('soft-deletes in the bulk request, and does not count a KI that is gone, but counts one that is already deleted', async () => {
    stored.set('fact-1', {
      id: 'fact-1',
      type: 'fact.note',
      title: 'Old',
      content: 'Old.',
    });
    stored.set('fact-2', {
      id: 'fact-2',
      type: 'fact.note',
      title: 'Older',
      governance: { lifecycle: { status: 'deleted' } },
    });

    const counts = await applyOperations(context(), [
      { op: 'delete', id: 'fact-1' },
      { op: 'delete', id: 'fact-2' },
      { op: 'delete', id: 'fact-3' },
    ]);

    expect(counts).toEqual({ created: 0, updated: 0, deleted: 2, rejected: [] });
    expect(written()).toEqual([
      expect.objectContaining({
        id: 'fact-1',
        title: 'Old',
        content: 'Old.',
        governance: {
          provenance: { updated_by: writer },
          lifecycle: { status: 'deleted' },
        },
      }),
    ]);
  });

  it('collects each KI it stores', async () => {
    const collected = new Map();

    await applyOperations({ ...context(), written: collected }, [
      {
        op: 'upsert_fact',
        id: 'fact-2',
        type: 'note',
        title: 'A',
        content: 'A.',
        sourceMemoryIds: ['m-1'],
      },
    ]);

    expect([...collected.keys()]).toEqual(['fact-2']);
    expect(collected.get('fact-2')).toEqual(written()[0]);
  });

  describe('on a dry run', () => {
    const operations = [
      {
        op: 'upsert_entity' as const,
        id: 'entity-team-ops',
        type: 'team',
        title: 'Ops',
        attributes: {},
        sourceMemoryIds: ['m-2'],
      },
      {
        op: 'upsert_fact' as const,
        id: 'fact-2',
        type: 'note',
        title: 'Ops is on call',
        content: 'Ops is on call this week.',
        sourceMemoryIds: ['m-2'],
      },
      {
        op: 'upsert_entity' as const,
        id: 'entity-person-bob',
        type: 'person',
        title: 'Bob',
        content: 'Bob is on the Ops team.',
        attributes: {},
        sourceMemoryIds: ['m-2'],
      },
      { op: 'delete' as const, id: 'fact-1' },
      { op: 'delete' as const, id: 'fact-missing' },
    ];

    beforeEach(() => {
      stored.set('entity-person-bob', {
        id: 'entity-person-bob',
        type: 'entity.person',
        title: 'Bob',
        references: [{ uri: 'ki://m-1', relation: 'derived_from' }],
      });
      stored.set('fact-1', { id: 'fact-1', type: 'fact.note', title: 'Old' });
    });

    it('writes nothing, and counts what a real run would', async () => {
      const dryRun = new Map();

      const counts = await applyOperations({ ...context(), dryRun }, operations);

      expect(counts).toEqual(await applyOperations(context(), operations));
      expect(counts).toEqual({ created: 2, updated: 1, deleted: 1, rejected: [] });
      expect(esClient.bulk).toHaveBeenCalledTimes(1);
      expect(bulkRequests()[0]).toHaveLength(4);
    });

    it('reports each KI as it would be stored', async () => {
      const dryRun = new Map();

      await applyOperations({ ...context(), dryRun }, operations);

      expect(esClient.bulk).not.toHaveBeenCalled();
      expect([...dryRun.keys()]).toEqual([
        'entity-team-ops',
        'fact-2',
        'entity-person-bob',
        'fact-1',
      ]);
      expect(dryRun.get('entity-team-ops')).toEqual({
        change: 'created',
        ki: expect.objectContaining({
          type: 'entity.team',
          title: 'Ops',
          references: [{ uri: 'ki://m-2', relation: 'derived_from' }],
          governance: {
            provenance: { created_by: writer, updated_by: writer },
            lifecycle: { status: 'active' },
          },
        }),
      });
      expect(dryRun.get('fact-2')).toEqual({
        change: 'created',
        ki: expect.objectContaining({ type: 'fact.note', content: 'Ops is on call this week.' }),
      });
      expect(dryRun.get('entity-person-bob')).toEqual({
        change: 'updated',
        ki: expect.objectContaining({
          content: 'Bob is on the Ops team.',
          attributes: { 'memory.number_of_occurrences': 2 },
        }),
      });
      expect(dryRun.get('fact-1')).toEqual({ change: 'deleted' });
    });

    it('reports a KI deleted and then written again as created, as it counts it', async () => {
      const dryRun = new Map();

      const counts = await applyOperations({ ...context(), dryRun }, [
        { op: 'delete', id: 'entity-person-bob' },
        operations[2],
      ]);

      expect(counts).toEqual({ created: 1, updated: 0, deleted: 1, rejected: [] });
      expect(dryRun.get('entity-person-bob')).toEqual(
        expect.objectContaining({ change: 'created' })
      );
    });
  });
});

describe('addReferences', () => {
  const citations = (count: number, from = 0) =>
    Array.from({ length: count }, (_, index) => ({
      uri: `ki://m-${from + index}`,
      relation: 'derived_from' as const,
    }));
  it('adds each memory citation once', () => {
    expect(addReferences(citations(2), citations(2, 1))).toEqual(citations(3));
  });

  it('drops the oldest memory citations when over the cap', () => {
    const references = addReferences(citations(100), citations(1, 100));

    expect(references).toHaveLength(100);
    expect(references).not.toContainEqual({ uri: 'ki://m-0', relation: 'derived_from' });
    expect(references).toContainEqual({ uri: 'ki://m-100', relation: 'derived_from' });
  });

  it('keeps a reference added again in its place, taking its new label', () => {
    expect(
      addReferences(
        [
          { uri: 'ki://m-0', relation: 'derived_from', description: 'Old label' },
          { uri: 'ki://m-1', relation: 'derived_from' },
        ],
        [{ uri: 'ki://m-0', relation: 'derived_from', description: 'New label' }]
      )
    ).toEqual([
      { uri: 'ki://m-0', relation: 'derived_from', description: 'New label' },
      { uri: 'ki://m-1', relation: 'derived_from' },
    ]);
  });

  it('keeps the stored label of a reference added again without one', () => {
    expect(
      addReferences(
        [{ uri: 'ki://m-0', relation: 'derived_from', description: 'A label' }],
        citations(1)
      )
    ).toEqual([{ uri: 'ki://m-0', relation: 'derived_from', description: 'A label' }]);
  });

  it('does not let an empty label replace a stored one', () => {
    expect(
      addReferences(
        [{ uri: 'ki://m-0', relation: 'derived_from', description: 'A label' }],
        [{ uri: 'ki://m-0', relation: 'derived_from', description: '' }]
      )
    ).toEqual([{ uri: 'ki://m-0', relation: 'derived_from', description: 'A label' }]);
    expect(addReferences([{ uri: 'ki://m-0', description: '' }], [])).toStrictEqual([
      { uri: 'ki://m-0' },
    ]);
  });

  it('keeps one reference per target and relation', () => {
    expect(
      addReferences(
        [{ uri: 'ki://fact-1', relation: 'relates_to', description: 'from' }],
        [
          { uri: 'ki://fact-1', relation: 'relates_to', description: 'Prefers email' },
          { uri: 'ki://fact-1', relation: 'supersedes' },
        ]
      )
    ).toEqual([
      { uri: 'ki://fact-1', relation: 'relates_to', description: 'Prefers email' },
      { uri: 'ki://fact-1', relation: 'supersedes' },
    ]);
  });
});
