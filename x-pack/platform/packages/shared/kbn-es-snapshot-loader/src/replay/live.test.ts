/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import { ToolingLog } from '@kbn/tooling-log';
import { cleanupSnapshotLoad } from './cleanup';
import {
  exclusiveWindowEnd,
  indicesInWindow,
  ingestLiveWindows,
  listenForLiveAbort,
  liveSnapshot,
  resolveLiveWindowEnd,
} from './live';
import { shiftTimestampMs } from './pipeline';

const log = new ToolingLog({
  level: 'silent',
  writeTo: { write: () => {} },
});

const MIN_MS = Date.parse('2024-01-15T12:00:00.000Z');
const MAX_MS = Date.parse('2024-01-15T12:00:01.500Z');
const TEMP_A = 'snapshot-loader-temp-logs-a';
const TEMP_B = 'snapshot-loader-temp-logs-b';

describe('shiftTimestampMs', () => {
  it('maps the newest event to now for replay and the oldest event to now for live', () => {
    const nowMs = Date.parse('2024-06-01T00:00:00.000Z');
    const oldest = Date.parse('2024-01-15T12:00:00.000Z');
    const newest = Date.parse('2024-01-15T12:00:05.000Z');

    expect(shiftTimestampMs(newest, newest, nowMs)).toBe(nowMs);
    expect(shiftTimestampMs(oldest, newest, nowMs)).toBe(nowMs - (newest - oldest));
    expect(shiftTimestampMs(oldest, oldest, nowMs)).toBe(nowMs);
    expect(shiftTimestampMs(newest, oldest, nowMs)).toBe(nowMs + (newest - oldest));
  });
});

describe('resolveLiveWindowEnd', () => {
  it('includes the last timestamp and coalesces windows the clock has already passed', () => {
    expect(exclusiveWindowEnd(0, 1000, 1500)).toBe(1000);
    expect(exclusiveWindowEnd(1000, 1000, 1500)).toBe(1501);

    expect(
      resolveLiveWindowEnd({
        cursorMs: 0,
        bucketSizeMs: 1000,
        minMs: 0,
        maxMs: 5000,
        replayStartMs: 0,
        nowMs: 3500,
      })
    ).toBe(3000);

    expect(
      resolveLiveWindowEnd({
        cursorMs: 0,
        bucketSizeMs: 1000,
        minMs: 0,
        maxMs: 2500,
        replayStartMs: 10_000,
        nowMs: 13_500,
      })
    ).toBe(2501);
  });
});

describe('indicesInWindow', () => {
  it('keeps every temp index whose timestamps overlap the window', () => {
    const bounds = [
      { index: TEMP_A, minMs: MIN_MS, maxMs: MAX_MS },
      { index: TEMP_B, minMs: MIN_MS + 1200, maxMs: MAX_MS },
    ];

    expect(indicesInWindow(bounds, MIN_MS, MIN_MS + 1000)).toEqual([TEMP_A]);
    expect(indicesInWindow(bounds, MIN_MS + 1000, MAX_MS + 1)).toEqual([TEMP_A, TEMP_B]);
  });
});

