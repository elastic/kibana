/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  LearnedIn,
  LearnedInChange,
  ServiceRecord,
  Team,
} from '@kbn/nightshift-investigations-plugin/common';
import { normalizeEvidenceSource } from '@kbn/nightshift-investigations-plugin/common';
import {
  serviceConnectors,
  serviceSources,
  serviceState,
  teamConnectors,
  teamSources,
  teamState,
  type KnownState,
} from '../../ownership/ownership_model';
import type { DecisionTreeSummary } from '../decision_trees/types';
import type { MemorySummary } from '../memory/types';
import type { WikiEntityType, WikiEvidence, WikiPageSummary } from './types';
import { mergeChanges } from './learned_in';

/**
 * Teams and services are nodes even without a wiki page. Wiki pages bring their own entity type;
 * memory pages and decision trees, which live in their own stores, are two more kinds.
 */
export type KnowledgeNodeKind = WikiEntityType | 'memory' | 'decision_tree';

/** Memories carry no status of their own: they were learned, and nobody has had to confirm them. */
export type Certainty = 'confirmed' | 'unconfirmed' | 'learned';

export interface KnowledgeNode {
  id: string;
  kind: KnowledgeNodeKind;
  label: string;
  certainty: Certainty;
  /** The cluster the node is drawn in: its owning team, `unowned` or `knowledge`. */
  cluster: string;
  pageId?: string;
  memoryId?: string;
  /** The symptom a decision tree is filed under. */
  treeSymptom?: string;
  teamSlug?: string;
  service?: string;
  /**
   * Whether the Teams / Services records know it: accepted, only suggested, or no record (the wiki
   * wrote about it, or the data shows it, but nobody added it). Only set on teams and services.
   */
  record?: 'accepted' | 'suggested' | 'none';
  /**
   * Confirmed, known (seen in data) or suggested, as the Teams and Services lists work it out.
   * Only teams and services with an ownership record have one.
   */
  state?: KnownState;
  /** A short excerpt, shown in the details panel and searched. */
  description?: string;
  /** Everything searchable about the node beyond its label and excerpt. */
  searchText?: string;
  /**
   * System brands the entry was read from (`github`, `pagerduty`, `elasticsearch`…).
   * Connector instances live on `connectors`.
   */
  sources?: string[];
  /**
   * Sandbox connector ids (or names) that contributed — for the wiki Connector filter / Group by.
   */
  connectors?: string[];
  /** What was read to write the entry, each with a link to it in that system when recorded. */
  evidence?: WikiEvidence[];
  /** Ids of the investigations that found this entry, newest evidence first. */
  foundIn?: string[];
  /** The Nightshift work that last created or changed it (Learned in); none when a person added it. */
  learnedIn?: LearnedIn;
  /** Every run that created or changed it, newest last, each marked created or updated. */
  learnedInChanges?: LearnedInChange[];
  /** Memory tags, without the store's own `memory` tag. */
  tags?: string[];
  /** People who said a wiki page is correct, newest last. */
  confirmedBy?: Array<{ user: string; at: string }>;
  /** Later runs that confirmed a wiki page. */
  corroborations?: number;
  /** The memory store's own scores, in [0, 1]. */
  memoryConfidence?: number;
  memoryUsefulness?: number;
  /** Investigations that concern the service; drives node size. */
  investigations: number;
  updatedAt?: string;
  /** Where the fact came from, e.g. PagerDuty, when nobody confirmed it. */
  source?: string;
  conversationId?: string;
}

export type KnowledgeEdgeKind = 'owns' | 'mentions';

export interface KnowledgeEdge {
  id: string;
  source: string;
  target: string;
  kind: KnowledgeEdgeKind;
  certainty: Certainty;
  /** Ownership, or a name that appears in the entry's title; a name only in its text is weaker. */
  direct: boolean;
}

export interface KnowledgeGraph {
  nodes: KnowledgeNode[];
  edges: KnowledgeEdge[];
  byId: Map<string, KnowledgeNode>;
  neighbours: Map<string, Set<string>>;
}

export const UNOWNED_CLUSTER = 'unowned';
export const KNOWLEDGE_CLUSTER = 'knowledge';

/** Matches service names however they are written: "Ingress Proxy", "ingress-proxy". */
export const nameKey = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export const teamNodeId = (slug: string) => `team:${slug}`;
export const serviceNodeId = (service: string) => `service:${nameKey(service)}`;
export const pageNodeId = (pageId: string) => `page:${pageId}`;
export const memoryNodeId = (memoryId: string) => `memory:${memoryId}`;
export const treeNodeId = (symptom: string) => `tree:${symptom}`;

