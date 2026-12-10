/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isAccepted, type WeaveCounts } from '../../common/ownership';
import {
  allServiceNames,
  findStandalone,
  type OwnershipState,
  type WriteContext,
} from '../ownership/ownership_state';
import {
  addSameAs,
  EMPTY_WEAVE_COUNTS,
  mergeServiceInto,
  mergeTeamInto,
  partsOf,
  recordSystems,
} from './weave';

/**
 * After the deterministic exact weave, leftover cross-source duplicates that string rules miss.
 * An agent (or test fake) proposes "Same as?" / safe merges; this module collects candidates and
 * applies those proposals. Never auto-merges two accepted records.
 */

export const MAX_AGENT_WEAVE_CANDIDATES = 40;
/** Auto-merge only at this score or above, and only when neither side is accepted. */
export const MIN_AGENT_MERGE_SCORE = 0.95;

export type AgentWeaveKind = 'team' | 'service';

export interface AgentWeaveSide {
  id: string;
  name: string;
  sources: string[];
  status?: string;
}

export interface AgentWeaveCandidate {
  kind: AgentWeaveKind;
  a: AgentWeaveSide;
  b: AgentWeaveSide;
}

export interface AgentWeaveProposal {
  kind: AgentWeaveKind;
  /** Id of the first side (team slug or service name). */
  a: string;
  /** Id of the second side. */
  b: string;
  /**
   * `same_as` always becomes a suggestion. `merge` links when neither is accepted and score is
   * high enough; otherwise it falls back to `same_as`. Two accepted records never merge.
   */
  action: 'same_as' | 'merge';
  score: number;
  reason: string;
}

export type AgentWeavePropose = (
  candidates: readonly AgentWeaveCandidate[]
) => Promise<AgentWeaveProposal[]>;

const pairKey = (a: string, b: string) => (a < b ? `${a}\0${b}` : `${b}\0${a}`);

const alreadyLinkedOrDismissed = (
  holder: { dismissed_same_as?: string[]; same_as_suggestions?: Array<{ id: string }> },
  otherId: string,
  other?: { dismissed_same_as?: string[]; same_as_suggestions?: Array<{ id: string }> },
  holderId?: string
) =>
  Boolean(
    holder.dismissed_same_as?.includes(otherId) ||
      holder.same_as_suggestions?.some((s) => s.id === otherId) ||
      (holderId &&
        (other?.dismissed_same_as?.includes(holderId) ||
          other?.same_as_suggestions?.some((s) => s.id === holderId)))
  );

const sharesSource = (a: readonly string[], b: readonly string[]) =>
  a.length > 0 && b.length > 0 && a.some((source) => b.includes(source));

const tokenOverlap = (a: string, b: string): boolean => {
  const words = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter((word) => word.length >= 3);
  const left = new Set(words(a));
  const right = words(b);
  if (left.size === 0 || right.length === 0) {
    return false;
  }
  return right.some((word) => left.has(word));
};

/**
 * Cross-source pairs still separate after exact weave: different systems, some name overlap, not
 * already suggested or dismissed. Capped so the agent never sees an unbounded all-pairs set.
 */
export const collectAgentWeaveCandidates = (
  state: OwnershipState,
  { max = MAX_AGENT_WEAVE_CANDIDATES }: { max?: number } = {}
): AgentWeaveCandidate[] => {
  const candidates: AgentWeaveCandidate[] = [];
  const seen = new Set<string>();

  const push = (candidate: AgentWeaveCandidate) => {
    const key = `${candidate.kind}:${pairKey(candidate.a.id, candidate.b.id)}`;
    if (seen.has(key) || candidates.length >= max) {
      return;
    }
    seen.add(key);
    candidates.push(candidate);
  };

  const teams = state.teams.filter((team) => team.status !== 'dismissed');
  for (let i = 0; i < teams.length; i += 1) {
    for (let j = i + 1; j < teams.length; j += 1) {
      const a = teams[i];
      const b = teams[j];
      const aSources = recordSystems([a]);
      const bSources = recordSystems([b]);
      if (sharesSource(aSources, bSources) || aSources.length === 0 || bSources.length === 0) {
        continue;
      }
      if (
        !tokenOverlap(a.name, b.name) &&
        !a.aliases.some((alias) => tokenOverlap(String(alias), b.name))
      ) {
        continue;
      }
      if (alreadyLinkedOrDismissed(a, b.slug, b, a.slug)) {
        continue;
      }
      push({
        kind: 'team',
        a: { id: a.slug, name: a.name, sources: aSources, status: a.status },
        b: { id: b.slug, name: b.name, sources: bSources, status: b.status },
      });
    }
  }

  const serviceNames = allServiceNames(state).filter((name) => {
    const parts = partsOf(state, name);
    return parts.all.some((record) => record.status !== 'dismissed');
  });

  for (let i = 0; i < serviceNames.length; i += 1) {
    for (let j = i + 1; j < serviceNames.length; j += 1) {
      const aName = serviceNames[i];
      const bName = serviceNames[j];
      const aParts = partsOf(state, aName).all;
      const bParts = partsOf(state, bName).all;
      const aSources = recordSystems(aParts);
      const bSources = recordSystems(bParts);
      if (sharesSource(aSources, bSources) || aSources.length === 0 || bSources.length === 0) {
        continue;
      }
      if (!tokenOverlap(aName, bName)) {
        continue;
      }
      const aCarrier = aParts[0];
      const bCarrier = bParts[0];
      if (!aCarrier || !bCarrier) {
        continue;
      }
      if (alreadyLinkedOrDismissed(aCarrier, bName, bCarrier, aName)) {
        continue;
      }
      push({
        kind: 'service',
        a: {
          id: aName,
          name: aName,
          sources: aSources,
          status: aCarrier.status,
        },
        b: {
          id: bName,
          name: bName,
          sources: bSources,
          status: bCarrier.status,
        },
      });
    }
  }

  return candidates;
};

