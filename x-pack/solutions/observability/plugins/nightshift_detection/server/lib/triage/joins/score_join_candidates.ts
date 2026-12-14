/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DependencyEdge } from '../../../../common/dependency_map';
import type {
  JoinCandidate,
  JoinDependencies,
  JoinEvent,
  JoinMember,
  JoinRelation,
  JoinScoring,
  JoinSettings,
  JoinSignal,
  JoinTopology,
} from '../../../../common/join_candidates';
import { MINUTE_MS } from '../../../../common/time';
import { JOIN_RELATION_SCORE, JOIN_SETTINGS } from './constants';
import { getNodes } from './get_nodes';

interface RelationMatch {
  relation: JoinRelation;
  via: string;
  reason: string;
}

const SAME_ENTITY_TYPES: ReadonlySet<string> = new Set(['service', 'dependency']);

/** Code-point order, so a tie breaks the same way on every host, whatever its locale. */
const compareText = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

const minutesBetween = ({ from, to }: { from: number; to: number }): number =>
  Math.max(0, Math.floor((to - from) / MINUTE_MS));

const getTopology = ({
  signal,
  dependencies,
}: {
  signal: JoinSignal;
  dependencies?: JoinDependencies;
}): JoinTopology => {
  if (getNodes(signal).length === 0) {
    return { status: 'not_applicable', reason: 'signal_names_no_node' };
  }
  if (!dependencies) {
    return { status: 'not_applicable', reason: 'not_read' };
  }
  const { coverage, reason, in_topology: inTopology } = dependencies;
  return {
    status: 'read',
    coverage,
    ...(reason ? { reason } : {}),
    ...(inTopology !== undefined ? { in_topology: inTopology } : {}),
  };
};

/** How many nodes depend on each target, over the edges given. */
const getFanIn = (edges: readonly DependencyEdge[]): Map<string, Set<string>> => {
  const fanIn = new Map<string, Set<string>>();
  for (const { source, target } of edges) {
    if (source === target) {
      continue;
    }
    const callers = fanIn.get(target);
    if (callers) {
      callers.add(source);
    } else {
      fanIn.set(target, new Set([source]));
    }
  }
  return fanIn;
};

const hasEdge = ({
  edges,
  source,
  target,
}: {
  edges: readonly DependencyEdge[];
  source: string;
  target: string;
}): boolean => edges.some((edge) => edge.source === source && edge.target === target);

const getRelationMatches = ({
  signal,
  member,
  edges,
  fanIn,
  maxFanIn,
}: {
  signal: JoinSignal;
  member: JoinMember;
  edges: readonly DependencyEdge[];
  fanIn: ReadonlyMap<string, ReadonlySet<string>>;
  maxFanIn: number;
}): RelationMatch[] => {
  const { entity } = signal;
  const { entity: memberEntity } = member;
  const signalNodes = getNodes(signal);
  const memberNodes = getNodes(member);
  const matches: RelationMatch[] = [];

  if (
    SAME_ENTITY_TYPES.has(entity.type) &&
    memberEntity.type === entity.type &&
    memberEntity.name === entity.name
  ) {
    matches.push({
      relation: 'same_entity',
      via: entity.name,
      reason: `A member of the event is about the same ${entity.type}, ${entity.name}.`,
    });
  }

  // A signal linking several nodes has the source as entity, so a shared node is its same entity.
  const sharedNodes = signalNodes.filter((node) => memberNodes.includes(node));
  if (matches.length === 0 && sharedNodes.length > 0) {
    matches.push({
      relation: 'same_entity',
      via: sharedNodes[0],
      reason: `The signal and a member of the event are both about ${sharedNodes[0]}.`,
    });
  }

  // Nothing finer links two signals that name no node, so only then is the source the relation.
  if (
    entity.type === 'source' &&
    memberEntity.type === 'source' &&
    signalNodes.length === 0 &&
    memberNodes.length === 0
  ) {
    matches.push({
      relation: 'same_source',
      via: signal.source_id,
      reason: `The signal and a member of the event are both about the source ${signal.source_id} and name no topology node.`,
    });
  }

  for (const node of signalNodes) {
    for (const other of memberNodes) {
      if (node === other) {
        continue;
      }
      // Either direction: what is downstream often breaches before what causes it.
      if (hasEdge({ edges, source: node, target: other })) {
        matches.push({
          relation: 'ki_edge',
          via: other,
          reason: `${node} depends on ${other}, a node of the event.`,
        });
      } else if (hasEdge({ edges, source: other, target: node })) {
        matches.push({
          relation: 'ki_edge',
          via: other,
          reason: `${other}, a node of the event, depends on ${node}.`,
        });
      }

      // Only a target both depend on. A caller of both says nothing about the two.
      const sharedTarget = edges
        .filter(
          ({ source, target }) =>
            source === node &&
            !signalNodes.includes(target) &&
            !memberNodes.includes(target) &&
            hasEdge({ edges, source: other, target }) &&
            (fanIn.get(target)?.size ?? 0) <= maxFanIn
        )
        .map(({ target }) => target)
        .sort()[0];
      if (sharedTarget !== undefined) {
        matches.push({
          relation: 'shared_dependency',
          via: sharedTarget,
          reason: `${node} and ${other}, a node of the event, both depend on ${sharedTarget}.`,
        });
      }
    }
  }
  return matches;
};

