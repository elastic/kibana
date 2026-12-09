/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SCAN_FEED_MAX_NODES_PER_SCAN,
  type ScanFeedNode,
  type ScanFeedResponse,
  type ScanSource,
  type ScanState,
} from '@kbn/nightshift-investigations-plugin/common';
import {
  KNOWLEDGE_CLUSTER,
  UNOWNED_CLUSTER,
  type KnowledgeEdge,
  type KnowledgeGraph,
  type KnowledgeNode,
} from '../../../pages/knowledge/wiki/knowledge_graph';

/**
 * The live map of what a first scan finds. The server's feed lists nodes as scans add them; this
 * merges what several scans (GitHub, Rootly, PagerDuty at once) send into one picture, the same
 * team or service as one node whichever source found it. All pure, so it is tested without a page.
 */

/** A node as the map keeps it. */
export interface FeedNode extends ScanFeedNode {
  /** More than one source found it. */
  multi: boolean;
}

/** What the feed says about each scan it was asked about. */
export type FeedScan = ScanFeedResponse['scans'][number];

export interface FeedState {
  nodes: ReadonlyMap<string, FeedNode>;
  /** Pass back as `since`. */
  cursor?: string;
  scans: ReadonlyMap<string, FeedScan>;
  /** The map holds as many nodes as the feeds keep, and left some out, or a scan was cut short. */
  truncated: boolean;
}

export const emptyFeed = (): FeedState => ({
  nodes: new Map(),
  scans: new Map(),
  truncated: false,
});

/** The feed keeps this many nodes per scan, so the map never draws more than that for them. */
export const feedCap = (scanCount: number): number =>
  SCAN_FEED_MAX_NODES_PER_SCAN * Math.max(1, scanCount);

const union = <T>(first: readonly T[], second: readonly T[]): T[] => [
  ...new Set([...first, ...second]),
];

export interface MergeResult {
  state: FeedState;
  /** Node ids the map did not have before. */
  added: string[];
  /** Node ids a second (or later) source added: they pulse. */
  becameMulti: string[];
}

/**
 * Folds one feed response into the state. A node seen again keeps what it had and gains the new
 * sources, scans and links; one a second source adds is marked `multi`. Past the cap, new nodes
 * are left out and the state says it was cut short.
 */
export const mergeFeed = (state: FeedState, response: ScanFeedResponse): MergeResult => {
  const nodes = new Map(state.nodes);
  const added: string[] = [];
  const becameMulti: string[] = [];
  const cap = feedCap(Math.max(response.scans.length, state.scans.size));
  let truncated = state.truncated || response.truncated;

  for (const incoming of response.nodes) {
    const existing = nodes.get(incoming.id);
    if (!existing) {
      if (nodes.size >= cap) {
        truncated = true;
        continue;
      }
      nodes.set(incoming.id, { ...incoming, multi: incoming.sources.length > 1 });
      added.push(incoming.id);
      continue;
    }
    const sources = union(existing.sources, incoming.sources);
    const multi = sources.length > 1;
    if (multi && !existing.multi) {
      becameMulti.push(incoming.id);
    }
    nodes.set(incoming.id, {
      ...existing,
      sources,
      scan_ids: union(existing.scan_ids, incoming.scan_ids),
      owner_team_id: existing.owner_team_id ?? incoming.owner_team_id,
      service_ids: union(existing.service_ids ?? [], incoming.service_ids ?? []),
      team_ids: union(existing.team_ids ?? [], incoming.team_ids ?? []),
      multi,
    });
  }

  const scans = new Map(state.scans);
  for (const scan of response.scans) {
    scans.set(scan.scan_id, scan);
    truncated = truncated || scan.truncated;
  }
  return {
    state: { nodes, cursor: response.cursor, scans, truncated },
    added,
    becameMulti,
  };
};

/** A source's state across its scans: still scanning, failed, or done. */
export type SourceState = 'scanning' | 'failed' | 'done';

const FAILED_STATES: readonly ScanState[] = ['failed', 'interrupted'];

export interface SourceLegend {
  source: ScanSource;
  state: SourceState;
  teams: number;
  services: number;
}

export interface FeedSummary {
  sources: SourceLegend[];
  teams: number;
  /** Teams more than one source found. */
  teamsInSeveralSources: number;
  services: number;
  /** Services with no owner team. */
  needOwner: number;
  /** Scans still running. */
  scanning: number;
  /** Incidents the scans found (their own counts). */
  incidents: number;
  /** Wiki entries the scans wrote or refreshed (their own counts). */
  wikiEntries: number;
  /** Nodes the map draws. */
  mapNodes: number;
  /** What the scans found of the kinds the map draws (teams, services, incidents). */
  mapTotal: number;
  /** The feed's cap left found things off the map. */
  mapCapped: boolean;
}

/**
 * The numbers above the map. Totals come from the scans' own counts (the same as the cards say);
 * only "found in more than one source" is read off the nodes, and the map's own size is kept apart
 * so the panel can say when the cap left things off it.
 */
