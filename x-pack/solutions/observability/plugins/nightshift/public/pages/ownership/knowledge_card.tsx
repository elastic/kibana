/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useTeams } from '../../data/ownership/use_ownership';
import { useOwnershipServices } from '../../data/ownership/use_ownership_api';
import { useFetchInvestigationServices } from '../../data/investigations/use_fetch_investigation_services';
import { useDecisionTrees } from '../knowledge/decision_trees/use_decision_trees';
import { useAllMemoryPages } from '../knowledge/wiki/use_all_knowledge';
import { buildFacetIndex, createFacets, type FacetIndex } from '../knowledge/wiki/facets';
import {
  buildKnowledgeGraph,
  serviceNodeId,
  teamNodeId,
  type KnowledgeGraph,
  type KnowledgeNode,
  type KnowledgeNodeKind,
} from '../knowledge/wiki/knowledge_graph';
import { useWikiPages } from '../knowledge/wiki/use_wiki';

export type KnowledgeFilter = { team: string } | { service: string };

/**
 * How many wiki entries of each type belong to a team or a service, by the same rules the wiki's
 * own filter uses, so "View in wiki" shows the same numbers. The record's own entry is left out;
 * zero counts are not listed. Biggest first.
 */
export const knowledgeCounts = (
  graph: KnowledgeGraph,
  index: FacetIndex,
  filter: KnowledgeFilter
): Array<{ kind: KnowledgeNodeKind; count: number }> => {
  const self = 'team' in filter ? teamNodeId(filter.team) : serviceNodeId(filter.service);
  const { matching } = createFacets(
    graph,
    index,
    'team' in filter ? { team: [filter.team] } : { service: [filter.service] },
    { showEmpty: false }
  );
  const counts = new Map<KnowledgeNodeKind, number>();
  for (const node of matching) {
    if (node.id !== self) {
      counts.set(node.kind, (counts.get(node.kind) ?? 0) + 1);
    }
  }
  return [...counts]
    .map(([kind, count]) => ({ kind, count }))
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
};

/** At most this many entries are listed in a flyout; the rest are a click away in the wiki. */
export const MAX_KNOWLEDGE_ENTRIES = 10;

/** Teams and services are Related, not knowledge, so they are not listed as entries. */
const NOT_ENTRIES: ReadonlySet<KnowledgeNodeKind> = new Set(['team', 'service']);

/**
 * The wiki entries about a team or a service, by the wiki's own filter rules, newest first.
 */
export const knowledgeEntries = (
  graph: KnowledgeGraph,
  index: FacetIndex,
  filter: KnowledgeFilter
): KnowledgeNode[] => {
  const self = 'team' in filter ? teamNodeId(filter.team) : serviceNodeId(filter.service);
  const { matching } = createFacets(
    graph,
    index,
    'team' in filter ? { team: [filter.team] } : { service: [filter.service] },
    { showEmpty: false }
  );
  return matching
    .filter((node) => node.id !== self && !NOT_ENTRIES.has(node.kind))
    .sort(
      (a, b) =>
        (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || a.label.localeCompare(b.label)
    );
};

/**
 * How many things the wiki shows when narrowed to a team or a service: the entries, and the
 * teams and services it names too, less the record itself. This is the number on the header's
 * wiki link, so the link and the wiki it opens agree.
 */
export const knowledgeMatchCount = (
  graph: KnowledgeGraph,
  index: FacetIndex,
  filter: KnowledgeFilter
): number => {
  const self = 'team' in filter ? teamNodeId(filter.team) : serviceNodeId(filter.service);
  const { matching } = createFacets(
    graph,
    index,
    'team' in filter ? { team: [filter.team] } : { service: [filter.service] },
    { showEmpty: false }
  );
  return matching.filter((node) => node.id !== self).length;
};

/** Entries per type, biggest first, for the chips; zero counts are left out. */
export const entryTypeCounts = (
  entries: readonly KnowledgeNode[]
): Array<{ kind: KnowledgeNodeKind; count: number }> => {
  const counts = new Map<KnowledgeNodeKind, number>();
  for (const { kind } of entries) {
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return [...counts]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
};

/** Count of knowledge entries for a team/service (for the header's wiki link). */
export const useKnowledgeEntryCount = (filter: KnowledgeFilter): number => {
  const { data } = useWikiPages();
  const { data: ownership } = useTeams();
  const { data: serviceRecords } = useOwnershipServices();
  const { services: serviceCounts } = useFetchInvestigationServices();
  const { memories } = useAllMemoryPages();
  const { data: treeData } = useDecisionTrees();
  const team = 'team' in filter ? filter.team : undefined;
  const service = 'service' in filter ? filter.service : undefined;
  return useMemo(() => {
    const teams = ownership?.teams ?? [];
    const graph = buildKnowledgeGraph({
      pages: data?.pages ?? [],
      teams,
      serviceCounts,
      memories,
      trees: treeData?.trees ?? [],
      services: serviceRecords?.services ?? [],
    });
    return knowledgeMatchCount(
      graph,
      buildFacetIndex(graph, teams),
      team !== undefined ? { team } : { service: service ?? '' }
    );
  }, [data, ownership, serviceCounts, memories, treeData, serviceRecords, team, service]);
};
