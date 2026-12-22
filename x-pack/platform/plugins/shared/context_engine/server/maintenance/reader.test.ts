/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { buildAiIndexSpaceFilter } from '../../common/space_filter';
import { MAINTENANCE_CHANGED_PAGE_SIZE } from '../../common/step_types/gather_maintenance';
import type {
  ReadForgottenSessionMemoriesInput,
  ReadForgottenSessionMemoriesResult,
  ReadLatestSessionMemoriesInput,
  SessionMemoryService,
  StoredMemoryRevision,
  StoredSessionMemory,
  StoredTombstone,
} from '../session_memory/types';
import { createMaintenanceReader } from './reader';

const dest = { type: 'index' as const, value: 'ai-index-idx-a' };

const collapsedHit = (source: Record<string, unknown>) => ({
  _index: dest.value,
  _source: { id: source.id, updated_at: source.updated_at },
  inner_hits: {
    latest: { hits: { total: 1, hits: [{ _index: dest.value, _source: source }] } },
  },
});

const searchResponse = (hits: Array<ReturnType<typeof collapsedHit>>) =>
  ({ hits: { hits } }) as unknown as Awaited<
    ReturnType<ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>['search']>
  >;

describe('createMaintenanceReader', () => {
  const setup = () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const readForgotten = jest.fn<
      Promise<ReadForgottenSessionMemoriesResult>,
      [ReadForgottenSessionMemoriesInput]
    >();
    const readLatest = jest.fn<
      Promise<Map<string, StoredSessionMemory>>,
      [ReadLatestSessionMemoriesInput]
    >();
    const reader = createMaintenanceReader({
      esClient,
      dest,
      spaceId: 'team-a',
      aiIndexId: 'support',
      sessionMemoryService: { readForgotten, readLatest } as unknown as SessionMemoryService,
    });
    return { esClient, reader, readForgotten, readLatest };
  };

  it('reads changes after the cursor in this space, and resumes after a full page', async () => {
    const { esClient, reader } = setup();
    const hits = Array.from({ length: MAINTENANCE_CHANGED_PAGE_SIZE }, (_, index) =>
      collapsedHit({
        id: `fact-${String(index).padStart(3, '0')}`,
        type: 'fact.note',
        title: 'Note',
        updated_at: '2026-11-02T00:00:00.000Z',
      })
    );
    esClient.search.mockResolvedValue(searchResponse(hits));

    const page = await reader.changedSince('2026-11-01T00:00:00.000Z', 'fact-000');

    const [request] = esClient.search.mock.calls[0];
    const filters = (request as { query: { bool: { filter: unknown[] } } }).query.bool.filter;
    expect(filters).toContainEqual(buildAiIndexSpaceFilter('team-a'));
    expect(JSON.stringify(filters)).toContain('"id":{"gt":"fact-000"}');
    expect(page.kis).toHaveLength(MAINTENANCE_CHANGED_PAGE_SIZE);
    expect(page.cursors[1]).toEqual({ from: '2026-11-02T00:00:00.000Z', afterId: 'fact-001' });
    expect(page.resume).toEqual({ from: '2026-11-02T00:00:00.000Z', afterId: 'fact-299' });
  });

  it('does not resume after a partial page', async () => {
    const { esClient, reader } = setup();
    esClient.search.mockResolvedValue(
      searchResponse([collapsedHit({ id: 'fact-1', type: 'fact.note', title: 'Note' })])
    );

    expect((await reader.changedSince('2026-11-01T00:00:00.000Z', undefined)).resume).toBe(
      undefined
    );
  });

  const items = Array.from({ length: 51 }, (_, index) => ({
    id: `fact-${index}`,
    type: 'fact.note',
    title: 'Tom',
    content: 'Tom eats vegetarian.',
  }));
  const hitsFor = (count: number) => ({
    took: 1,
    responses: Array.from({ length: count }, () => ({
      hits: { hits: [collapsedHit({ id: 'fact-near', type: 'fact.note', title: 'Near' })] },
    })),
  });
  const notSemantic = { status: 400, error: { type: 'illegal_argument_exception', reason: 'no' } };
  const setupSimilar = (newest = { id: 'fact-near', type: 'fact.note', title: 'Near' }) => {
    const { esClient, reader } = setup();
    esClient.search.mockResolvedValue(searchResponse([collapsedHit(newest)]));
    return { esClient, reader };
  };

  it('finds similar items by meaning and words together', async () => {
    const { esClient, reader } = setupSimilar();
    esClient.msearch.mockResolvedValueOnce(hitsFor(1) as never);

    const similar = await reader.similar([items[0]], 5);

    const request = JSON.stringify(esClient.msearch.mock.calls[0][0]);
    expect(request).toContain('"semantic":{"field":"content.semantic"');
    expect(request).toContain('"multi_match"');
    expect(request).toContain('"minimum_should_match":1');
    expect(similar.get('fact-0')?.map(({ id }) => id)).toEqual(['fact-near']);
  });

  it('gives the newest revision of each similar item, not the older one that matched', async () => {
    const { esClient, reader } = setupSimilar({
      id: 'fact-near',
      type: 'fact.note',
      title: 'Now about something else',
    });
    esClient.msearch.mockResolvedValueOnce(hitsFor(1) as never);

    const similar = await reader.similar([items[0]], 5);

    expect(JSON.stringify(esClient.search.mock.calls[0][0])).toContain(
      '"terms":{"id":["fact-near"]}'
    );
    expect(similar.get('fact-0')).toEqual([
      expect.objectContaining({ id: 'fact-near', title: 'Now about something else' }),
    ]);
  });

  it('falls back to words alone where the AI index rejects the semantic query, from then on', async () => {
    const { esClient, reader } = setupSimilar();
    esClient.msearch
      .mockResolvedValueOnce({ took: 1, responses: Array(50).fill(notSemantic) } as never)
      .mockResolvedValueOnce(hitsFor(50) as never)
      .mockResolvedValueOnce(hitsFor(1) as never);

    const similar = await reader.similar(items, 5);

    const requests = esClient.msearch.mock.calls.map(([request]) => JSON.stringify(request));
    expect(requests).toHaveLength(3);
    expect(requests[1]).not.toContain('"semantic"');
    expect(requests[2]).not.toContain('"semantic"');
    expect(similar.get('fact-50')?.map(({ id }) => id)).toEqual(['fact-near']);
  });

  it('fails on errors other than a rejected query', async () => {
    const { esClient, reader } = setupSimilar();
    esClient.msearch.mockResolvedValueOnce({
      took: 1,
      responses: [
        { status: 429, error: { type: 'es_rejected_execution_exception', reason: 'busy' } },
      ],
    } as never);

    await expect(reader.similar([items[0]], 5)).rejects.toThrow(
      'Could not look up similar items (429): busy'
    );
  });

  describe('session memories', () => {
    const revision = (
      id: string,
      overrides: Partial<StoredMemoryRevision> = {}
    ): StoredMemoryRevision => ({
      '@timestamp': '2026-11-09T09:00:00.000Z',
      id,
      space: 'team-a',
      session_id: 'session-1',
      user_id: 'jdoe',
      ai_index_id: ['support'],
      content: 'Priya prefers aisle seats.\nShe said so twice.',
      attributes: { source: 'chat' },
      ...overrides,
    });
    const tombstone: StoredTombstone = {
      '@timestamp': '2026-11-09T10:00:00.000Z',
      id: 'sm-forgotten',
      space: 'team-a',
      session_id: 'session-1',
      user_id: 'jdoe',
      ai_index_id: ['support'],
      deleted_at: '2026-11-09T10:00:00.000Z',
    };

    it('reads the memories of the AI index forgotten since a time, as memory ids with a cursor past each', async () => {
      const { reader, readForgotten } = setup();
      readForgotten.mockResolvedValue({
        forgotten: [
          { id: 'sm-1', forgottenAt: '2026-11-01T01:00:00.000Z' },
          { id: 'sm-2', forgottenAt: '2026-11-01T02:00:00.000Z' },
        ],
      });

      await expect(
        reader.forgottenSessionMemories('2026-11-01T00:00:00.000Z', undefined)
      ).resolves.toEqual({
        memoryIds: ['session-memory:sm-1', 'session-memory:sm-2'],
        cursors: [
          { from: '2026-11-01T01:00:00.000Z', afterId: 'sm-1' },
          { from: '2026-11-01T02:00:00.000Z', afterId: 'sm-2' },
        ],
      });
      expect(readForgotten).toHaveBeenCalledWith({
        space: 'team-a',
        aiIndexId: 'support',
        since: '2026-11-01T00:00:00.000Z',
        size: 1000,
      });
    });

    it('continues after the cursor, and resumes after a full page', async () => {
      const { reader, readForgotten } = setup();
      readForgotten.mockResolvedValue({
        forgotten: [{ id: 'sm-2', forgottenAt: '2026-11-02T00:00:00.000Z' }],
        next: { forgottenAt: '2026-11-02T00:00:00.000Z', id: 'sm-2' },
      });

      await expect(
        reader.forgottenSessionMemories('2026-11-01T00:00:00.000Z', 'sm-1')
      ).resolves.toEqual({
        memoryIds: ['session-memory:sm-2'],
        cursors: [{ from: '2026-11-02T00:00:00.000Z', afterId: 'sm-2' }],
        resume: { from: '2026-11-02T00:00:00.000Z', afterId: 'sm-2' },
      });
      expect(readForgotten).toHaveBeenCalledWith(
        expect.objectContaining({ since: '2026-11-01T00:00:00.000Z', after: 'sm-1' })
      );
    });

    it('gives each session memory as dreaming reads it, a forgotten one as deleted, and leaves out the rest', async () => {
      const { reader, readLatest } = setup();
      readLatest.mockResolvedValue(
        new Map<string, StoredSessionMemory>([
          ['sm-live', revision('sm-live')],
          ['sm-forgotten', tombstone],
          ['sm-moved', revision('sm-moved', { ai_index_id: ['other'] })],
          [
            'sm-moved-then-forgotten',
            { ...tombstone, id: 'sm-moved-then-forgotten', ai_index_id: ['other'] },
          ],
        ])
      );

      const memories = await reader.sessionMemories([
        'session-memory:sm-live',
        'session-memory:sm-forgotten',
        'session-memory:sm-moved',
        'session-memory:sm-moved-then-forgotten',
        'session-memory:sm-aged-out',
        'm-1',
      ]);

      expect(readLatest).toHaveBeenCalledWith({
        space: 'team-a',
        ids: ['sm-live', 'sm-forgotten', 'sm-moved', 'sm-moved-then-forgotten', 'sm-aged-out'],
      });
      expect([...memories.keys()]).toEqual([
        'session-memory:sm-live',
        'session-memory:sm-forgotten',
        'session-memory:sm-moved-then-forgotten',
      ]);
      expect(memories.get('session-memory:sm-live')).toEqual({
        id: 'session-memory:sm-live',
        type: 'memory.session',
        title: 'Priya prefers aisle seats.',
        content: 'Priya prefers aisle seats.\nShe said so twice.',
        updated_at: '2026-11-09T09:00:00.000Z',
        attributes: { source: 'chat', 'session.id': 'session-1' },
        permissions: { kibana: { privileges: [{ space: 'team-a' }] } },
      });
      expect(memories.get('session-memory:sm-forgotten')).toEqual({
        id: 'session-memory:sm-forgotten',
        type: 'memory.session',
        title: '',
        updated_at: '2026-11-09T10:00:00.000Z',
        governance: { lifecycle: { status: 'deleted' } },
      });
    });

    it('reads nothing for no session memories', async () => {
      const { reader, readLatest } = setup();

      await expect(reader.sessionMemories(['m-1', 'session:s-1/t-1'])).resolves.toEqual(new Map());
      expect(readLatest).not.toHaveBeenCalled();
    });
  });

  it('reads the relationships that go from or to a KI in this space', async () => {
    const { esClient, reader } = setup();
    const knows = { id: 'rel-1', type: 'memory.relationship', title: 'Bob knows Alex' };
    esClient.search.mockResolvedValue(searchResponse([collapsedHit(knows)]));

    expect(await reader.linking(['entity-bob', 'entity-bob'])).toEqual([knows]);
    expect(esClient.search).toHaveBeenCalledTimes(1);
    expect(esClient.search.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        query: {
          bool: {
            filter: [
              { term: { type: 'memory.relationship' } },
              {
                bool: {
                  should: [
                    { terms: { 'attributes.relationship.from': ['entity-bob'] } },
                    { terms: { 'attributes.relationship.to': ['entity-bob'] } },
                  ],
                  minimum_should_match: 1,
                },
              },
              buildAiIndexSpaceFilter('team-a'),
            ],
          },
        },
      })
    );
  });

  it('counts the live facts and entities in this space', async () => {
    const { esClient, reader } = setup();
    esClient.esql.query.mockResolvedValue({ columns: [], values: [[42]] } as never);

    expect(await reader.countLiveItems()).toBe(42);

    const [request] = esClient.esql.query.mock.calls[0];
    expect(request.query).toContain('STARTS_WITH(type, "fact.")');
    expect(request.query).toContain('STARTS_WITH(type, "entity.")');
    expect(request.query).toContain('STATS items = COUNT(*)');
    expect(request.filter).toEqual(buildAiIndexSpaceFilter('team-a'));
  });
});
