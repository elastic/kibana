/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { gunzipSync } from 'zlib';
import type { ElasticsearchClient } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { AI_INDEX_EXPORT_AS_OF_MARGIN_MS, AI_INDEX_EXPORT_PAGE_SIZE } from '../../common/constants';
import type { AiIndexItem, QueryAiIndicesResponse } from '../../common/http_api/ai_indices';
import { AiIndexQueryResponseTooLargeError } from './errors';
import { exportAiIndex, toSnapshotStream, type AiIndexExportItem } from './export';
import { executeAiIndexQuery } from './query';

jest.mock('./query', () => ({ executeAiIndexQuery: jest.fn() }));

const query = executeAiIndexQuery as jest.MockedFunction<typeof executeAiIndexQuery>;

const aiIndex = {
  id: 'flights',
  dest: { type: 'index', value: 'ai-index-idx-flights' },
} as AiIndexItem;

const ALL_FIELDS = ['id', 'type', 'title', 'description', 'tags', 'content', 'updated_at'];

const esClientWith = (fields: string[], idType = 'keyword'): ElasticsearchClient =>
  ({
    fieldCaps: jest.fn().mockResolvedValue({
      fields: Object.fromEntries(
        fields.map((field) => [field, field === 'id' ? { [idType]: {} } : {}])
      ),
    }),
  }) as unknown as ElasticsearchClient;

// ES|QL returns a multi-valued field as a list, which the client's `FieldValue` type leaves out.
const page = (columns: string[], rows: unknown[][]): QueryAiIndicesResponse => ({
  columns: columns.map((name) => ({ name, type: 'keyword' })),
  values: rows as QueryAiIndicesResponse['values'],
});

const collect = async (items: AsyncGenerator<AiIndexExportItem>): Promise<AiIndexExportItem[]> => {
  const all: AiIndexExportItem[] = [];
  for await (const item of items) {
    all.push(item);
  }
  return all;
};

const read = async (stream: NodeJS.ReadableStream): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
};

describe('exportAiIndex', () => {
  const NOW = Date.parse('2026-12-08T09:01:00.000Z');

  beforeEach(() => {
    query.mockReset();
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reads every item with the filters a query gets, and never a partial answer', async () => {
    query.mockResolvedValueOnce(
      page(
        ['id', 'type', 'title', 'tags', 'content', 'updated_at'],
        [
          ['a', 'fact.route', 'A route', ['x', 'y'], 'First', '2026-12-01T10:00:00.000Z'],
          ['b', 'fact.route', 'Another', 'solo', 'Second', '2026-12-02T10:00:00.000Z'],
        ]
      )
    );

    const { asOf, items } = await exportAiIndex({
      esClient: esClientWith(ALL_FIELDS),
      spaceId: 'marketing',
      aiIndex,
      userId: 'u-1',
    });

    expect(asOf).toBe(new Date(NOW - AI_INDEX_EXPORT_AS_OF_MARGIN_MS).toISOString());
    expect(await collect(items)).toEqual([
      {
        id: 'a',
        type: 'fact.route',
        title: 'A route',
        tags: ['x', 'y'],
        content: 'First',
        updated_at: '2026-12-01T10:00:00.000Z',
      },
      {
        id: 'b',
        type: 'fact.route',
        title: 'Another',
        tags: ['solo'],
        content: 'Second',
        updated_at: '2026-12-02T10:00:00.000Z',
      },
    ]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({
        spaceId: 'marketing',
        user_id: 'u-1',
        query: `FROM ai-index-idx-flights | KEEP ${ALL_FIELDS.join(
          ', '
        )} | SORT id ASC, updated_at DESC NULLS LAST`,
        limit: AI_INDEX_EXPORT_PAGE_SIZE,
        aiIndexDests: [aiIndex.dest],
        allowPartialResults: false,
      })
    );
  });

  it('pages by id until a page comes back short', async () => {
    const full = Array.from({ length: AI_INDEX_EXPORT_PAGE_SIZE }, (_, i) => [
      `k${String(i).padStart(4, '0')}`,
    ]);
    query.mockResolvedValueOnce(page(['id'], full)).mockResolvedValueOnce(page(['id'], [['z']]));

    const { items } = await exportAiIndex({
      esClient: esClientWith(['id']),
      spaceId: 'default',
      aiIndex,
    });

    expect(await collect(items)).toHaveLength(AI_INDEX_EXPORT_PAGE_SIZE + 1);
    expect(query.mock.calls[1][0]).toMatchObject({
      query: 'FROM ai-index-idx-flights | WHERE id > ?after | KEEP id | SORT id ASC',
      params: { after: `k${String(AI_INDEX_EXPORT_PAGE_SIZE - 1).padStart(4, '0')}` },
    });
  });

  it('exports one item per id, the first of the rows that share it', async () => {
    query.mockResolvedValueOnce(
      page(
        ['id', 'title', 'updated_at'],
        [
          ['a', 'A', '2026-12-01T10:00:00.000Z'],
          ['b', 'B newest', '2026-12-03T10:00:00.000Z'],
          ['b', 'B older', '2026-12-02T10:00:00.000Z'],
          ['b', 'B undated', null],
          ['c', 'C', '2026-12-01T10:00:00.000Z'],
        ]
      )
    );

    const { items } = await exportAiIndex({
      esClient: esClientWith(['id', 'title', 'updated_at']),
      spaceId: 'default',
      aiIndex,
    });

    expect((await collect(items)).map(({ id, title }) => [id, title])).toEqual([
      ['a', 'A'],
      ['b', 'B newest'],
      ['c', 'C'],
    ]);
  });

  it('keeps only the fields the AI index has, and exports nothing without ids', async () => {
    query.mockResolvedValueOnce(page(['id', 'content'], [['a', 'Only content']]));
    const { items } = await exportAiIndex({
      esClient: esClientWith(['id', 'content']),
      spaceId: 'default',
      aiIndex,
    });
    expect(await collect(items)).toEqual([{ id: 'a', content: 'Only content' }]);
    expect(query.mock.calls[0][0].query).toBe(
      'FROM ai-index-idx-flights | KEEP id, content | SORT id ASC'
    );

    query.mockClear();
    const empty = await exportAiIndex({
      esClient: esClientWith(['content']),
      spaceId: 'default',
      aiIndex,
    });
    expect(await collect(empty.items)).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });

  it('reads a page that is too large again in halves', async () => {
    query
      .mockRejectedValueOnce(new AiIndexQueryResponseTooLargeError(1024))
      .mockResolvedValueOnce(page(['id'], [['a']]));

    const { items } = await exportAiIndex({
      esClient: esClientWith(['id']),
      spaceId: 'default',
      aiIndex,
    });

    expect(await collect(items)).toEqual([{ id: 'a' }]);
    expect(query.mock.calls.map(([{ limit }]) => limit)).toEqual([
      AI_INDEX_EXPORT_PAGE_SIZE,
      AI_INDEX_EXPORT_PAGE_SIZE / 2,
    ]);
  });

  it('fails before returning when the AI index cannot be read at all', async () => {
    query.mockRejectedValueOnce(new Error('no such index'));
    await expect(
      exportAiIndex({ esClient: esClientWith(['id']), spaceId: 'default', aiIndex })
    ).rejects.toThrow('no such index');
  });
});