describe('ingestLiveWindows', () => {
  it('reads every overlapping temp index in one search and bulk-writes that window', async () => {
    const pitIndices: string[] = [];
    const searches: Array<{
      query?: { range?: unknown; bool?: unknown };
      sort?: unknown;
      pit?: { id: string; keep_alive?: string };
    }> = [];
    const bulks: Array<{ pipeline?: string; operations: unknown[] }> = [];
    const esClient = {
      openPointInTime: jest.fn(async ({ index }: { index: string }) => {
        pitIndices.push(index);
        return { id: `pit-${pitIndices.length}` };
      }),
      closePointInTime: jest.fn().mockResolvedValue({ succeeded: true, num_freed: 1 }),
      search: jest.fn(
        async (request: {
          query: { range?: unknown; bool?: unknown };
          sort?: unknown;
          pit?: { id: string; keep_alive?: string };
        }) => {
          searches.push(request);
          if (request.query.bool || searches.filter((call) => call.query?.range).length > 1) {
            return { hits: { hits: [] }, pit_id: 'pit-next' };
          }
          return {
            pit_id: 'pit-next',
            hits: {
              hits: [
                {
                  _index: TEMP_A,
                  _source: { '@timestamp': '2024-01-15T12:00:00.000Z', message: 'from-a' },
                  sort: ['2024-01-15T12:00:00.000Z', 1],
                },
                {
                  _index: TEMP_B,
                  _source: { '@timestamp': '2024-01-15T12:00:00.200Z', message: 'from-b' },
                  sort: ['2024-01-15T12:00:00.200Z', 2],
                },
              ],
            },
          };
        }
      ),
      bulk: jest.fn(async (request: { pipeline?: string; operations: unknown[] }) => {
        bulks.push(request);
        return { errors: false, items: [] };
      }),
      indices: { refresh: jest.fn().mockResolvedValue({}) },
    } as unknown as Client;

    let clock = 0;
    const info = jest.spyOn(log, 'info');
    const destinations = await ingestLiveWindows({
      esClient,
      log,
      restoredIndices: [TEMP_A, TEMP_B],
      bounds: undefined,
      minMs: 0,
      maxMs: 999,
      bucketSizeMs: 1000,
      replayStartMs: 0,
      anchorTimestamp: '1970-01-01T00:00:00.000Z',
      pipelineName: 'live-pipeline',
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });

    const ranged = searches.filter((call) => call.query?.range);
    expect(ranged).toHaveLength(1);
    expect(pitIndices[0]).toBe(`${TEMP_A},${TEMP_B}`);
    expect(ranged[0].sort).toEqual([
      { '@timestamp': { order: 'asc' } },
      { _shard_doc: { order: 'asc' } },
    ]);
    expect(ranged[0].pit).toEqual({ id: 'pit-1', keep_alive: '5m' });
    expect(esClient.closePointInTime).toHaveBeenCalledWith({ id: 'pit-next' });
    expect(bulks).toHaveLength(1);
    expect(bulks[0].pipeline).toBe('live-pipeline');
    expect(bulks[0].operations).toEqual([
      { index: { _index: 'logs-a' } },
      { '@timestamp': '2024-01-15T12:00:00.000Z', message: 'from-a' },
      { index: { _index: 'logs-b' } },
      { '@timestamp': '2024-01-15T12:00:00.200Z', message: 'from-b' },
    ]);
    expect(destinations).toEqual(['logs-a', 'logs-b']);
    expect(info).toHaveBeenCalledWith(
      'Indexed 2 documents (2 total) through 1970-01-01T00:00:01.000Z'
    );
    info.mockRestore();
  });

  it('stops before the next window when aborted', async () => {
    const controller = new AbortController();
    const esClient = {
      search: jest.fn(),
      bulk: jest.fn(),
      indices: { refresh: jest.fn() },
    } as unknown as Client;

    await ingestLiveWindows({
      esClient,
      log,
      restoredIndices: [TEMP_A],
      bounds: [{ index: TEMP_A, minMs: 0, maxMs: 5000 }],
      minMs: 0,
      maxMs: 5000,
      bucketSizeMs: 1000,
      replayStartMs: 0,
      anchorTimestamp: '1970-01-01T00:00:00.000Z',
      pipelineName: 'live-pipeline',
      signal: controller.signal,
      now: () => 0,
      sleep: async () => {
        controller.abort();
      },
    });

    expect(esClient.search).not.toHaveBeenCalled();
  });
});

describe('listenForLiveAbort', () => {
  it('aborts on the first signal and exits on the second', () => {
    const controller = new AbortController();
    const exit = jest.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as typeof process.exit);
    const stop = listenForLiveAbort(log, controller);

    process.emit('SIGINT', 'SIGINT');
    expect(controller.signal.aborted).toBe(true);
    expect(() => process.emit('SIGINT', 'SIGINT')).toThrow('exit 130');

    stop();
    exit.mockRestore();
  });
});

describe('cleanupSnapshotLoad', () => {
  it('deletes temp indices, the pipeline, and the repository', async () => {
    const esClient = {
      indices: { delete: jest.fn().mockResolvedValue({}) },
      ingest: { deletePipeline: jest.fn().mockResolvedValue({}) },
      snapshot: { deleteRepository: jest.fn().mockResolvedValue({}) },
    } as unknown as Client;

    await cleanupSnapshotLoad({
      esClient,
      log,
      repoName: 'repo',
      pipelineName: 'pipeline',
      restoredIndices: [TEMP_A],
    });

    expect(esClient.indices.delete).toHaveBeenCalledWith({
      index: TEMP_A,
      ignore_unavailable: true,
    });
    expect(esClient.ingest.deletePipeline).toHaveBeenCalledWith({ id: 'pipeline' });
    expect(esClient.snapshot.deleteRepository).toHaveBeenCalledWith({ name: 'repo' });
  });
});