const SERVICE_PAGE_PREFIX = 'wiki_service_';
const TEAM_PAGE_PREFIX = 'wiki_team_';

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Shorter names ("api", "db") would match half the wiki. */
const MIN_MENTION_LENGTH = 4;
/** A long memory naming dozens of services is about none of them in particular. */
const MAX_MENTIONS = 6;
const EXCERPT_LENGTH = 240;
const SEARCH_TEXT_LENGTH = 4000;

/** "Ingress-Proxy", "ingress proxy" and "ingress_proxy" all become "ingress proxy". */
const words = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const excerptOf = (text: string | undefined): string | undefined => {
  const clean = text?.replace(/\s+/g, ' ').trim();
  if (!clean) {
    return undefined;
  }
  return clean.length > EXCERPT_LENGTH ? `${clean.slice(0, EXCERPT_LENGTH - 1)}…` : clean;
};

/** Learned in from a stored record or page; a record a person added has none. */
const learnedInOf = (entry: {
  learned_in?: LearnedIn;
  learned_in_changes?: LearnedInChange[];
}): Pick<KnowledgeNode, 'learnedIn' | 'learnedInChanges'> => ({
  ...(entry.learned_in ? { learnedIn: entry.learned_in } : {}),
  ...(entry.learned_in_changes?.length ? { learnedInChanges: entry.learned_in_changes } : {}),
});

/** Adds a record's runs to a node that already has some (a service owned by several teams). */
const addLearnedIn = (
  node: KnowledgeNode,
  entry: { learned_in?: LearnedIn; learned_in_changes?: LearnedInChange[] }
) => {
  const added = learnedInOf(entry);
  if (added.learnedIn && (!node.learnedIn || added.learnedIn.at > node.learnedIn.at)) {
    node.learnedIn = added.learnedIn;
  }
  if (added.learnedInChanges) {
    node.learnedInChanges = mergeChanges(node.learnedInChanges, added.learnedInChanges);
  }
};

const uniqueIds = (ids: Array<string | undefined>): string[] | undefined => {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  return unique.length > 0 ? unique : undefined;
};

/** Reads `sources` where a store has started to send it; older documents have none. */
const sourcesOf = (entry: object): string[] | undefined => {
  const sources = (entry as { sources?: unknown }).sources;
  return Array.isArray(sources) && sources.length > 0
    ? sources.filter((source): source is string => typeof source === 'string')
    : undefined;
};

/** Wiki page `sources` are connector ids; brand ids among them (rare) become Source brands. */
const splitPageProvenance = (entry: object) => {
  const raw = sourcesOf(entry) ?? [];
  const brands = [
    ...new Set(raw.map((value) => normalizeEvidenceSource(value)).filter(Boolean) as string[]),
  ];
  return {
    connectors: raw.length > 0 ? raw : undefined,
    sources: brands.length > 0 ? brands : undefined,
  };
};

const mergeList = (node: KnowledgeNode, key: 'sources' | 'connectors', next: string[]) => {
  if (next.length === 0) {
    return;
  }
  node[key] = [...new Set([...(node[key] ?? []), ...next])];
};

/** Reads `evidence` where a store sends it; entries without a usable source are ignored. */
const evidenceOf = (entry: object): WikiEvidence[] | undefined => {
  const evidence = (entry as { evidence?: unknown }).evidence;
  const valid = (Array.isArray(evidence) ? evidence : []).filter(
    (item): item is WikiEvidence =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as WikiEvidence).source === 'string' &&
      (item as WikiEvidence).source.length > 0
  );
  return valid.length > 0 ? valid : undefined;
};

