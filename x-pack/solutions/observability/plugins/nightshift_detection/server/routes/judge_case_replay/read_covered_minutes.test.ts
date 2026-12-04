/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { MINUTE_MS } from '../../../common/time';
import { ACTIVITY_DATA_STREAM } from '../../lib/activity/activity_data_stream';
import { readCoveredMinutes } from './read_covered_minutes';

const T0 = Date.parse('2026-01-01T12:00:00.000Z');

const setup = (windows: Array<{ from: unknown; to: unknown } | undefined>) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.search.mockResolvedValue({
    hits: { hits: windows.map((window) => ({ _index: 'x', _source: { window } })) },
  } as never);
  return esClient;
};

describe('readCoveredMinutes', () => {
  it('lists the minutes of the covered windows that fall in the range, oldest first', async () => {
    const esClient = setup([
      { from: T0 + 5 * MINUTE_MS, to: T0 + 8 * MINUTE_MS },
      { from: T0, to: T0 + 3 * MINUTE_MS },
    ]);
    const minutes = await readCoveredMinutes({
      esClient,
      spaceId: 'default',
      strategy: 'known_failures',
      from: T0,
      to: T0 + 10 * MINUTE_MS,
    });
    expect(minutes).toEqual([0, 1, 2, 5, 6, 7].map((offset) => T0 + offset * MINUTE_MS));
  });

  it('cuts a window to the range, leaves a gap between runs out, and counts a minute once', async () => {
    const esClient = setup([
      { from: T0 - 2 * MINUTE_MS, to: T0 + 2 * MINUTE_MS },
      { from: T0 + MINUTE_MS, to: T0 + 4 * MINUTE_MS },
    ]);
    const minutes = await readCoveredMinutes({
      esClient,
      spaceId: 'default',
      strategy: 'known_failures',
      from: T0,
      to: T0 + 3 * MINUTE_MS,
    });
    expect(minutes).toEqual([0, 1, 2].map((offset) => T0 + offset * MINUTE_MS));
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

  it('fails when more windows overlap the range than were read, instead of leaving minutes out', async () => {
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

  it('asks the activity stream for the covered windows of the strategy in the space', async () => {
    const esClient = setup([]);
    await readCoveredMinutes({
      esClient,
      spaceId: 'default',
      strategy: 'known_failures',
      from: T0,
      to: T0 + MINUTE_MS,
    });
    const [request] = esClient.search.mock.calls[0];
    expect(request).toMatchObject({ index: ACTIVITY_DATA_STREAM });
    expect(JSON.stringify(request)).toEqual(expect.stringContaining('"strategy":"known_failures"'));
    expect(JSON.stringify(request)).toEqual(expect.stringContaining('"action":"covered"'));
  });
});
