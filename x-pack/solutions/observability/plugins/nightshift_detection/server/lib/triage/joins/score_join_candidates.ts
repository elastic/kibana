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
  /** Epoch milliseconds the window counts from, when it is not the event's last activity. */
  anchor?: number;
}

const SAME_ENTITY_TYPES: ReadonlySet<string> = new Set(['service', 'dependency']);

/** Code-point order, so a tie breaks the same way on every host, whatever its locale. */
const compareText = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
};

/** Whole minutes between two times, whichever comes first; for display, not for the limits. */
const minutesApartOf = ({ from, to }: { from: number; to: number }): number =>
  Math.floor(Math.abs(to - from) / MINUTE_MS);

/** The limits compare milliseconds, so 30m59s is not inside a 30 minute window. */
const isWithinMinutes = ({
  from,
  to,
  minutes,
}: {
  from: number;
  to: number;
  minutes: number;
}): boolean => Math.abs(to - from) <= minutes * MINUTE_MS;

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
  fanInKnown,
  maxFanIn,
}: {
  signal: JoinSignal;
  member: JoinMember;
  edges: readonly DependencyEdge[];
  fanIn: ReadonlyMap<string, ReadonlySet<string>>;
  /** Whether `fanIn` was counted over a complete map; otherwise it undercounts. */
  fanInKnown: boolean;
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

  // The same entity by a shared node takes a signal about that one node, a service member, and a
  // node that few services depend on (the same cap as `shared_dependency`). The cap needs the
  // whole map: without it a hub looks unused. Every other shared node is only worth asking about,
  // a hub over the cap included: when it fails its callers name it, so the pair is not dropped.
  const sharedNodes = signalNodes.filter((node) => memberNodes.includes(node));
  if (matches.length === 0 && sharedNodes.length > 0) {
    const [sharedNode] = sharedNodes;
    if (signalNodes.length > 1 || memberEntity.type !== 'service' || !fanInKnown) {
      matches.push({
        relation: 'shared_node',
        via: sharedNode,
        reason: `The signal and a member of the event both name ${sharedNode}, which is not enough to say they are about the same thing.`,
      });
    } else if ((fanIn.get(sharedNode)?.size ?? 0) <= maxFanIn) {
      matches.push({
        relation: 'same_entity',
        via: sharedNode,
        reason: `The signal and a member of the event are both about ${sharedNode}.`,
      });
    } else {
      matches.push({
        relation: 'shared_node',
        via: sharedNode,
        reason: `The signal and a member of the event both name ${sharedNode}, but more than ${maxFanIn} services depend on it, so naming it is not enough to say they are about the same thing.`,
      });
    }
  }

  // Only a service signal, and only a member about the source itself: a source-level signal does
  // not join a service member this way. The window counts from that member's own last activity, so
  // services it absorbed do not keep it open.
  if (entity.type === 'service' && memberEntity.type === 'source' && memberNodes.length === 0) {
    matches.push({
      relation: 'source_wide_event',
      via: member.source_id,
      reason: `${entity.name} is a service of the source, and a member of the event is about the source itself.`,
      anchor: member.last_seen,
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
  fanInKnown,
  settings,
}: {
  signal: JoinSignal;
  event: JoinEvent;
  edges: readonly DependencyEdge[];
  fanIn: ReadonlyMap<string, ReadonlySet<string>>;
  fanInKnown: boolean;
  settings: JoinSettings;
}): JoinCandidate | undefined => {
  const startedAt = event.reopened_at ?? event.created_at;
  // An event opened after the signal's bucket did not exist for it to join.
  if (startedAt > signal.bucket_end) {
    return undefined;
  }
  if (
    !isWithinMinutes({
      from: startedAt,
      to: signal.bucket_end,
      minutes: settings.max_event_age_minutes,
    })
  ) {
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

  const [best] = sameSourceMembers
    .flatMap((member) =>
      getRelationMatches({
        signal,
        member,
        edges,
        fanIn,
        fanInKnown,
        maxFanIn: settings.max_shared_dependency_fan_in,
      })
    )
    .map((match) => {
      const from = match.anchor ?? lastActivity;
      return {
        match,
        from,
        minutesApart: minutesApartOf({ from, to: signal.bucket_end }),
      };
    })
    .filter(({ match, from }) => {
      const window = settings.window_minutes[match.relation];
      return window > 0 && isWithinMinutes({ from, to: signal.bucket_end, minutes: window });
    })
    .sort(
      (a, b) =>
        JOIN_RELATION_SCORE[b.match.relation] - JOIN_RELATION_SCORE[a.match.relation] ||
        compareText(a.match.via, b.match.via) ||
        a.minutesApart - b.minutesApart
    );
  if (!best) {
    return undefined;
  }
  const { match, minutesApart } = best;
  return {
    event_id: event.event_id,
    relation: match.relation,
    via: match.via,
    minutes_apart: minutesApart,
    score: JOIN_RELATION_SCORE[match.relation],
    reasons: [match.reason],
  };
};

/**
 * Lists the open events a breached signal could join, best first, using exact relations within the
 * signal's own source; it decides nothing (#2075 and the triager do).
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
  const fanInKnown = topology.status === 'read' && topology.coverage === 'complete';

  const candidates = openEvents
    .filter(({ members }) => members.length > 0)
    .flatMap((event) => {
      const candidate = getCandidate({ signal, event, edges, fanIn, fanInKnown, settings });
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
