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
  nameKey,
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
  // What is drawn: counts never run ahead of the nodes the feed has delivered. A scan's own counts
  // can lead the feed (a GitHub scan counts the repositories it lists before it writes them).
  const graph = feedToGraph(state);
  const drawn = (kind: string, source?: ScanSource) =>
    graph.nodes.filter(
      (node) => node.kind === kind && (source === undefined || node.sources?.includes(source))
    ).length;
  const bySource = new Map<ScanSource, SourceLegend>();
  let scanning = 0;
  let teamTotal = 0;
  let serviceTotal = 0;
  let incidentTotal = 0;
  for (const scan of state.scans.values()) {
    teamTotal += scan.counts.teams;
    serviceTotal += scan.counts.services;
    incidentTotal += scan.counts.incidents;
    if (scan.state === 'running') {
      scanning += 1;
    }
    const legend = bySource.get(scan.source) ?? {
      source: scan.source,
      state: 'done' as SourceState,
      teams: 0,
      services: 0,
    };
    legend.state =
      legend.state === 'scanning' || scan.state === 'running'
        ? 'scanning'
        : legend.state === 'failed' || FAILED_STATES.includes(scan.state)
          ? 'failed'
          : 'done';
    bySource.set(scan.source, legend);
  }
  for (const legend of bySource.values()) {
    legend.teams = drawn('team', legend.source);
    legend.services = drawn('service', legend.source);
  }
  const all = [...state.nodes.values()];
  const teams = drawn('team');
  const services = drawn('service');
  const incidents = drawn('postmortem');
  const mapTotal = teamTotal + serviceTotal + incidentTotal;
  const scanCount = Math.max(1, state.scans.size);
  return {
    sources: [...bySource.values()].sort((a, b) => a.source.localeCompare(b.source)),
    teams,
    teamsInSeveralSources: all.filter(({ kind, multi }) => kind === 'team' && multi).length,
    services,
    needOwner: graph.nodes.filter(
      (node) => node.kind === 'service' && node.cluster === UNOWNED_CLUSTER
    ).length,
    scanning,
    incidents,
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

/**
 * What a feed node is drawn as: a team, a service, or a wiki page as its own type (runbook,
 * postmortem, alert...). Older feeds without the page's type: an incident is a postmortem, any
 * other entry a topic.
 */
export const kindOfFeedNode = (
  node: Pick<ScanFeedNode, 'kind' | 'entity_type'>
): KnowledgeNode['kind'] =>
  node.kind === 'team' || node.kind === 'service'
    ? node.kind
    : (node.entity_type ?? (node.kind === 'incident' ? 'postmortem' : 'topic'));

/** A wiki page about a team or a service adds to that record; it is not another thing found. */
const isRecordPage = (node: ScanFeedNode) =>
  (node.kind === 'incident' || node.kind === 'wiki_entry') &&
  (node.entity_type === 'team' || node.entity_type === 'service');

/** The wiki's node id for an incident or entry feed id (`incident:<page id>`), so it opens the same flyout. */
export const entryIdOf = (feedId: string): string =>
  `page:${feedId.slice(feedId.indexOf(':') + 1)}`;

/**
 * The name two sources' records of one team or service share: lower-case, punctuation and spaces
 * folded, and an environment prefix or suffix (prod-, stg-, qa-, " (prod)") dropped, so "Cloud"
 * from PagerDuty and "cloud" from Rootly are one team.
 */
export const normalizeEntityName = (name: string): string =>
  nameKey(name ?? '')
    .replace(/^(prod|production|stg|staging|stage|qa|dev|test)-+/, '')
    .replace(/-+(prod|production|stg|staging|stage|qa|dev|test)$/, '');

/** The feed's graph, plus which feed ids were folded into which node. */
export interface FeedGraph extends KnowledgeGraph {
  /** Feed id to the id of the node it is drawn as (itself, or the record it was merged into). */
  canonical: Map<string, string>;
}

/**
 * The feed as the wiki map's graph: teams are hubs, a service sits in its owner's cluster (or with
 * the unowned), and incidents and entries attach to the services they concern. The same team or
 * service found by several sources, under ids or spellings that differ, is one node carrying every
 * source that found it. Capped, as the state is.
 */
export const feedToGraph = (state: FeedState): FeedGraph => {
  const feed = state.nodes;
  // One node per team or service name, whichever source found it first giving the id.
  const canonical = new Map<string, string>();
  const byKey = new Map<string, string>();
  const merged = new Map<string, FeedNode>();
  for (const node of feed.values()) {
    if (isRecordPage(node)) {
      continue;
    }
    const key =
      node.kind === 'team' || node.kind === 'service'
        ? `${node.kind}:${normalizeEntityName(node.name)}`
        : undefined;
    const first = key && normalizeEntityName(node.name) ? byKey.get(key) : undefined;
    if (!first) {
      if (key) {
        byKey.set(key, node.id);
      }
      canonical.set(node.id, node.id);
      merged.set(node.id, node);
      continue;
    }
    canonical.set(node.id, first);
    const into = merged.get(first)!;
    const sources = [...new Set([...into.sources, ...node.sources])];
    merged.set(first, {
      ...into,
      sources,
      scan_ids: [...new Set([...into.scan_ids, ...node.scan_ids])],
      owner_team_id: into.owner_team_id ?? node.owner_team_id,
      service_ids: [...new Set([...(into.service_ids ?? []), ...(node.service_ids ?? [])])],
      team_ids: [...new Set([...(into.team_ids ?? []), ...(node.team_ids ?? [])])],
      multi: sources.length > 1,
    });
  }
  const canon = (id: string | undefined) => (id ? canonical.get(id) : undefined);
  // A team can name its services instead of the service naming its team.
  const ownerOf = new Map<string, string>();
  for (const node of merged.values()) {
    if (node.kind === 'team') {
      for (const service of node.service_ids ?? []) {
        const id = canon(service);
        if (id && !ownerOf.has(id)) {
          ownerOf.set(id, node.id);
        }
      }
    }
  }
  const ownerTeam = (node: FeedNode): string | undefined => {
    const owner = canon(node.owner_team_id) ?? ownerOf.get(node.id);
    return owner && merged.get(owner)?.kind === 'team' ? owner : undefined;
  };
  const byId = new Map<string, KnowledgeNode>();
  const clusterOf = (node: FeedNode): string => {
    if (node.kind === 'team') {
      return node.id;
    }
    if (node.kind === 'service') {
      return ownerTeam(node) ?? UNOWNED_CLUSTER;
    }
    // Incidents and entries sit with the first service they concern.
    const service = (node.service_ids ?? []).map((id) => merged.get(canon(id) ?? '')).find(Boolean);
    return service ? clusterOf(service) : KNOWLEDGE_CLUSTER;
  };
  for (const node of merged.values()) {
    const kind = kindOfFeedNode(node);
    byId.set(node.id, {
      id: node.id,
      kind,
      label: node.name ?? node.id,
      certainty: 'unconfirmed',
      cluster: clusterOf(node),
      investigations: 0,
      sources: node.sources,
      ...(node.kind === 'team' ? { teamSlug: node.id.slice('team:'.length) } : {}),
      ...(node.kind === 'service' ? { service: node.name } : {}),
    });
  }
  const edges = new Map<string, KnowledgeEdge>();
  const link = (from: string | undefined, to: string | undefined, kind: KnowledgeEdge['kind']) => {
    const source = canon(from);
    const target = canon(to);
    if (!source || !target || source === target || !byId.has(source) || !byId.has(target)) {
      return;
    }
    const id = `${source}->${target}`;
    if (!edges.has(id)) {
      edges.set(id, { id, source, target, kind, certainty: 'unconfirmed', direct: true });
    }
  };
  for (const node of merged.values()) {
    if (node.kind === 'service') {
      link(ownerTeam(node), node.id, 'owns');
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
  return {
    nodes: [...byId.values()],
    edges: [...edges.values()],
    byId,
    neighbours,
    canonical,
  };
};
