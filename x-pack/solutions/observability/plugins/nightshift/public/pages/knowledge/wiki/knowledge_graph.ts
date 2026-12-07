/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import type { WikiEntityType, WikiPageSummary } from './types';

/** Teams and services are nodes even without a wiki page; every other kind is a wiki page. */
export type KnowledgeNodeKind = WikiEntityType;

export type Certainty = 'confirmed' | 'unconfirmed';

export interface KnowledgeNode {
  id: string;
  kind: KnowledgeNodeKind;
  label: string;
  certainty: Certainty;
  /** The cluster the node is drawn in: its owning team, `unowned` or `knowledge`. */
  cluster: string;
  pageId?: string;
  teamSlug?: string;
  service?: string;
  description?: string;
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

const SERVICE_PAGE_PREFIX = 'wiki_service_';
const TEAM_PAGE_PREFIX = 'wiki_team_';

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Shorter names ("api", "db") would match half the wiki. */
const MIN_MENTION_LENGTH = 4;

export const buildKnowledgeGraph = ({
  pages,
  teams,
  serviceCounts,
}: {
  pages: WikiPageSummary[];
  teams: Team[];
  serviceCounts: Array<{ service: string; count: number }>;
}): KnowledgeGraph => {
  const byId = new Map<string, KnowledgeNode>();
  const edges = new Map<string, KnowledgeEdge>();
  const livePages = pages.filter((page) => page.status !== 'archived');
  const counts = new Map(serviceCounts.map(({ service, count }) => [nameKey(service), count]));

  const addEdge = (
    source: string,
    target: string,
    kind: KnowledgeEdgeKind,
    certainty: Certainty
  ) => {
    if (source === target || !byId.has(source) || !byId.has(target)) {
      return;
    }
    const id = `${source}->${target}`;
    const existing = edges.get(id);
    if (!existing || (existing.certainty === 'unconfirmed' && certainty === 'confirmed')) {
      edges.set(id, { id, source, target, kind, certainty });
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
      investigations: 0,
      source: team.source,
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
        if (confirmed) {
          node.certainty = 'confirmed';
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

  for (const page of livePages) {
    const established = page.status === 'established';
    const pageFacts = {
      pageId: page.id,
      description: page.description,
      updatedAt: page.updated_at,
      conversationId: page.conversation_id ?? page.authored_by?.[0],
    };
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
        investigations: 0,
      };
      byId.set(id, {
        ...node,
        ...pageFacts,
        certainty: established ? 'confirmed' : node.certainty,
      });
      continue;
    }
    if (page.entity_type === 'service') {
      const slug = page.id.startsWith(SERVICE_PAGE_PREFIX)
        ? page.id.slice(SERVICE_PAGE_PREFIX.length)
        : nameKey(page.title);
      // The page title is often the friendlier name; match on either.
      const node = byId.get(serviceNodeId(slug)) ?? ensureService(page.title);
      Object.assign(node, pageFacts);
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
    });
  }

  // Alerts, runbooks and the like link to the teams and services they name.
  const mentionable = [...byId.values()].filter(
    (node) =>
      (node.kind === 'service' || node.kind === 'team') && node.label.length >= MIN_MENTION_LENGTH
  );
  const patterns = mentionable.map((node) => ({
    node,
    pattern: new RegExp(`(^|[^a-z0-9])${escapeRegExp(node.label.toLowerCase())}($|[^a-z0-9])`),
  }));
  for (const node of byId.values()) {
    if (node.kind === 'service' || node.kind === 'team') {
      continue;
    }
    const text = `${node.label} ${node.description ?? ''}`.toLowerCase();
    for (const { node: target, pattern } of patterns) {
      if (pattern.test(text)) {
        addEdge(node.id, target.id, 'mentions', node.certainty);
        if (node.cluster === KNOWLEDGE_CLUSTER) {
          node.cluster = target.cluster;
        }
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

/** True when the node matches every word of the search. */
export const matchesQuery = (node: KnowledgeNode, query: string): boolean => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return true;
  }
  const text =
    `${node.label} ${node.kind} ${node.description ?? ''} ${node.source ?? ''}`.toLowerCase();
  return words.every((word) => text.includes(word));
};
