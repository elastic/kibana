/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import {
  EMPTY_SCAN_COUNTS,
  type ConnectorScans,
  type ScanFeedResponse,
  type ScanState,
} from '@kbn/nightshift-investigations-plugin/common';
import {
  FEED_GRACE_MS,
  FEED_PUBLISH_MS,
  FEED_MAX_PAGES_PER_TICK,
  FEED_POLL_MS,
  useScanFeed,
} from './use_scan_feed';

const mockFetch = jest.fn();
let mockConnectors: ConnectorScans[] = [];
// The same objects on every render, as the app's services are.
const mockServices = { nightshiftInvestigations: { investigationsClient: { fetch: mockFetch } } };
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: mockServices }),
}));
jest.mock('../../../data/source_scan/use_scans', () => ({
  useScans: () => ({ connectors: mockConnectors }),
}));

const connector = (scan_id: string, state: ScanState, started_at: string): ConnectorScans => ({
  source: 'github',
  connector_id: 'c1',
  latest: {
    scan_id,
    source: 'github',
    connector_id: 'c1',
    state,
    counts: EMPTY_SCAN_COUNTS,
    truncated: false,
    started_at,
  },
  history: [],
});

const feed = (state: ScanState, cursor: string, ids: string[]): ScanFeedResponse => ({
  nodes: ids.map((id) => ({
    id,
    kind: 'service',
    name: id,
    source: 'github',
    sources: ['github'],
    scan_id: 'scan-1',
    scan_ids: ['scan-1'],
  })),
  cursor,
  has_more: false,
  scans: [
    {
      scan_id: 'scan-1',
      source: 'github',
      connector_id: 'c1',
      state,
      counts: EMPTY_SCAN_COUNTS,
      truncated: false,
    },
  ],
  truncated: false,
});

const flush = async (ms = 0) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
    await Promise.resolve();
  });
};

beforeEach(() => {
  jest.useFakeTimers();
  mockFetch.mockReset();
  mockConnectors = [];
});
afterEach(() => jest.useRealTimers());