describe('liveSnapshot', () => {
  const createEsClient = () => {
    const searches: Array<{ index?: string }> = [];
    const esClient = {
      ingest: {
        putPipeline: jest.fn().mockResolvedValue({}),
        deletePipeline: jest.fn().mockResolvedValue({}),
      },
      esql: {
        query: jest.fn(async ({ query }: { query: string }) => {
          if (query.includes('BY _index')) {
            return {
              columns: [{ name: '_index' }, { name: 'min_ts' }, { name: 'max_ts' }],
              values: [
                [TEMP_A, '2024-01-15T12:00:00.000Z', '2024-01-15T12:00:01.500Z'],
                [TEMP_B, '2024-01-15T12:00:01.200Z', '2024-01-15T12:00:01.500Z'],
              ],
            };
          }
          return {
            columns: [{ name: 'min_ts' }, { name: 'max_ts' }],
            values: [['2024-01-15T12:00:00.000Z', '2024-01-15T12:00:01.500Z']],
          };
        }),
      },
      openPointInTime: jest.fn(async ({ index }: { index: string }) => {
        searches.push({ index });
        return { id: 'pit' };
      }),
      closePointInTime: jest.fn().mockResolvedValue({ succeeded: true, num_freed: 1 }),
      snapshot: {
        get: jest.fn().mockResolvedValue({
          snapshots: [
            {
              snapshot: 'test-snap',
              indices: ['logs-a', 'logs-b'],
              start_time: '2024-01-15T12:00:00.000Z',
              end_time: '2024-01-15T12:00:01.500Z',
              state: 'SUCCESS',
            },
          ],
        }),
        restore: jest.fn().mockResolvedValue({ snapshot: { indices: [TEMP_A, TEMP_B] } }),
        deleteRepository: jest.fn().mockResolvedValue({}),
      },
      search: jest.fn(async (request: { query: { bool?: unknown } }) => {
        if (request.query.bool) {
          return { hits: { hits: [] } };
        }
        return {
          hits: {
            hits: [
              {
                _index: TEMP_A,
                _source: { '@timestamp': '2024-01-15T12:00:00.000Z' },
                sort: ['2024-01-15T12:00:00.000Z', 1],
              },
            ],
          },
        };
      }),
      bulk: jest.fn().mockResolvedValue({ errors: false, items: [] }),
      indices: {
        refresh: jest.fn().mockResolvedValue({}),
        delete: jest.fn().mockResolvedValue({}),
        getDataStream: jest.fn().mockResolvedValue({ data_streams: [] }),
        createDataStream: jest.fn().mockResolvedValue({ acknowledged: true }),
        getMapping: jest.fn().mockResolvedValue({}),
        putMapping: jest.fn().mockResolvedValue({ acknowledged: true }),
        putSettings: jest.fn().mockResolvedValue({ acknowledged: true }),
      },
    } as unknown as Client;
    return { esClient, searches };
  };

  const repository = {
    type: 'url' as const,
    validate: jest.fn(),
    register: jest.fn().mockResolvedValue(undefined),
  };

  it('writes each window from every temp index in that window and then cleans up', async () => {
    const { esClient, searches } = createEsClient();
    let clock = 5_000_000;

    const result = await liveSnapshot({
      esClient,
      log,
      repository,
      snapshotName: 'test-snap',
      patterns: ['logs-*'],
      bucketSizeMs: 1000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });

    expect(result.success).toBe(true);
    const ranged = searches.filter((call) => !String(call.index).includes(','));
    expect(searches.some((call) => call.index === TEMP_A)).toBe(true);
    expect(searches.some((call) => call.index === `${TEMP_A},${TEMP_B}`)).toBe(true);
    expect(ranged.length).toBeGreaterThan(0);
    expect(esClient.ingest.putPipeline).toHaveBeenCalledWith(
      expect.objectContaining({
        processors: [
          expect.objectContaining({
            script: expect.objectContaining({
              params: expect.objectContaining({
                anchor_timestamp: '2024-01-15T12:00:00.000Z',
                now_ms: 5_000_000,
              }),
            }),
          }),
        ],
      })
    );
    expect(esClient.indices.delete).toHaveBeenCalledWith({
      index: TEMP_A,
      ignore_unavailable: true,
    });
    expect(esClient.ingest.deletePipeline).toHaveBeenCalled();
    expect(esClient.snapshot.deleteRepository).toHaveBeenCalled();
    expect(esClient.indices.putSettings).not.toHaveBeenCalled();
    expect(esClient.esql.query).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.stringContaining('METADATA _index'),
      })
    );
  });

  it('cleans up temp indices when ingest is interrupted', async () => {
    const { esClient } = createEsClient();
    const external = new AbortController();

    const result = await liveSnapshot({
      esClient,
      log,
      repository,
      snapshotName: 'test-snap',
      patterns: ['logs-*'],
      bucketSizeMs: 1000,
      signal: external.signal,
      now: () => 0,
      sleep: async () => {
        external.abort();
      },
    });

    expect(result.success).toBe(false);
    expect(result.errors).toEqual(['Live ingest interrupted']);
    expect(esClient.search).not.toHaveBeenCalled();
    expect(esClient.indices.delete).toHaveBeenCalledWith({
      index: TEMP_A,
      ignore_unavailable: true,
    });
    expect(esClient.indices.delete).toHaveBeenCalledWith({
      index: TEMP_B,
      ignore_unavailable: true,
    });
    expect(esClient.ingest.deletePipeline).toHaveBeenCalled();
    expect(esClient.snapshot.deleteRepository).toHaveBeenCalled();
  });
});