export const buildKnowledgeGraph = ({
  pages,
  teams,
  serviceCounts,
  memories = [],
  trees = [],
  services = [],
}: {
  pages: WikiPageSummary[];
  teams: Team[];
  serviceCounts: Array<{ service: string; count: number }>;
  /** The service records, for "seen in data"; without them a service is confirmed or suggested. */
  services?: ServiceRecord[];
  memories?: MemorySummary[];
  trees?: DecisionTreeSummary[];
}): KnowledgeGraph => {
  const byId = new Map<string, KnowledgeNode>();
  const edges = new Map<string, KnowledgeEdge>();
  const livePages = pages.filter((page) => page.status !== 'archived');
  const counts = new Map(serviceCounts.map(({ service, count }) => [nameKey(service), count]));

  const addEdge = (
    source: string,
    target: string,
    kind: KnowledgeEdgeKind,
    certainty: Certainty,
    direct = true
  ) => {
    if (source === target || !byId.has(source) || !byId.has(target)) {
      return;
    }
    const id = `${source}->${target}`;
    const existing = edges.get(id);
    if (!existing || (existing.certainty !== 'confirmed' && certainty === 'confirmed')) {
      edges.set(id, { id, source, target, kind, certainty, direct: direct || !!existing?.direct });
    }
  };

  const ensureService = (name: string): KnowledgeNode => {
    const id = serviceNodeId(name);
    let node = byId.get(id);
    if (!node) {
      node = {
        id,
        kind: 'service',
        label: name,
        certainty: 'unconfirmed',
        cluster: UNOWNED_CLUSTER,
        service: name,
        record: 'none',
        investigations: counts.get(nameKey(name)) ?? 0,
      };
      byId.set(id, node);
    }
    return node;
  };

  for (const team of teams) {
    byId.set(teamNodeId(team.slug), {
      id: teamNodeId(team.slug),
      kind: 'team',
      label: team.name,
      certainty: team.status === 'confirmed' ? 'confirmed' : 'unconfirmed',
      cluster: teamNodeId(team.slug),
      teamSlug: team.slug,
      record: team.status === 'confirmed' ? 'accepted' : 'suggested',
      investigations: 0,
      source: team.source,
      ...learnedInOf(team),
    });
  }

  // A service sits in the cluster of the team that owns it: confirmed owners win over suggested ones.
  for (const confirmedFirst of [true, false]) {
    for (const team of teams) {
      for (const owned of team.services) {
        const confirmed = owned.status === 'confirmed';
        if (confirmed !== confirmedFirst) {
          continue;
        }
        const node = ensureService(owned.name);
        addLearnedIn(node, owned);
        if (confirmed) {
          node.certainty = 'confirmed';
          node.record = 'accepted';
        } else if (node.record === 'none') {
          node.record = 'suggested';
        }
        if (node.cluster === UNOWNED_CLUSTER) {
          node.cluster = teamNodeId(team.slug);
          node.source = node.source ?? owned.source;
        }
        addEdge(teamNodeId(team.slug), node.id, 'owns', confirmed ? 'confirmed' : 'unconfirmed');
      }
    }
  }

  for (const { service } of serviceCounts) {
    ensureService(service);
  }

  // A service we have seen is on the Wiki, owner or not: every record that is not dismissed.
  for (const record of services) {
    if (record.no_record) {
      continue;
    }
    const state = serviceState(record);
    if (state === 'dismissed') {
      continue;
    }
    const node = ensureService(record.name);
    if (state === 'confirmed') {
      node.certainty = 'confirmed';
      node.record = 'accepted';
    } else if (node.record === 'none') {
      node.record = 'suggested';
    }
  }

  for (const page of livePages) {
    const established = page.status === 'established';
    const provenance = splitPageProvenance(page);
    const pageFacts = {
      pageId: page.id,
      foundIn: uniqueIds([page.conversation_id, ...(page.authored_by ?? [])]),
      corroborations: page.corroborations,
      sources: provenance.sources,
      connectors: provenance.connectors,
      evidence: evidenceOf(page),
      confirmedBy: page.confirmed_by?.length ? page.confirmed_by : undefined,
      description: page.description,
      updatedAt: page.updated_at,
      conversationId: page.conversation_id ?? page.authored_by?.[0],
    };
    const pageLearnedIn = learnedInOf(page);
    if (page.entity_type === 'team') {
      const slug = page.id.startsWith(TEAM_PAGE_PREFIX)
        ? page.id.slice(TEAM_PAGE_PREFIX.length)
        : nameKey(page.title);
      const id = teamNodeId(slug);
      const node = byId.get(id) ?? {
        id,
        kind: 'team' as const,
        label: page.title,
        certainty: 'unconfirmed' as const,
        cluster: id,
        teamSlug: slug,
        record: 'none' as const,
        investigations: 0,
      };
      const merged = {
        ...node,
        ...pageFacts,
        certainty: established ? 'confirmed' : node.certainty,
      };
      byId.set(id, merged);
      addLearnedIn(merged, page);
      continue;
    }
    if (page.entity_type === 'service') {
      const slug = page.id.startsWith(SERVICE_PAGE_PREFIX)
        ? page.id.slice(SERVICE_PAGE_PREFIX.length)
        : nameKey(page.title);
      // The page title is often the friendlier name; match on either.
      const node = byId.get(serviceNodeId(slug)) ?? ensureService(page.title);
      Object.assign(node, pageFacts);
      addLearnedIn(node, page);
      if (established) {
        node.certainty = 'confirmed';
      }
      continue;
    }
    byId.set(pageNodeId(page.id), {
      id: pageNodeId(page.id),
      kind: page.entity_type,
      label: page.title,
      certainty: established ? 'confirmed' : 'unconfirmed',
      cluster: KNOWLEDGE_CLUSTER,
      investigations: 0,
      ...pageFacts,
      ...pageLearnedIn,
    });
  }

  // Memory pages and decision trees come from their own stores. `matchText` is what links them to
  // the teams and services they name; it is longer than anything shown.
  const matchTexts = new Map<string, string>();
  for (const memory of memories) {
    if (memory.archived) {
      continue;
    }
    const id = memoryNodeId(memory.id);
    const memoryProvenance = splitPageProvenance(memory);
    byId.set(id, {
      id,
      kind: 'memory',
      label: memory.title,
      certainty: 'learned',
      cluster: KNOWLEDGE_CLUSTER,
      memoryId: memory.id,
      foundIn: uniqueIds([memory.conversation_id]),
      sources: memoryProvenance.sources,
      connectors: memoryProvenance.connectors,
      tags: (memory.tags ?? []).filter((tag) => tag !== 'memory'),
      memoryConfidence: memory.confidence,
      memoryUsefulness: memory.usefulness,
      description: excerptOf(memory.context),
      searchText: `${memory.context ?? ''} ${(memory.tags ?? []).join(' ')}`
        .toLowerCase()
        .slice(0, SEARCH_TEXT_LENGTH),
      investigations: 0,
      updatedAt: memory.updated_at,
      conversationId: memory.conversation_id,
    });
    matchTexts.set(id, `${memory.title} ${memory.context ?? ''}`);
  }
  for (const tree of trees) {
    if (tree.status === 'archived') {
      continue;
    }
    const id = treeNodeId(tree.symptom);
    byId.set(id, {
      id,
      kind: 'decision_tree',
      label: tree.title,
      certainty: tree.status === 'established' ? 'confirmed' : 'unconfirmed',
      cluster: KNOWLEDGE_CLUSTER,
      treeSymptom: tree.symptom,
      description: `${tree.symptom} · ${tree.node_count} steps`,
      searchText: tree.symptom.toLowerCase(),
      investigations: 0,
      updatedAt: tree.updated_at,
    });
    matchTexts.set(id, `${tree.title} ${tree.symptom}`);
  }

  // Postmortems / alerts name services in their description ("Services: checkout, frontend").
  // Ensure those services exist as nodes so mention matching can link the incident to them.
  const namedServices = /(?:^|\n)\s*Services?:\s*([^\n.]+)/gi;
  for (const node of byId.values()) {
    if (node.kind === 'service' || node.kind === 'team') {
      continue;
    }
    const haystack = `${node.label}\n${node.description ?? ''}\n${matchTexts.get(node.id) ?? ''}`;
    for (const match of haystack.matchAll(namedServices)) {
      for (const name of match[1]
        .split(/[,;]/)
        .map((part) => part.trim())
        .filter(Boolean)) {
        if (name.length >= MIN_MENTION_LENGTH) {
          ensureService(name);
        }
      }
    }
    // Mentions search description + any longer match text (memories, trees).
    if (!matchTexts.has(node.id)) {
      matchTexts.set(node.id, `${node.label} ${node.description ?? ''}`);
    }
  }

  // Alerts, runbooks, memories and trees link to the teams and services they name.
  const patterns = [...byId.values()]
    .filter(
      (node) =>
        (node.kind === 'service' || node.kind === 'team') && node.label.length >= MIN_MENTION_LENGTH
    )
    .sort((a, b) => b.label.length - a.label.length)
    .map((node) => ({
      node,
      pattern: new RegExp(`(^| )${escapeRegExp(words(node.label))}($| )`),
    }));
  for (const node of byId.values()) {
    if (node.kind === 'service' || node.kind === 'team') {
      continue;
    }
    const text = words(matchTexts.get(node.id) ?? `${node.label} ${node.description ?? ''}`);
    const titleText = words(node.label);
    let linked = 0;
    for (const { node: target, pattern } of patterns) {
      if (linked >= MAX_MENTIONS) {
        break;
      }
      if (pattern.test(text)) {
        linked += 1;
        // A name in the title means the entry is about it; one only in the text may be a passing mention.
        addEdge(node.id, target.id, 'mentions', node.certainty, pattern.test(titleText));
        if (node.cluster === KNOWLEDGE_CLUSTER) {
          node.cluster = target.cluster;
        }
      }
    }
  }

  // Brands + connectors from ownership records (same rules as Teams / Services lists).
  const serviceRecords = new Map(services.map((record) => [nameKey(record.name), record]));
  const teamsBySlug = new Map(teams.map((team) => [team.slug, team]));
  for (const node of byId.values()) {
    if (node.kind === 'team') {
      const team = node.teamSlug ? teamsBySlug.get(node.teamSlug) : undefined;
      const state = team ? teamState(team) : undefined;
      node.state = state && state !== 'dismissed' ? state : undefined;
      if (team) {
        mergeList(node, 'sources', teamSources(team));
        mergeList(node, 'connectors', teamConnectors(team));
        addLearnedIn(node, team);
      }
    } else if (node.kind === 'service') {
      const record = serviceRecords.get(nameKey(node.service ?? node.label));
      if (record && !record.no_record) {
        const state = serviceState(record);
        node.state = state === 'dismissed' ? undefined : state;
        mergeList(node, 'sources', serviceSources(record));
        mergeList(node, 'connectors', serviceConnectors(record));
        addLearnedIn(node, record);
      } else if (node.record === 'accepted') {
        node.state = 'confirmed';
      } else if (node.record === 'suggested') {
        node.state = 'suggested';
      }
    }
  }

  const neighbours = new Map<string, Set<string>>();
  for (const edge of edges.values()) {
    for (const [from, to] of [
      [edge.source, edge.target],
      [edge.target, edge.source],
    ]) {
      const set = neighbours.get(from) ?? new Set<string>();
      set.add(to);
      neighbours.set(from, set);
    }
  }

  return { nodes: [...byId.values()], edges: [...edges.values()], byId, neighbours };
};