describe('useScanFeed', () => {
  it('does nothing until a scan of this visit exists', async () => {
    mockConnectors = [connector('old', 'done', '2020-01-01T00:00:00.000Z')];
    const { result } = renderHook(() => useScanFeed());
    await flush(FEED_POLL_MS * 3);
    expect(result.current.scanIds).toEqual([]);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('polls every 2 seconds while a scan runs, passing the cursor back, and merges the nodes', async () => {
    mockConnectors = [connector('scan-1', 'running', '2020-01-01T00:00:00.000Z')];
    mockFetch
      .mockResolvedValueOnce(feed('running', '2', ['service:a']))
      .mockResolvedValueOnce(feed('running', '3', ['service:b']))
      .mockResolvedValue(feed('running', '3', []));
    const { result } = renderHook(() => useScanFeed());
    await flush();
    expect(result.current.scanIds).toEqual(['scan-1']);
    await flush();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][1].params.query).toEqual({ scan_ids: 'scan-1', limit: 100 });
    await flush(FEED_POLL_MS);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(mockFetch.mock.calls[1][1].params.query.since).toBe('2');
    expect([...result.current.feed.nodes.keys()]).toEqual(['service:a', 'service:b']);
    expect([...result.current.entering]).toEqual(['service:b']);
  });

  it('pages the feed with the cursor in one tick until has_more is false', async () => {
    mockConnectors = [connector('scan-1', 'running', '2020-01-01T00:00:00.000Z')];
    mockFetch
      .mockResolvedValueOnce({ ...feed('running', '2', ['service:a']), has_more: true })
      .mockResolvedValueOnce({ ...feed('running', '3', ['service:b']), has_more: true })
      .mockResolvedValueOnce(feed('running', '4', ['service:c']))
      .mockResolvedValue(feed('running', '4', []));
    const { result } = renderHook(() => useScanFeed());
    await flush();
    await flush();
    await flush();
    await flush();
    await flush(FEED_PUBLISH_MS);
    expect(mockFetch.mock.calls.slice(0, 3).map((call) => call[1].params.query.since)).toEqual([
      undefined,
      '2',
      '3',
    ]);
    expect([...result.current.feed.nodes.keys()]).toEqual(['service:a', 'service:b', 'service:c']);
  });

  it('tells the view at most every half second, folding what arrives in between', async () => {
    mockConnectors = [connector('scan-1', 'running', '2020-01-01T00:00:00.000Z')];
    let page = 0;
    mockFetch.mockImplementation(async () => {
      page += 1;
      return feed('running', String(page), [`service:n${page}`]);
    });
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useScanFeed();
    });
    await flush();
    await flush();
    // The first find shows at once.
    expect([...result.current.feed.nodes.keys()]).toEqual(['service:n1']);
    // Quiet polls (no new node) never tell the view anything.
    mockFetch.mockImplementation(async () => feed('running', '1', []));
    const before = renders;
    await flush(FEED_POLL_MS * 3);
    expect(renders).toBe(before);
  });

  it('folds 20 batches in one second into about two view updates, and nothing re-enters', async () => {
    mockConnectors = [connector('scan-1', 'running', '2020-01-01T00:00:00.000Z')];
    let page = 0;
    mockFetch.mockImplementation(async () => {
      page += 1;
      return { ...feed('running', String(page), [`service:n${page}`]), has_more: page < 20 };
    });
    const seen: ReadonlySet<string>[] = [];
    const { result } = renderHook(() => useScanFeed());
    const watch = () => {
      if (seen[seen.length - 1] !== result.current.entering) {
        seen.push(result.current.entering);
      }
    };
    for (let i = 0; i < 25; i++) {
      await flush(40);
      watch();
    }
    await flush(FEED_PUBLISH_MS);
    watch();
    expect(page).toBeGreaterThanOrEqual(20);
    // The first find at once, the rest folded into one more.
    expect(seen.length).toBeLessThanOrEqual(3);
    const entered = seen.flatMap((set) => [...set]);
    expect(new Set(entered).size).toBe(entered.length);
    expect(result.current.feed.nodes.size).toBeGreaterThanOrEqual(10);
  });

  it('stops paging at the cap, and at the page budget of a tick', async () => {
    mockConnectors = [connector('scan-1', 'running', '2020-01-01T00:00:00.000Z')];
    let page = 0;
    mockFetch.mockImplementation(async () => {
      page += 1;
      const ids = Array.from({ length: 100 }, (_, i) => `service:p${page}-${i}`);
      return { ...feed('running', String(page), ids), has_more: true };
    });
    renderHook(() => useScanFeed());
    for (let i = 0; i < 15; i++) {
      await flush();
    }
    // One scan keeps 300 nodes: three full pages fill the map, so the tick stops there.
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(FEED_MAX_PAGES_PER_TICK).toBeGreaterThanOrEqual(3);
  });

  it('stops 5 seconds after the last scan is done', async () => {
    mockConnectors = [connector('scan-1', 'running', '2020-01-01T00:00:00.000Z')];
    mockFetch
      .mockResolvedValueOnce(feed('running', '2', ['service:a']))
      .mockResolvedValue(feed('done', '3', []));
    renderHook(() => useScanFeed());
    await flush();
    await flush(FEED_POLL_MS);
    const callsWhenDone = mockFetch.mock.calls.length;
    await flush(FEED_GRACE_MS + FEED_POLL_MS * 2);
    const callsAfterGrace = mockFetch.mock.calls.length;
    expect(callsAfterGrace).toBeGreaterThan(callsWhenDone - 1);
    await flush(FEED_POLL_MS * 5);
    expect(mockFetch.mock.calls.length).toBe(callsAfterGrace);
  });
});
