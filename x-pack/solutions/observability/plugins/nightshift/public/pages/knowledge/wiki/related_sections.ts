/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { confidenceOf } from './confidence';
import type { KnowledgeGraph, KnowledgeNode, KnowledgeNodeKind } from './knowledge_graph';
import { RUNBOOK_KINDS } from './facets';

/** Items a section shows before "Show N more". */
export const SECTION_LIMIT = 3;

/** The kinds the "Knowledge about this" strip always lists, so a gap shows as a 0. */
export const KNOWLEDGE_STRIP_KINDS: readonly KnowledgeNodeKind[] = [
  'runbook',
  'alert',
  'query',
  'postmortem',
];

export interface RelatedItem {
  node: KnowledgeNode;
  /** Why it is here, in a few grey words: "owns", "about checkout", "name match". */
  reason: string;
  /** Linked by ownership or by a name in the title, not just a name in the text. */
  direct: boolean;
}

export interface RelatedSectionsData {
  ownedBy: RelatedItem[];
  appliesTo: RelatedItem[];
  /** For services and teams: the entries written about them, by type. */
  knowledge?: { byKind: Map<KnowledgeNodeKind, RelatedItem[]>; total: number };
  useWith: RelatedItem[];
  /** Investigations that found this entry. */
  learnedFrom: string[];
  possibly: RelatedItem[];
}

const isEntry = (node: KnowledgeNode) => node.kind !== 'team' && node.kind !== 'service';

/** Direct links first, then more confident, then newer. */
const byRank = (a: RelatedItem, b: RelatedItem) =>
  Number(b.direct) - Number(a.direct) ||
  confidenceOf(b.node).score - confidenceOf(a.node).score ||
  (b.node.updatedAt ?? '').localeCompare(a.node.updatedAt ?? '') ||
  a.node.label.localeCompare(b.node.label);

const aboutReason = (service: string) =>
  i18n.translate('xpack.nightshift.knowledge.related.reason.about', {
    defaultMessage: 'about {service}',
    values: { service },
  });

const nameMatch = i18n.translate('xpack.nightshift.knowledge.related.reason.nameMatch', {
  defaultMessage: 'name match',
});

/**
 * Splits what an entry links to by how it relates: who owns it, what it applies to, what is known
 * about it, what to use with it, where it was learned, and links that are only a name match. Only
 * the parts that apply to this kind of entry are filled in.
 */
export const buildRelatedSections = (
  graph: KnowledgeGraph,
  node: KnowledgeNode
): RelatedSectionsData => {
  const data: RelatedSectionsData = {
    ownedBy: [],
    appliesTo: [],
    useWith: [],
    learnedFrom: node.foundIn ?? [],
    possibly: [],
  };
  const edges = graph.edges.filter((edge) => edge.source === node.id || edge.target === node.id);
  const other = (edge: (typeof edges)[number]) =>
    graph.byId.get(edge.source === node.id ? edge.target : edge.source);

  if (node.kind === 'service') {
    for (const edge of edges) {
      const neighbour = other(edge);
      if (!neighbour) {
        continue;
      }
      if (edge.kind === 'owns' && neighbour.kind === 'team') {
        data.ownedBy.push({
          node: neighbour,
          reason: i18n.translate('xpack.nightshift.knowledge.related.reason.owns', {
            defaultMessage: 'owns it',
          }),
          direct: true,
        });
      }
    }
  }

  if (isEntry(node)) {
    const services: KnowledgeNode[] = [];
    for (const edge of edges) {
      const neighbour = other(edge);
      if (!neighbour || neighbour.kind !== 'service') {
        continue;
      }
      const item: RelatedItem = {
        node: neighbour,
        reason: edge.direct ? aboutReason(neighbour.label) : nameMatch,
        direct: edge.direct,
      };
      if (edge.direct) {
        data.appliesTo.push(item);
        services.push(neighbour);
      } else {
        data.possibly.push(item);
        services.push(neighbour);
      }
    }
    // Other entries about the same services, the ones to read alongside this one.
    const shared = new Map<string, { node: KnowledgeNode; services: string[] }>();
    for (const service of services) {
      for (const id of graph.neighbours.get(service.id) ?? []) {
        const sibling = graph.byId.get(id);
        if (!sibling || sibling.id === node.id || !isEntry(sibling)) {
          continue;
        }
        const entry = shared.get(id) ?? { node: sibling, services: [] };
        entry.services.push(service.label);
        shared.set(id, entry);
      }
    }
    data.useWith = [...shared.values()]
      .map(({ node: sibling, services: labels }) => ({
        node: sibling,
        reason: i18n.translate('xpack.nightshift.knowledge.related.reason.sameService', {
          defaultMessage: 'same service: {service}',
          values: { service: labels[0] },
        }),
        direct: labels.length > 1 || RUNBOOK_KINDS.has(sibling.kind) || sibling.kind === 'alert',
      }))
      .sort(byRank);
  }

  if (node.kind === 'service' || node.kind === 'team') {
    const entries = new Map<string, RelatedItem>();
    const serviceIds =
      node.kind === 'service'
        ? [node.id]
        : graph.edges
            .filter((edge) => edge.kind === 'owns' && edge.source === node.id)
            .map((edge) => edge.target);
    for (const id of [node.id, ...serviceIds]) {
      for (const edge of graph.edges.filter((e) => e.source === id || e.target === id)) {
        const neighbour = graph.byId.get(edge.source === id ? edge.target : edge.source);
        if (!neighbour || !isEntry(neighbour)) {
          continue;
        }
        const item: RelatedItem = {
          node: neighbour,
          reason: edge.direct ? aboutReason(graph.byId.get(id)?.label ?? node.label) : nameMatch,
          direct: edge.direct,
        };
        const existing = entries.get(neighbour.id);
        if (!existing || (item.direct && !existing.direct)) {
          entries.set(neighbour.id, item);
        }
      }
    }
    const byKind = new Map<KnowledgeNodeKind, RelatedItem[]>();
    for (const kind of KNOWLEDGE_STRIP_KINDS) {
      byKind.set(kind, []);
    }
    const directEntries = [...entries.values()].filter((item) => item.direct);
    for (const item of directEntries.sort(byRank)) {
      byKind.set(item.node.kind, [...(byKind.get(item.node.kind) ?? []), item]);
    }
    data.knowledge = { byKind, total: directEntries.length };
    data.possibly = [...entries.values()].filter((item) => !item.direct).sort(byRank);
  } else {
    data.possibly = data.possibly.sort(byRank);
  }

  data.ownedBy.sort(byRank);
  data.appliesTo.sort(byRank);
  return data;
};