describe('exportAiIndex from a data stream', () => {
  const stream = {
    id: 'flights',
    dest: { type: 'data_stream', value: 'ai-index-ds-flights' },
  } as AiIndexItem;

  const ids = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => [`k${String(from + i).padStart(4, '0')}`]);

  const exportStream = () =>
    exportAiIndex({
      esClient: esClientWith(['id', 'title']),
      spaceId: 'marketing',
      aiIndex: stream,
      userId: 'u-1',
    });

  beforeEach(() => {
    query.mockReset();
  });

  it('finds where a page ends, then reads only the documents up to there', async () => {
    query.mockResolvedValueOnce(page(['id'], [['a'], ['b'], ['c']])).mockResolvedValueOnce(
      page(
        ['id', 'title'],
        [
          ['a', 'A'],
          ['c', 'C'],
        ]
      )
    );

    const { items } = await exportStream();

    // `b` was deleted by its latest revision: the lifecycle pipeline leaves it out of the page.
    expect(await collect(items)).toEqual([
      { id: 'a', title: 'A' },
      { id: 'c', title: 'C' },
    ]);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0]).toMatchObject({
      spaceId: 'marketing',
      user_id: 'u-1',
      query: 'FROM ai-index-ds-flights | STATS BY id | SORT id ASC',
      filter: { exists: { field: 'id' } },
      limit: AI_INDEX_EXPORT_PAGE_SIZE,
      // No lifecycle pipeline, which reads every document it is given.
      aiIndexDests: [],
      allowPartialResults: false,
    });
    expect(query.mock.calls[1][0]).toMatchObject({
      spaceId: 'marketing',
      user_id: 'u-1',
      query: 'FROM ai-index-ds-flights | KEEP id, title | SORT id ASC',
      filter: { range: { id: { lte: 'c' } } },
      limit: AI_INDEX_EXPORT_PAGE_SIZE,
      aiIndexDests: [stream.dest],
      allowPartialResults: false,
    });
  });

  it('pages from one page end to the next until the ids run out', async () => {
    query
      .mockResolvedValueOnce(page(['id'], ids(0, AI_INDEX_EXPORT_PAGE_SIZE)))
      // Fewer items than ids: the rest were deleted or have expired. It is not the last page.
      .mockResolvedValueOnce(page(['id'], ids(0, 10)))
      .mockResolvedValueOnce(page(['id'], [['y'], ['z']]))
      .mockResolvedValueOnce(page(['id'], [['z']]));

    const { items } = await exportStream();

    expect(await collect(items)).toHaveLength(11);
    expect(query).toHaveBeenCalledTimes(4);
    const end = `k${String(AI_INDEX_EXPORT_PAGE_SIZE - 1).padStart(4, '0')}`;
    expect(query.mock.calls[2][0]).toMatchObject({
      query: 'FROM ai-index-ds-flights | STATS BY id | SORT id ASC',
      filter: { range: { id: { gt: end } } },
    });
    expect(query.mock.calls[3][0]).toMatchObject({
      query: 'FROM ai-index-ds-flights | KEEP id, title | SORT id ASC',
      filter: { range: { id: { gt: end, lte: 'z' } } },
    });
  });

  it('goes on from the last item of a full page, which may not be all of its range', async () => {
    query
      .mockResolvedValueOnce(page(['id'], ids(0, AI_INDEX_EXPORT_PAGE_SIZE)))
      // An item written after the ids were read took a row, so the page stops one item early.
      .mockResolvedValueOnce(
        page(['id'], ids(0, AI_INDEX_EXPORT_PAGE_SIZE - 1).concat([['k0998a']]))
      )
      .mockResolvedValueOnce(page(['id'], ids(AI_INDEX_EXPORT_PAGE_SIZE - 1, 1)))
      .mockResolvedValueOnce(page(['id'], ids(AI_INDEX_EXPORT_PAGE_SIZE - 1, 1)));

    const { items } = await exportStream();

    expect(await collect(items)).toHaveLength(AI_INDEX_EXPORT_PAGE_SIZE + 1);
    expect(query.mock.calls[2][0]).toMatchObject({ filter: { range: { id: { gt: 'k0998a' } } } });
  });

  it('finds a nearer page end when a page is too large', async () => {
    query
      .mockResolvedValueOnce(page(['id'], [['a'], ['b']]))
      .mockRejectedValueOnce(new AiIndexQueryResponseTooLargeError(1024))
      .mockResolvedValueOnce(page(['id'], [['a']]))
      .mockResolvedValueOnce(page(['id', 'title'], [['a', 'A']]));

    const { items } = await exportStream();

    expect((await items.next()).value).toEqual({ id: 'a', title: 'A' });
    expect(query.mock.calls.map(([{ limit }]) => limit)).toEqual([
      AI_INDEX_EXPORT_PAGE_SIZE,
      AI_INDEX_EXPORT_PAGE_SIZE,
      AI_INDEX_EXPORT_PAGE_SIZE / 2,
      AI_INDEX_EXPORT_PAGE_SIZE / 2,
    ]);
    expect(query.mock.calls[3][0]).toMatchObject({ filter: { range: { id: { lte: 'a' } } } });
  });

  it('reads a data stream like a plain index when its id is not a keyword', async () => {
    query.mockResolvedValueOnce(page(['id', 'title'], [['a', 'A']]));

    const { items } = await exportAiIndex({
      esClient: esClientWith(['id', 'title'], 'text'),
      spaceId: 'default',
      aiIndex: stream,
    });

    expect(await collect(items)).toEqual([{ id: 'a', title: 'A' }]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toMatchObject({
      query: 'FROM ai-index-ds-flights | KEEP id, title | SORT id ASC',
      aiIndexDests: [stream.dest],
    });
    expect(query.mock.calls[0][0].filter).toBeUndefined();
  });

  it('reads no page from a data stream that holds no ids', async () => {
    query.mockResolvedValueOnce(page(['id'], []));

    const { items } = await exportStream();

    expect(await collect(items)).toEqual([]);
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe('toSnapshotStream', () => {
  const logger = loggingSystemMock.createLogger();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  async function* yielding(
    items: AiIndexExportItem[],
    failure?: Error
  ): AsyncGenerator<AiIndexExportItem> {
    yield* items;
    if (failure) {
      throw failure;
    }
  }

  it('writes a snapshot line, a line per item and an end line, gzipped', async () => {
    const stream = toSnapshotStream(
      'flights',
      {
        asOf: '2026-12-08T09:00:00.000Z',
        items: yielding([{ id: 'a', content: 'First' }, { id: 'b' }]),
      },
      logger
    );

    const lines = gunzipSync(await read(stream))
      .toString('utf8')
      .trimEnd()
      .split('\n');
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      { snapshot: { ai_index: 'flights', as_of: '2026-12-08T09:00:00.000Z' } },
      { id: 'a', content: 'First' },
      { id: 'b' },
      { end: { items: 2 } },
    ]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('breaks off without an end line and logs it when a read fails halfway', async () => {
    const stream = toSnapshotStream(
      'flights',
      {
        asOf: '2026-12-08T09:00:00.000Z',
        items: yielding([{ id: 'a' }], new Error('shard failed')),
      },
      logger
    );
    await expect(read(stream)).rejects.toThrow('shard failed');
    expect(logger.error).toHaveBeenCalledWith(
      'Export of AI index [flights] was cut short: shard failed'
    );
  });

  it('does not log an error when the reader goes away before the end', async () => {
    const stream = toSnapshotStream(
      'flights',
      { asOf: '2026-12-08T09:00:00.000Z', items: yielding([{ id: 'a' }]) },
      logger
    );
    const closed = new Promise((resolve) => stream.once('close', resolve));
    stream.destroy();
    await closed;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalledWith(
      'Export of AI index [flights] was closed by its reader before the end'
    );
  });
});