const bothAccepted = (a?: string, b?: string) => isAccepted(a) && isAccepted(b);

/**
 * Applies agent proposals. Idempotent with dismissed / existing Same as?; never merges two
 * accepted records (those become Same as? instead).
 */
export const applyAgentWeaveProposals = (
  state: OwnershipState,
  ctx: WriteContext,
  proposals: readonly AgentWeaveProposal[]
): WeaveCounts => {
  const counts = { ...EMPTY_WEAVE_COUNTS };
  for (const proposal of proposals) {
    if (proposal.kind === 'team') {
      const a = state.teams.find((team) => team.slug === proposal.a);
      const b = state.teams.find((team) => team.slug === proposal.b);
      if (!a || !b || a === b || a.status === 'dismissed' || b.status === 'dismissed') {
        continue;
      }
      const wantMerge =
        proposal.action === 'merge' &&
        proposal.score >= MIN_AGENT_MERGE_SCORE &&
        !bothAccepted(a.status, b.status);
      if (wantMerge) {
        const [into, from] =
          isAccepted(b.status) && !isAccepted(a.status) ? [b, a] : [a, b];
        if (isAccepted(from.status)) {
          // Should not happen given bothAccepted check; still refuse.
          continue;
        }
        mergeTeamInto(state, ctx, into.slug, from.slug, proposal.reason, counts);
        continue;
      }
      if (
        addSameAs(
          a,
          ctx,
          {
            id: b.slug,
            name: b.name,
            kind: 'team',
            sources: recordSystems([b]),
            reason: proposal.reason,
            score: proposal.score,
          },
          b,
          a.slug
        )
      ) {
        counts.same_as_suggested += 1;
      }
      continue;
    }

    const aParts = partsOf(state, proposal.a);
    const bParts = partsOf(state, proposal.b);
    if (aParts.all.length === 0 || bParts.all.length === 0) {
      continue;
    }
    const aStatus = aParts.all[0]?.status;
    const bStatus = bParts.all[0]?.status;
    const wantMerge =
      proposal.action === 'merge' &&
      proposal.score >= MIN_AGENT_MERGE_SCORE &&
      !bothAccepted(aStatus, bStatus);
    if (wantMerge) {
      const [intoName, fromName] =
        isAccepted(bStatus) && !isAccepted(aStatus)
          ? [proposal.b, proposal.a]
          : [proposal.a, proposal.b];
      const fromParts = partsOf(state, fromName);
      if (fromParts.all.some((record) => isAccepted(record.status))) {
        continue;
      }
      mergeServiceInto(state, ctx, intoName, fromName, proposal.reason, counts);
      continue;
    }
    const holder = aParts.all[0] ?? findStandalone(state, proposal.a);
    const other = bParts.all[0] ?? findStandalone(state, proposal.b);
    if (!holder || !other) {
      continue;
    }
    if (
      addSameAs(
        holder,
        ctx,
        {
          id: proposal.b,
          name: proposal.b,
          kind: 'service',
          sources: recordSystems(bParts.all),
          reason: proposal.reason,
          score: proposal.score,
        },
        other,
        proposal.a
      )
    ) {
      counts.same_as_suggested += 1;
    }
  }
  return counts;
};
