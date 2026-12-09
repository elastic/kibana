/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createScanFeed } from './scan_feed';

describe('createScanFeed', () => {
  it('returns what was added after the cursor, and a cursor for what comes next', () => {
    const feed = createScanFeed();
    feed.add('s1', 'github', { id: 'service:a', kind: 'service', name: 'a' });
    feed.add('s1', 'github', { id: 'service:b', kind: 'service', name: 'b' });

    const first = feed.read({ scanIds: ['s1'] });
    expect(first.nodes.map(({ id }) => id)).toEqual(['service:a', 'service:b']);
    expect(first.nodes[0]).toMatchObject({
      source: 'github',
      sources: ['github'],
      scan_id: 's1',
      scan_ids: ['s1'],
    });
    expect(first.has_more).toBe(false);

    expect(feed.read({ scanIds: ['s1'], since: first.cursor }).nodes).toEqual([]);

    feed.add('s1', 'github', { id: 'service:c', kind: 'service', name: 'c' });
    // Seen again with an owner: it comes back past the cursor, with the owner merged in.
    feed.add('s1', 'github', {
      id: 'service:a',
      kind: 'service',
      name: 'a',
      owner_team_id: 'team:opex',
    });
    const next = feed.read({ scanIds: ['s1'], since: first.cursor });
    expect(next.nodes.map(({ id }) => id)).toEqual(['service:c', 'service:a']);
    expect(next.nodes[1].owner_team_id).toBe('team:opex');
  });

  it('merges the same record found by several scans and sources into one node', () => {
    const feed = createScanFeed();
    feed.add('gh-scan', 'github', {
      id: 'team:opex',
      kind: 'team',
      name: 'opex',
      service_ids: ['service:autoops'],
    });
    feed.add('pd-scan', 'pagerduty', {
      id: 'team:opex',
      kind: 'team',
      name: 'Opex',
      service_ids: ['service:billing'],
    });
    feed.add('pd-scan', 'pagerduty', { id: 'service:billing', kind: 'service', name: 'billing' });

    const { nodes } = feed.read({ scanIds: ['gh-scan', 'pd-scan'] });

    expect(nodes).toHaveLength(2);
    expect(nodes[0]).toMatchObject({
      id: 'team:opex',
      source: 'github',
      sources: ['github', 'pagerduty'],
      scan_ids: ['gh-scan', 'pd-scan'],
      service_ids: ['service:autoops', 'service:billing'],
    });
  });

  it('keeps at most the cap of distinct nodes per scan and says so', () => {
    const feed = createScanFeed({ maxNodesPerScan: 3 });
    for (let i = 0; i < 5; i++) {
      feed.add('s1', 'rootly', { id: `incident:${i}`, kind: 'incident', name: `i${i}` });
    }
    // Updating one already kept is still allowed.
    feed.add('s1', 'rootly', { id: 'incident:0', kind: 'incident', name: 'i0' });

    const page = feed.read({ scanIds: ['s1'] });
    expect(page.nodes.map(({ id }) => id)).toEqual(['incident:1', 'incident:2', 'incident:0']);
    expect(page.truncated).toBe(true);
  });

  it('returns at most a page of nodes per call, the rest on the next', () => {
    const feed = createScanFeed();
    for (let i = 0; i < 250; i++) {
      feed.add('s1', 'github', { id: `service:${i}`, kind: 'service', name: `${i}` });
    }

    const first = feed.read({ scanIds: ['s1'] });
    expect(first.nodes).toHaveLength(100);
    expect(first.has_more).toBe(true);
    const second = feed.read({ scanIds: ['s1'], since: first.cursor });
    const third = feed.read({ scanIds: ['s1'], since: second.cursor });
    expect(second.nodes[0].id).toBe('service:100');
    expect(third.nodes).toHaveLength(50);
    expect(third.has_more).toBe(false);
  });

  it('drops a finished scan after the retention time, and knows nothing of other scans', () => {
    let time = 0;
    const feed = createScanFeed({ now: () => time, retentionMs: 1000 });
    feed.add('s1', 'github', { id: 'service:a', kind: 'service', name: 'a' });
    feed.finish('s1');

    time = 500;
    expect(feed.read({ scanIds: ['s1'] }).nodes).toHaveLength(1);
    expect(feed.read({ scanIds: ['unknown'] })).toMatchObject({ nodes: [], cursor: '0' });
    time = 2000;
    expect(feed.read({ scanIds: ['s1'] }).nodes).toEqual([]);
  });
});