/** Words people search for that the kind's name alone would not match. */
const KIND_SYNONYMS: Partial<Record<KnowledgeNodeKind, string>> = {
  decision_tree: 'decision tree runbook alert failure',
  memory: 'memory learned',
};

/** True when the node matches every word of the search. */
export const matchesQuery = (node: KnowledgeNode, query: string): boolean => {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) {
    return true;
  }
  const text = `${node.label} ${node.kind.replace('_', ' ')} ${KIND_SYNONYMS[node.kind] ?? ''} ${
    node.description ?? ''
  } ${node.source ?? ''} ${node.searchText ?? ''}`.toLowerCase();
  return terms.every((term) => text.includes(term));
};

/** The part of the graph the filters leave: kept nodes and the edges between them. */
export const filterGraph = (
  graph: KnowledgeGraph,
  keep: (node: KnowledgeNode) => boolean
): KnowledgeGraph => {
  const nodes = graph.nodes.filter(keep);
  if (nodes.length === graph.nodes.length) {
    return graph;
  }
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges = graph.edges.filter((edge) => byId.has(edge.source) && byId.has(edge.target));
  const neighbours = new Map<string, Set<string>>();
  for (const edge of edges) {
    for (const [from, to] of [
      [edge.source, edge.target],
      [edge.target, edge.source],
    ]) {
      const set = neighbours.get(from) ?? new Set<string>();
      set.add(to);
      neighbours.set(from, set);
    }
  }
  return { nodes, edges, byId, neighbours };
};

/** An entry and everything one link away from it. */
export const relatedScope = (graph: KnowledgeGraph, id: string): Set<string> =>
  new Set([id, ...(graph.neighbours.get(id) ?? [])]);

/**
 * What a team is responsible for: the team, the services it owns, and every entry linked to the
 * team or to those services (its runbooks, alerts, queries, memories and decision trees).
 */
export const teamScope = (graph: KnowledgeGraph, slug: string): Set<string> => {
  const teamId = teamNodeId(slug);
  const scope = new Set<string>([teamId]);
  const owned = graph.edges
    .filter((edge) => edge.kind === 'owns' && edge.source === teamId)
    .map((edge) => edge.target);
  for (const id of [teamId, ...owned]) {
    scope.add(id);
    for (const neighbour of graph.neighbours.get(id) ?? []) {
      // Other teams are neighbours of shared services; they are not this team's entries.
      if (!neighbour.startsWith('team:')) {
        scope.add(neighbour);
      }
    }
  }
  return scope;
};