export const summarizeFeed = (state: FeedState): FeedSummary => {
  const bySource = new Map<ScanSource, SourceLegend>();
  let scanning = 0;
  let teamTotal = 0;
  let serviceTotal = 0;
  let needOwner = 0;
  let incidents = 0;
  let wikiEntries = 0;
  for (const scan of state.scans.values()) {
    teamTotal += scan.counts.teams;
    serviceTotal += scan.counts.services;
    needOwner += scan.counts.services_needing_owner;
    incidents += scan.counts.incidents;
    wikiEntries += scan.counts.wiki_pages ?? 0;
    if (scan.state === 'running') {
      scanning += 1;
    }
    const legend = bySource.get(scan.source) ?? {
      source: scan.source,
      state: 'done' as SourceState,
      teams: 0,
      services: 0,
    };
    legend.teams += scan.counts.teams;
    legend.services += scan.counts.services;
    legend.state =
      legend.state === 'scanning' || scan.state === 'running'
        ? 'scanning'
        : legend.state === 'failed' || FAILED_STATES.includes(scan.state)
          ? 'failed'
          : 'done';
    bySource.set(scan.source, legend);
  }
  const all = [...state.nodes.values()];
  const mapTotal = teamTotal + serviceTotal + incidents;
  const scanCount = Math.max(1, state.scans.size);
  return {
    sources: [...bySource.values()].sort((a, b) => a.source.localeCompare(b.source)),
    teams: teamTotal,
    teamsInSeveralSources: all.filter(({ kind, multi }) => kind === 'team' && multi).length,
    services: serviceTotal,
    needOwner,
    scanning,
    incidents,
    wikiEntries,
    mapNodes: all.length,
    mapTotal,
    mapCapped: mapTotal > all.length && (state.truncated || all.length >= feedCap(scanCount)),
  };
};

/** Source ids on every node, for the colours, in a stable order. */
export const sourcesOf = (state: FeedState): ScanSource[] => [
  ...new Set([
    ...[...state.scans.values()].map(({ source }) => source),
    ...[...state.nodes.values()].flatMap(({ sources }) => sources),
  ]),
];

const KIND_OF_FEED_NODE: Record<ScanFeedNode['kind'], KnowledgeNode['kind']> = {
  team: 'team',
  service: 'service',
  incident: 'alert',
  wiki_entry: 'topic',
};

/** The wiki's node id for an incident or entry feed id (`incident:<page id>`), so it opens the same flyout. */
export const entryIdOf = (feedId: string): string =>
  `page:${feedId.slice(feedId.indexOf(':') + 1)}`;

/**
 * The feed as the wiki map's graph: teams are hubs, a service sits in its owner's cluster (or with
 * the unowned), and incidents and entries attach to the services they concern. Capped, as the
 * state is.
 */
export const feedToGraph = (state: FeedState): KnowledgeGraph => {
  const feed = state.nodes;
  const byId = new Map<string, KnowledgeNode>();
  const clusterOf = (node: FeedNode): string => {
    if (node.kind === 'team') {
      return node.id;
    }
    if (node.kind === 'service') {
      return node.owner_team_id && feed.has(node.owner_team_id)
        ? node.owner_team_id
        : UNOWNED_CLUSTER;
    }
    // Incidents and entries sit with the first service they concern.
    const service = (node.service_ids ?? []).map((id) => feed.get(id)).find(Boolean);
    return service ? clusterOf(service) : KNOWLEDGE_CLUSTER;
  };
  for (const node of feed.values()) {
    const kind = KIND_OF_FEED_NODE[node.kind];
    byId.set(node.id, {
      id: node.id,
      kind,
      label: node.name,
      certainty: 'unconfirmed',
      cluster: clusterOf(node),
      investigations: 0,
      sources: node.sources,
      ...(node.kind === 'team' ? { teamSlug: node.id.slice('team:'.length) } : {}),
      ...(node.kind === 'service' ? { service: node.name } : {}),
    });
  }
  const edges = new Map<string, KnowledgeEdge>();
  const link = (source: string, target: string, kind: KnowledgeEdge['kind']) => {
    if (source === target || !byId.has(source) || !byId.has(target)) {
      return;
    }
    const id = `${source}->${target}`;
    if (!edges.has(id)) {
      edges.set(id, { id, source, target, kind, certainty: 'unconfirmed', direct: true });
    }
  };
  for (const node of feed.values()) {
    if (node.kind === 'service' && node.owner_team_id) {
      link(node.owner_team_id, node.id, 'owns');
    }
    if (node.kind === 'team') {
      for (const service of node.service_ids ?? []) {
        link(node.id, service, 'owns');
      }
    }
    if (node.kind === 'incident' || node.kind === 'wiki_entry') {
      for (const service of node.service_ids ?? []) {
        link(node.id, service, 'mentions');
      }
      for (const team of node.team_ids ?? []) {
        link(node.id, team, 'mentions');
      }
    }
  }
  const neighbours = new Map<string, Set<string>>();
  for (const edge of edges.values()) {
    for (const [from, to] of [
      [edge.source, edge.target],
      [edge.target, edge.source],
    ]) {
      neighbours.set(from, (neighbours.get(from) ?? new Set<string>()).add(to));
    }
  }
  return { nodes: [...byId.values()], edges: [...edges.values()], byId, neighbours };
};
