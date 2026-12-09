/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EMPTY_SCAN_COUNTS,
  SCAN_FEED_MAX_NODES_PER_SCAN,
  type ScanFeedNode,
  type ScanFeedResponse,
  type ScanState,
} from '@kbn/nightshift-investigations-plugin/common';
import {
  emptyFeed,
  entryIdOf,
  feedCap,
  feedToGraph,
  mergeFeed,
  sourcesOf,
  summarizeFeed,
} from './scan_feed';

const node = (
  partial: Partial<ScanFeedNode> & Pick<ScanFeedNode, 'id' | 'kind'>
): ScanFeedNode => ({
  name: partial.id.split(':')[1],
  source: 'github',
  sources: ['github'],
  scan_id: 'scan-gh',
  scan_ids: ['scan-gh'],
  ...partial,
});

const scanOf = (
  scan_id: string,
  source: 'github' | 'pagerduty' | 'rootly',
  state: ScanState = 'running',
  counts: Partial<typeof EMPTY_SCAN_COUNTS> = {}
) => ({
  scan_id,
  source,
  connector_id: `c-${source}`,
  state,
  counts: { ...EMPTY_SCAN_COUNTS, ...counts },
  truncated: false,
});

const response = (
  nodes: ScanFeedNode[],
  scans: ScanFeedResponse['scans'] = [scanOf('scan-gh', 'github')],
  extra: Partial<ScanFeedResponse> = {}
): ScanFeedResponse => ({
  nodes,
  cursor: '5',
  has_more: false,
  scans,
  truncated: false,
  ...extra,
});

describe('mergeFeed', () => {
  it('adds nodes, keeps the cursor and the scans', () => {
    const merged = mergeFeed(
      emptyFeed(),
      response([
        node({ id: 'team:sre', kind: 'team' }),
        node({ id: 'service:api', kind: 'service' }),
      ])
    );
    expect([...merged.state.nodes.keys()]).toEqual(['team:sre', 'service:api']);
    expect(merged.added).toEqual(['team:sre', 'service:api']);
    expect(merged.state.cursor).toBe('5');
    expect(merged.state.scans.get('scan-gh')?.state).toBe('running');
  });

  it('merges the same record from two sources into one node and flags the second source', () => {
    const first = mergeFeed(emptyFeed(), response([node({ id: 'team:sre', kind: 'team' })]));
    const second = mergeFeed(
      first.state,
      response(
        [
          node({
            id: 'team:sre',
            kind: 'team',
            source: 'pagerduty',
            sources: ['pagerduty'],
            scan_id: 'scan-pd',
            scan_ids: ['scan-pd'],
            service_ids: ['service:api'],
          }),
        ],
        [scanOf('scan-gh', 'github'), scanOf('scan-pd', 'pagerduty')]
      )
    );
    expect(second.state.nodes.size).toBe(1);
    const merged = second.state.nodes.get('team:sre')!;
    expect(merged.sources).toEqual(['github', 'pagerduty']);
    expect(merged.scan_ids).toEqual(['scan-gh', 'scan-pd']);
    expect(merged.service_ids).toEqual(['service:api']);
    expect(merged.multi).toBe(true);
    expect(second.added).toEqual([]);
    expect(second.becameMulti).toEqual(['team:sre']);
    // A third sighting by a source it already has does not pulse again.
    const again = mergeFeed(second.state, response([node({ id: 'team:sre', kind: 'team' })]));
    expect(again.becameMulti).toEqual([]);
  });

  it('does not change the state it was given', () => {
    const start = emptyFeed();
    mergeFeed(start, response([node({ id: 'team:a', kind: 'team' })]));
    expect(start.nodes.size).toBe(0);
  });

  it('stops adding at the feed caps and says it was cut short', () => {
    expect(feedCap(1)).toBe(SCAN_FEED_MAX_NODES_PER_SCAN);
    expect(feedCap(3)).toBe(SCAN_FEED_MAX_NODES_PER_SCAN * 3);
    expect(feedCap(0)).toBe(SCAN_FEED_MAX_NODES_PER_SCAN);
    const many = Array.from({ length: SCAN_FEED_MAX_NODES_PER_SCAN + 20 }, (_, index) =>
      node({ id: `service:s${index}`, kind: 'service' })
    );
    const merged = mergeFeed(emptyFeed(), response(many));
    expect(merged.state.nodes.size).toBe(SCAN_FEED_MAX_NODES_PER_SCAN);
    expect(merged.state.truncated).toBe(true);
    // A node the map already has still merges at the cap.
    const again = mergeFeed(
      merged.state,
      response([node({ id: 'service:s0', kind: 'service', sources: ['rootly'] })])
    );
    expect(again.state.nodes.get('service:s0')?.sources).toEqual(['github', 'rootly']);
  });

  it('is truncated when the server says so or a scan was cut short', () => {
    expect(
      mergeFeed(emptyFeed(), response([], undefined, { truncated: true })).state.truncated
    ).toBe(true);
    const cut = response([], [{ ...scanOf('scan-gh', 'github'), truncated: true }]);
    expect(mergeFeed(emptyFeed(), cut).state.truncated).toBe(true);
  });
});