const getCandidate = ({
  signal,
  event,
  edges,
  fanIn,
  settings,
}: {
  signal: JoinSignal;
  event: JoinEvent;
  edges: readonly DependencyEdge[];
  fanIn: ReadonlyMap<string, ReadonlySet<string>>;
  settings: JoinSettings;
}): JoinCandidate | undefined => {
  const age = minutesBetween({
    from: event.reopened_at ?? event.created_at,
    to: signal.bucket_end,
  });
  if (age > settings.max_event_age_minutes) {
    return undefined;
  }
  // A member of another source says nothing about this source's activity, so it neither opens
  // the window nor shortens `minutes_apart`.
  const sameSourceMembers = event.members.filter(
    ({ source_id: sourceId }) => sourceId === signal.source_id
  );
  if (sameSourceMembers.length === 0) {
    return undefined;
  }
  const lastActivity = Math.max(...sameSourceMembers.map(({ last_seen: lastSeen }) => lastSeen));
  const minutesApart = minutesBetween({ from: lastActivity, to: signal.bucket_end });

  const [best] = sameSourceMembers
    .flatMap((member) =>
      getRelationMatches({
        signal,
        member,
        edges,
        fanIn,
        maxFanIn: settings.max_shared_dependency_fan_in,
      })
    )
    .filter(({ relation }) => {
      const window = settings.window_minutes[relation];
      return window > 0 && minutesApart <= window;
    })
    .sort(
      (a, b) =>
        JOIN_RELATION_SCORE[b.relation] - JOIN_RELATION_SCORE[a.relation] ||
        compareText(a.via, b.via)
    );
  if (!best) {
    return undefined;
  }
  return {
    event_id: event.event_id,
    relation: best.relation,
    via: best.via,
    minutes_apart: minutesApart,
    score: JOIN_RELATION_SCORE[best.relation],
    reasons: [best.reason],
  };
};

/**
 * Lists the open events a breached signal could join and how each is related to it, best first.
 * It decides nothing: `decideJoin` (#2075) settles the clear cases and the judge the rest.
 *
 * Every relation is an exact check. Only events of the signal's own source are considered, so a
 * name that two sources share links nothing. Windows run from the last activity of the event's
 * members in that source to the signal's bucket end, and an event whose current episode started longer ago than the age
 * limit (`reopened_at`, else `created_at`) gets no candidate; its own series still continue it
 * through identity. A relation whose window is 0 is off.
 *
 * `dependencies.edges` holds the edges of the signal's nodes, of the events' member nodes and
 * of the signal's own targets, so a shared target's fan-in is counted over what was read.
 * `readJoinDependencies` makes those reads and takes the weakest `coverage` of them: a read that
 * was `partial` or `unavailable` must not leave the whole `complete`, because a missing edge looks
 * like "no relation" and a small fan-in. A signal that names no topology node has no topology
 * relation, and `topology` says why.
 */
export const scoreJoinCandidates = ({
  signal,
  openEvents,
  dependencies,
  settings = JOIN_SETTINGS,
}: {
  signal: JoinSignal;
  openEvents: readonly JoinEvent[];
  dependencies?: JoinDependencies;
  settings?: JoinSettings;
}): JoinScoring => {
  const topology = getTopology({ signal, dependencies });
  const edges =
    topology.status === 'read' && topology.coverage !== 'unavailable' && dependencies
      ? dependencies.edges
      : [];
  const fanIn = getFanIn(edges);

  const candidates = openEvents
    .filter(({ members }) => members.length > 0)
    .flatMap((event) => {
      const candidate = getCandidate({ signal, event, edges, fanIn, settings });
      return candidate ? [{ candidate, memberCount: event.members.length }] : [];
    })
    .sort(
      (a, b) =>
        b.candidate.score - a.candidate.score ||
        a.candidate.minutes_apart - b.candidate.minutes_apart ||
        b.memberCount - a.memberCount ||
        compareText(a.candidate.event_id, b.candidate.event_id)
    )
    .map(({ candidate }) => candidate);

  return { candidates, topology };
};
