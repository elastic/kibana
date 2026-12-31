/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { MINUTE_MS } from '../../../common/time';
import { ACTIVITY_DATA_STREAM } from '../../lib/activity/activity_data_stream';
import { readCoveredMinutes } from '../../lib/triage/baseline/read_covered_minutes';

const T0 = Date.parse('2026-01-01T12:00:00.000Z');

const setup = (windows: Array<{ from: unknown; to: unknown } | undefined>) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.search.mockResolvedValue({
    hits: { hits: windows.map((window) => ({ _index: 'x', _source: { window } })) },
  } as never);
  return esClient;
};

describe('readCoveredMinutes', () => {
  it('asks only for the covered windows of the strategy in the space', async () => {
    const esClient = setup([]);
    await readCoveredMinutes({
      esClient,
      spaceId: 'default',
      strategy: 'known_failures',
      from: T0,
      to: T0 + MINUTE_MS,
    });
    const request = JSON.stringify(esClient.search.mock.calls[0][0]);
    expect(request).toContain(ACTIVITY_DATA_STREAM);
    expect(request).toContain('"space_id":"default"');
    expect(request).toContain('"strategy":"known_failures"');
    expect(request).toContain('"action":"covered"');
  });

  it('lists covered minutes oldest first, cut to the range, with gaps left out and overlaps counted once', async () => {
    const esClient = setup([
      { from: T0 + 4 * MINUTE_MS, to: T0 + 9 * MINUTE_MS },
      { from: T0 - 2 * MINUTE_MS, to: T0 + 2 * MINUTE_MS },
      { from: T0 + MINUTE_MS, to: T0 + 3 * MINUTE_MS },
    ]);
    const minutes = await readCoveredMinutes({
      esClient,
      spaceId: 'default',
      strategy: 'known_failures',
      from: T0,
      to: T0 + 6 * MINUTE_MS,
    });
    expect(minutes).toEqual([0, 1, 2, 4, 5].map((offset) => T0 + offset * MINUTE_MS));
  });

  it('reads window bounds written as dates, and skips an entry with no window', async () => {
    const esClient = setup([
      { from: new Date(T0).toISOString(), to: new Date(T0 + 2 * MINUTE_MS).toISOString() },
      undefined,
      { from: 'not a date', to: 5 },
    ]);
    const minutes = await readCoveredMinutes({
      esClient,
      spaceId: 'default',
      strategy: 'known_failures',
      from: T0,
      to: T0 + 10 * MINUTE_MS,
    });
    expect(minutes).toEqual([T0, T0 + MINUTE_MS]);
  });

  it('fails when more windows overlap the range than were read', async () => {
    const esClient = setup([{ from: T0, to: T0 + MINUTE_MS }]);
    esClient.search.mockResolvedValue({
      hits: {
        total: { value: 501, relation: 'eq' },
        hits: [{ _index: 'x', _source: { window: { from: T0, to: T0 + MINUTE_MS } } }],
      },
    } as never);
    await expect(
      readCoveredMinutes({
        esClient,
        spaceId: 'default',
        strategy: 'known_failures',
        from: T0,
        to: T0 + 10 * MINUTE_MS,
      })
    ).rejects.toThrow('501 covered windows');
  });

  it('leaves old truncated windows out of sparse-series coverage', async () => {
    const esClient = setup([]);
    esClient.search.mockResolvedValue({
      hits: {
        hits: [
          { _source: { window: { from: T0, to: T0 + MINUTE_MS } } },
          {
            _source: {
              window: { from: T0 + MINUTE_MS, to: T0 + 2 * MINUTE_MS },
              notes: ['known_failures: reading stopped at a cap, so the window is partly covered'],
            },
          },
        ],
      },
    } as never);
    await expect(
      readCoveredMinutes({
        esClient,
        spaceId: 'default',
        strategy: 'known_failures',
        from: T0,
        to: T0 + 2 * MINUTE_MS,
      })
    ).resolves.toEqual([T0]);
  });
});
