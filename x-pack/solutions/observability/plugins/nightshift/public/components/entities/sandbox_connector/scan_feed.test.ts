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
  kindOfFeedNode,
  normalizeEntityName,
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
    // Totals are what is drawn, never the scans' own (larger) counts.
    expect(summary.teams).toBe(2);
    expect(summary.teamsInSeveralSources).toBe(1);
    expect(summary.services).toBe(2);
    expect(summary.needOwner).toBe(1);
    expect(summary.mapNodes).toBe(4);
    expect(summary.mapCapped).toBe(false);
    expect(summary.scanning).toBe(1);
  });

  it('shows no counts while the scans have counted things the feed has not delivered', () => {
    const counted = mergeFeed(
      emptyFeed(),
      response(
        [],
        [
          scanOf('scan-gh', 'github', 'running', {
            teams: 141,
            services: 300,
            services_needing_owner: 12,
            incidents: 3,
          }),
        ]
      )
    ).state;
    expect(summarizeFeed(counted)).toMatchObject({
      teams: 0,
      services: 0,
      needOwner: 0,
      incidents: 0,
      mapNodes: 0,
      mapTotal: 444,
    });
    expect(summarizeFeed(counted).sources[0]).toMatchObject({ teams: 0, services: 0 });
  });

  it('counts what is drawn as nodes arrive', () => {
    const scans = [scanOf('scan-gh', 'github', 'running', { services: 300 })];
    const first = mergeFeed(
      emptyFeed(),
      response([node({ id: 'service:a', kind: 'service' })], scans)
    );
    expect(summarizeFeed(first.state).services).toBe(1);
    const second = mergeFeed(
      first.state,
      response([node({ id: 'service:b', kind: 'service' })], scans)
    );
    expect(summarizeFeed(second.state).services).toBe(2);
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

  it('gives each source its state and what it put on the map', () => {
    const [github, pagerduty, rootly] = summarizeFeed(state).sources;
    expect(github).toMatchObject({ state: 'scanning', teams: 2, services: 2 });
    expect(pagerduty).toMatchObject({ state: 'done', teams: 1 });
    expect(rootly).toMatchObject({ state: 'failed', services: 0 });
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
    expect(graph.byId.get('incident:i1')).toMatchObject({
      kind: 'postmortem',
      cluster: 'team:sre',
    });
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

describe('one item, however many sources found it', () => {
  it('normalises names the way two sources may spell them', () => {
    expect(normalizeEntityName('Cloud')).toBe('cloud');
    expect(normalizeEntityName(' cloud ')).toBe('cloud');
    expect(normalizeEntityName('Platform Billing')).toBe(normalizeEntityName('platform-billing'));
    expect(normalizeEntityName('prod-checkout-api')).toBe('checkout-api');
    expect(normalizeEntityName('checkout-api (prod)')).toBe('checkout-api');
    expect(normalizeEntityName('stg-checkout_api')).toBe('checkout-api');
  });

  it('merges "Cloud" from PagerDuty and "cloud" from Rootly into one team with both sources', () => {
    const state = mergeFeed(
      emptyFeed(),
      response([
        node({
          id: 'team:pd-cloud',
          kind: 'team',
          name: 'Cloud',
          source: 'pagerduty',
          sources: ['pagerduty'],
        }),
        node({
          id: 'team:rootly-cloud',
          kind: 'team',
          name: 'cloud',
          source: 'rootly',
          sources: ['rootly'],
        }),
        node({
          id: 'service:gw',
          kind: 'service',
          name: 'gateway',
          owner_team_id: 'team:rootly-cloud',
          source: 'rootly',
          sources: ['rootly'],
        }),
        node({ id: 'service:gw-gh', kind: 'service', name: 'Gateway', sources: ['github'] }),
      ])
    ).state;
    const graph = feedToGraph(state);
    const teams = graph.nodes.filter((n) => n.kind === 'team');
    expect(teams).toHaveLength(1);
    expect(teams[0].sources).toEqual(['pagerduty', 'rootly']);
    expect(graph.canonical.get('team:rootly-cloud')).toBe('team:pd-cloud');
    // The service owned through the second spelling sits with the one team, found by both sources.
    const services = graph.nodes.filter((n) => n.kind === 'service');
    expect(services).toHaveLength(1);
    expect(services[0]).toMatchObject({ cluster: 'team:pd-cloud', sources: ['rootly', 'github'] });
  });

  it('puts a service a team lists with that team, even when the service names no owner', () => {
    const graph = feedToGraph(
      mergeFeed(
        emptyFeed(),
        response([
          node({ id: 'team:a', kind: 'team', name: 'A', service_ids: ['service:x'] }),
          node({ id: 'service:x', kind: 'service', name: 'x' }),
        ])
      ).state
    );
    expect(graph.byId.get('service:x')?.cluster).toBe('team:a');
  });
});

describe('wiki pages as their own type', () => {
  it('draws a page as its type, and older feeds as a postmortem or a topic', () => {
    expect(kindOfFeedNode({ kind: 'wiki_entry', entity_type: 'runbook' })).toBe('runbook');
    expect(kindOfFeedNode({ kind: 'incident', entity_type: 'postmortem' })).toBe('postmortem');
    expect(kindOfFeedNode({ kind: 'incident' })).toBe('postmortem');
    expect(kindOfFeedNode({ kind: 'wiki_entry' })).toBe('topic');
    expect(kindOfFeedNode({ kind: 'team' })).toBe('team');
  });

  it('folds a page about a team or a service into that record rather than drawing another node', () => {
    const graph = feedToGraph(
      mergeFeed(
        emptyFeed(),
        response([
          node({ id: 'team:sre', kind: 'team', name: 'SRE' }),
          node({ id: 'wiki:p1', kind: 'wiki_entry', name: 'SRE', entity_type: 'team' }),
          node({ id: 'wiki:p2', kind: 'wiki_entry', name: 'Restart', entity_type: 'runbook' }),
        ])
      ).state
    );
    expect(graph.nodes.map((n) => [n.id, n.kind])).toEqual([
      ['team:sre', 'team'],
      ['wiki:p2', 'runbook'],
    ]);
  });
});