/** How many links an entry has in all, for the "Related (N)" jump link. */
export const relatedCount = (data: RelatedSectionsData, sources = 0): number =>
  sources +
  data.ownedBy.length +
  data.appliesTo.length +
  (data.knowledge?.total ?? 0) +
  data.useWith.length +
  data.learnedFrom.length +
  data.possibly.length;

/**
 * Every entry the Related section lists for a node, as ids: owned by, applies to, knowledge about
 * it, use with and possibly related. Investigations (Found in) and sources are not entries.
 */
export const relatedNodeIds = (graph: KnowledgeGraph, node: KnowledgeNode): Set<string> => {
  const data = buildRelatedSections(graph, node);
  return new Set(
    [
      ...data.ownedBy,
      ...data.appliesTo,
      ...[...(data.knowledge?.byKind.values() ?? [])].flat(),
      ...data.useWith,
      ...data.possibly,
    ].map((item) => item.node.id)
  );
};

const isRecordKind = (node: KnowledgeNode) => node.kind === 'team' || node.kind === 'service';

/**
 * What the Related tab shows: related entries grouped by type, with Teams and Services first (an
 * entry that only names a service also gets the team that owns it) and the other types by count.
 * A "name match" or "same service" is a muted reason on its row, not a section of its own.
 * `total` counts the wiki entries only (not teams and services), as the tab's badge always has.
 */
export const relatedTabData = (
  data: RelatedSectionsData,
  node: KnowledgeNode,
  graph?: KnowledgeGraph
): { byKind: Map<KnowledgeNodeKind, RelatedItem[]>; total: number } => {
  const all = [
    // A service's owner is in its own header, so it is not repeated here.
    ...(node.kind === 'service' ? [] : data.ownedBy),
    ...data.appliesTo,
    ...[...(data.knowledge?.byKind.values() ?? [])].flat(),
    ...data.useWith,
    ...data.possibly,
  ];
  const seen = new Set<string>();
  const unique = all.filter((item) => {
    if (seen.has(item.node.id)) {
      return false;
    }
    seen.add(item.node.id);
    return true;
  });
  const records = unique.filter((item) => isRecordKind(item.node));
  // An entry that only names a service also shows the team that owns it.
  if (graph && isEntry(node)) {
    for (const item of [...records]) {
      if (item.node.kind !== 'service') {
        continue;
      }
      for (const edge of graph.edges) {
        if (edge.kind !== 'owns' || edge.target !== item.node.id) {
          continue;
        }
        const team = graph.byId.get(edge.source);
        if (team && team.kind === 'team' && !records.some((entry) => entry.node.id === team.id)) {
          records.push({
            node: team,
            reason: i18n.translate('xpack.nightshift.knowledge.related.reason.ownsService', {
              defaultMessage: 'owns {service}',
              values: { service: item.node.label },
            }),
            direct: item.direct,
          });
        }
      }
    }
  }
  const entries = unique.filter((item) => !isRecordKind(item.node)).sort(byRank);
  const byKind = new Map<KnowledgeNodeKind, RelatedItem[]>();
  for (const item of entries) {
    byKind.set(item.node.kind, [...(byKind.get(item.node.kind) ?? []), item]);
  }
  const sorted = [...byKind.entries()].sort((a, b) => b[1].length - a[1].length);
  const grouped = new Map<KnowledgeNodeKind, RelatedItem[]>();
  for (const kind of ['team', 'service'] as const) {
    const items = records.filter((item) => item.node.kind === kind).sort(byRank);
    if (items.length > 0) {
      grouped.set(kind, items);
    }
  }
  for (const [kind, items] of sorted) {
    grouped.set(kind, items);
  }
  return { byKind: grouped, total: entries.length };
};
