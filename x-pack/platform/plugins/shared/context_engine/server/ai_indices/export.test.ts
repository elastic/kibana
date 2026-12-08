/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { gunzipSync } from 'zlib';
import type { ElasticsearchClient } from '@kbn/core/server';
import { AI_INDEX_EXPORT_PAGE_SIZE } from '../../common/constants';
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

const esClientWith = (fields: string[]): ElasticsearchClient =>
  ({
    fieldCaps: jest.fn().mockResolvedValue({
      fields: Object.fromEntries(fields.map((field) => [field, {}])),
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
  beforeEach(() => {
    query.mockReset();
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

    expect(Number.isNaN(Date.parse(asOf))).toBe(false);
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
        query: `FROM ai-index-idx-flights | KEEP ${ALL_FIELDS.join(', ')} | SORT id ASC`,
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

describe('toSnapshotStream', () => {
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
    const stream = toSnapshotStream('flights', {
      asOf: '2026-12-08T09:00:00.000Z',
      items: yielding([{ id: 'a', content: 'First' }, { id: 'b' }]),
    });

    const lines = gunzipSync(await read(stream))
      .toString('utf8')
      .trimEnd()
      .split('\n');
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      { snapshot: { format: 1, ai_index: 'flights', as_of: '2026-12-08T09:00:00.000Z' } },
      { id: 'a', content: 'First' },
      { id: 'b' },
      { end: { items: 2 } },
    ]);
  });

  it('breaks off without an end line when a read fails halfway', async () => {
    const stream = toSnapshotStream('flights', {
      asOf: '2026-12-08T09:00:00.000Z',
      items: yielding([{ id: 'a' }], new Error('shard failed')),
    });
    await expect(read(stream)).rejects.toThrow('shard failed');
  });
});