describe('summarizeFeed', () => {
  const state = mergeFeed(
    mergeFeed(
      emptyFeed(),
      response(
        [
          node({ id: 'team:sre', kind: 'team' }),
          node({ id: 'team:cloud', kind: 'team' }),
          node({ id: 'service:api', kind: 'service', owner_team_id: 'team:sre' }),
          node({ id: 'service:db', kind: 'service' }),
        ],
        [
          scanOf('scan-gh', 'github', 'running', { teams: 2, services: 2 }),
          scanOf('scan-pd', 'pagerduty', 'done', { teams: 1, services: 0 }),
          scanOf('scan-rt', 'rootly', 'failed', { services: 5 }),
        ]
      )
    ).state,
    response(
      [node({ id: 'team:sre', kind: 'team', sources: ['pagerduty'] })],
      [
        scanOf('scan-gh', 'github', 'running', { teams: 2, services: 2 }),
        scanOf('scan-pd', 'pagerduty', 'done', { teams: 1, services: 0 }),
        scanOf('scan-rt', 'rootly', 'failed', { services: 5 }),
      ]
    )
  ).state;

  it('counts sources, teams (and those more than one source found), services and the unowned', () => {
    const summary = summarizeFeed(state);
    expect(summary.sources.map(({ source }) => source)).toEqual(['github', 'pagerduty', 'rootly']);
    // Totals are the scans' own counts, not the nodes drawn.
    expect(summary.teams).toBe(3);
    expect(summary.teamsInSeveralSources).toBe(1);
    expect(summary.services).toBe(7);
    expect(summary.needOwner).toBe(0);
    expect(summary.mapNodes).toBe(4);
    expect(summary.mapCapped).toBe(false);
    expect(summary.scanning).toBe(1);
  });

  it('adds up the scans own owner and incident counts', () => {
    const counted = mergeFeed(
      emptyFeed(),
      response(
        [],
        [
          scanOf('scan-pd', 'pagerduty', 'running', {
            teams: 141,
            services: 519,
            services_needing_owner: 12,
            incidents: 3,
          }),
        ]
      )
    ).state;
    expect(summarizeFeed(counted)).toMatchObject({
      teams: 141,
      services: 519,
      needOwner: 12,
      incidents: 3,
      mapTotal: 663,
    });
  });

  it('says the map is capped only when found things are left off it', () => {
    const cap = feedCap(1);
    const nodes = Array.from({ length: cap }, (_, i) =>
      node({ id: `service:s${i}`, kind: 'service' })
    );
    const full = mergeFeed(
      emptyFeed(),
      response(nodes, [scanOf('scan-pd', 'pagerduty', 'running', { services: 660 })])
    ).state;
    expect(summarizeFeed(full)).toMatchObject({ mapNodes: cap, mapTotal: 660, mapCapped: true });
    const all = mergeFeed(
      emptyFeed(),
      response(nodes, [scanOf('scan-pd', 'pagerduty', 'running', { services: cap })])
    ).state;
    expect(summarizeFeed(all).mapCapped).toBe(false);
  });

  it('gives each source its state and the counts its scans saved', () => {
    const [github, pagerduty, rootly] = summarizeFeed(state).sources;
    expect(github).toMatchObject({ state: 'scanning', teams: 2, services: 2 });
    expect(pagerduty).toMatchObject({ state: 'done', teams: 1 });
    expect(rootly).toMatchObject({ state: 'failed', services: 5 });
    expect(sourcesOf(state).sort()).toEqual(['github', 'pagerduty', 'rootly']);
  });
});

describe('feedToGraph', () => {
  const state = mergeFeed(
    emptyFeed(),
    response([
      node({ id: 'team:sre', kind: 'team', name: 'SRE', service_ids: ['service:api'] }),
      node({ id: 'service:api', kind: 'service', name: 'api', owner_team_id: 'team:sre' }),
      node({ id: 'service:db', kind: 'service', name: 'db' }),
      node({
        id: 'incident:i1',
        kind: 'incident',
        name: 'Outage',
        service_ids: ['service:api'],
        source: 'rootly',
        sources: ['rootly'],
      }),
    ])
  ).state;

  it('makes teams hubs with their services in the cluster, the unowned apart, incidents with a service', () => {
    const graph = feedToGraph(state);
    expect(graph.byId.get('team:sre')).toMatchObject({
      kind: 'team',
      cluster: 'team:sre',
      teamSlug: 'sre',
    });
    expect(graph.byId.get('service:api')).toMatchObject({ kind: 'service', cluster: 'team:sre' });
    expect(graph.byId.get('service:db')?.cluster).toBe('unowned');
    expect(graph.byId.get('incident:i1')).toMatchObject({ kind: 'alert', cluster: 'team:sre' });
    expect(graph.edges.map(({ id }) => id).sort()).toEqual([
      'incident:i1->service:api',
      'team:sre->service:api',
    ]);
    expect([...(graph.neighbours.get('service:api') ?? [])].sort()).toEqual([
      'incident:i1',
      'team:sre',
    ]);
  });

  it('opens an incident as the wiki entry of its page', () => {
    expect(entryIdOf('incident:abc')).toBe('page:abc');
    expect(entryIdOf('wiki:xyz')).toBe('page:xyz');
  });
});
