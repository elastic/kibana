/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LearnedIn, Team } from '@kbn/nightshift-investigations-plugin/common';
import type { FilterValues } from './facets';
import { UNOWNED_CLUSTER, nameKey, type KnowledgeNode } from './knowledge_graph';
import { changeOf } from './learned_in';

/**
 * The "What we found" view: the wiki filtered to the scan run(s) that wrote it. These are the pure
 * parts; the banner, the marks and the buttons are in run_view.tsx.
 */

/** Every run a node carries, the latest `learned_in` included. */
const runsOf = (node: KnowledgeNode): LearnedIn[] => [
  ...(node.learnedInChanges ?? []),
  ...(node.learnedIn ? [node.learnedIn] : []),
];

/**
 * The scan runs the filters name, or none: the view is only for scans (an investigation or a chat
 * is not "what we found"), and every picked run has to be one that wrote something here.
 */
export const resolveFoundRuns = (
  filters: FilterValues,
  nodes: readonly KnowledgeNode[]
): LearnedIn[] => {
  const ids = filters.learned_in ?? [];
  if (ids.length === 0 || (filters.learned_in_kind ?? []).length > 0) {
    return [];
  }
  const known = new Map<string, LearnedIn>();
  for (const node of nodes) {
    for (const run of runsOf(node)) {
      if (ids.includes(run.id) && !known.has(run.id)) {
        known.set(run.id, run);
      }
    }
  }
  const runs = ids.flatMap((id) => known.get(id) ?? []);
  return runs.length === ids.length && runs.every(({ kind }) => kind === 'scan') ? runs : [];
};

/** "GitHub scan · 9 Dec" as "GitHub · 9 Dec": the banner already says what was found. */
export const sourceLabelOf = (label: string): string => label.replace(/\s+scan\b/i, '');

/** "GitHub · 9 Dec", or both for two scans. */
export const describeRuns = (runs: readonly LearnedIn[]): string =>
  runs.map(({ label }) => sourceLabelOf(label)).join(', ');

/** A service nobody owns yet. */
export const needsOwner = (node: KnowledgeNode): boolean =>
  node.kind === 'service' && node.cluster === UNOWNED_CLUSTER;

/** Only a suggested team or service has something to confirm. */
export const isConfirmable = (node: KnowledgeNode): boolean =>
  (node.kind === 'team' || node.kind === 'service') && node.record === 'suggested';

/** New if any of the runs created the entry, Updated if they only changed it. */
export const runChangeOf = (
  node: KnowledgeNode,
  runs: readonly LearnedIn[]
): 'created' | 'updated' | undefined => {
  const changes = runs.flatMap(({ id }) => changeOf(node, id) ?? []);
  return changes.includes('created') ? 'created' : changes.length > 0 ? 'updated' : undefined;
};

export interface RunSummary {
  teams: number;
  services: number;
  needOwner: number;
  wiki: number;
}

export const summarize = (nodes: readonly KnowledgeNode[]): RunSummary => ({
  teams: nodes.filter(({ kind }) => kind === 'team').length,
  services: nodes.filter(({ kind }) => kind === 'service').length,
  needOwner: nodes.filter(needsOwner).length,
  wiki: nodes.filter(({ kind }) => kind !== 'team' && kind !== 'service').length,
});

/** The team that is suggested as a service's owner: confirming the service confirms that owner. */
export const suggestedOwnerOf = (
  teams: readonly Team[],
  node: KnowledgeNode
): string | undefined => {
  const key = nameKey(node.service ?? node.label);
  return teams.find((team) =>
    team.services.some((owned) => owned.status === 'suggested' && nameKey(owned.name) === key)
  )?.slug;
};
