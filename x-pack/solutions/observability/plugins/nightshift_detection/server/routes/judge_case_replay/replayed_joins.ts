/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// TEMPORARY (#2080): debug view of join scoring on replayed cases; remove with its call site.

import type { Logger } from '@kbn/core/server';
import type { IDependencyMap } from '../../../common/dependency_map';
import type { DetectionSignal } from '../../../common/detection_signal';
import type {
  JoinReplay,
  JoinReplayOutcome,
  JoinReplayStandIn,
} from '../../../common/judge_case_replay';
import type {
  JoinDependencies,
  JoinEvent,
  JoinScoring,
  JoinSettings,
  JoinSignal,
} from '../../../common/join_candidates';
import { getErrorMessage } from '../../lib/errors/get_error_message';
import { JOIN_SETTINGS } from '../../lib/triage/joins/constants';
import { getLinkedNodes } from '../../lib/triage/joins/get_nodes';
import { readJoinDependencies } from '../../lib/triage/joins/read_join_dependencies';
import { scoreJoinCandidates } from '../../lib/triage/joins/score_join_candidates';

/** The same relations with no window and no age limit, to tell "outside its window" from "no relation". */
const UNLIMITED_SETTINGS: JoinSettings = {
  ...JOIN_SETTINGS,
  window_minutes: {
    same_entity: Infinity,
    ki_edge: Infinity,
    shared_dependency: Infinity,
    same_source: Infinity,
  },
  max_event_age_minutes: Infinity,
};

const isBreachedInSource = (signal: DetectionSignal): boolean =>
  signal.status === 'breached' && Boolean(signal.data.source_id);

/** The nodes of each signal by `group_hash`: its linked ids that the topology has. */
type NodesByGroup = ReadonlyMap<string, string[]>;

const toJoinSignal = (
  { data, group_hash: groupHash }: DetectionSignal,
  nodes: NodesByGroup
): JoinSignal => ({
  source_id: data.source_id ?? '',
  entity: data.entity,
  nodes: nodes.get(groupHash) ?? [],
  bucket_end: data.bucket_end,
});

/** The signal as an open event of one member, last seen in its own bucket. */
const toJoinEvent = (signal: DetectionSignal, nodes: NodesByGroup): JoinEvent => ({
  event_id: signal.group_hash,
  created_at: signal.data.bucket_end,
  members: [
    {
      source_id: signal.data.source_id ?? '',
      entity: signal.data.entity,
      nodes: nodes.get(signal.group_hash) ?? [],
      last_seen: signal.data.bucket_end,
    },
  ],
});

const getOutcome = ({
  signal,
  other,
  scoring,
  unlimited,
}: {
  signal: DetectionSignal;
  other: DetectionSignal;
  scoring: JoinScoring;
  unlimited: JoinScoring;
}): JoinReplayOutcome => {
  const candidate = scoring.candidates.find(({ event_id: id }) => id === other.group_hash);
  if (candidate) {
    return {
      kind: 'candidate',
      relation: candidate.relation,
      via: candidate.via,
      minutes_apart: candidate.minutes_apart,
      reason: candidate.reasons[0] ?? '',
    };
  }
  if (other.data.source_id !== signal.data.source_id) {
    return { kind: 'other_source' };
  }
  const related = unlimited.candidates.find(({ event_id: id }) => id === other.group_hash);
  if (related) {
    return {
      kind: 'outside_window',
      relation: related.relation,
      via: related.via,
      minutes_apart: related.minutes_apart,
      window_minutes: JOIN_SETTINGS.window_minutes[related.relation],
    };
  }
  return { kind: 'no_relation' };
};

const OUTCOME_ORDER: Record<JoinReplayOutcome['kind'], number> = {
  candidate: 0,
  outside_window: 1,
  no_relation: 2,
  newer: 3,
  other_source: 4,
};

/**
 * A signal joins the events that exist when it is processed, so a stand-in whose bucket ends after
 * the signal's is not one; read as an event it would show 0 minutes apart and a false candidate.
 */
const isNewerThan = ({ signal, other }: { signal: DetectionSignal; other: DetectionSignal }) =>
  other.data.bucket_end > signal.data.bucket_end;

const replayJoinsOf = async ({
  signal,
  others,
  nodes,
  dependencyMap,
  logger,
}: {
  signal: DetectionSignal;
  others: DetectionSignal[];
  nodes: NodesByGroup;
  dependencyMap: IDependencyMap;
  logger: Logger;
}): Promise<JoinReplay> => {
  if (signal.status !== 'breached') {
    return { skipped: `Only a breached signal joins an event. This one is ${signal.status}.` };
  }
  if (!signal.data.source_id) {
    return { skipped: 'The signal has no source, and events join only within their source.' };
  }

  const joinSignal = toJoinSignal(signal, nodes);
  const openEvents = others
    .filter((other) => !isNewerThan({ signal, other }))
    .map((other) => toJoinEvent(other, nodes));
  let dependencies: JoinDependencies | undefined;
  try {
    dependencies = await readJoinDependencies({
      map: dependencyMap,
      signal: joinSignal,
      openEvents,
    });
  } catch (error) {
    logger.warn(
      `Could not read the dependencies for the joins of "${signal.data.title}": ${getErrorMessage(error)}`
    );
  }

  const scoring = scoreJoinCandidates({ signal: joinSignal, openEvents, dependencies });
  const unlimited = scoreJoinCandidates({
    signal: joinSignal,
    openEvents,
    dependencies,
    settings: UNLIMITED_SETTINGS,
  });
  const order = new Map(scoring.candidates.map(({ event_id: id }, index) => [id, index]));
  const standIns = others
    .map((other): JoinReplayStandIn => {
      const { entity, strategy, title, source_id: sourceId } = other.data;
      return {
        group_hash: other.group_hash,
        title,
        strategy,
        entity,
        source_id: sourceId ?? '',
        outcome: isNewerThan({ signal, other })
          ? { kind: 'newer' }
          : getOutcome({ signal, other, scoring, unlimited }),
      };
    })
    .map((standIn, index) => ({ standIn, index, rank: order.get(others[index].group_hash) }))
    .sort(
      (a, b) =>
        OUTCOME_ORDER[a.standIn.outcome.kind] - OUTCOME_ORDER[b.standIn.outcome.kind] ||
        (a.rank ?? 0) - (b.rank ?? 0) ||
        a.index - b.index
    )
    .map(({ standIn }) => standIn);

  return { topology: scoring.topology, stand_ins: standIns };
};

/**
 * A linked id is a feature id, not always a topology node name. An id is kept unless the topology
 * says it has no node of that name; an unreadable topology keeps every id.
 */
const resolveNodes = async ({
  signals,
  dependencyMap,
  logger,
}: {
  signals: DetectionSignal[];
  dependencyMap: IDependencyMap;
  logger: Logger;
}): Promise<NodesByGroup> => {
  const known = new Map<string, Promise<boolean>>();
  const isInTopology = ({ node, sourceId }: { node: string; sourceId: string }) => {
    const key = `${sourceId}\u0000${node}`;
    const cached = known.get(key);
    if (cached) {
      return cached;
    }
    const read = dependencyMap
      .edgesOf({ service: node, sourceId })
      .then(({ in_topology: inTopology }) => inTopology !== false)
      .catch((error) => {
        logger.warn(`Could not look up "${node}" in the topology: ${getErrorMessage(error)}`);
        return true;
      });
    known.set(key, read);
    return read;
  };

  const entries = await Promise.all(
    signals.map(async ({ group_hash: groupHash, data }): Promise<[string, string[]]> => {
      const sourceId = data.source_id ?? '';
      const linked = getLinkedNodes(data.details);
      const kept = await Promise.all(linked.map((node) => isInTopology({ node, sourceId })));
      return [groupHash, linked.filter((_, index) => kept[index])];
    })
  );
  return new Map(entries);
};

/**
 * What join scoring lists for each replayed signal, in order. No engine events exist yet, so every
 * other breached signal of the replay stands in as an open event of one member. The dependency
 * edges are read through the same helper the engine will use. A signal that cannot join has a
 * `skipped` reason instead.
 */
export const replayJoins = async ({
  signals,
  dependencyMap,
  logger,
}: {
  signals: DetectionSignal[];
  dependencyMap: IDependencyMap;
  logger: Logger;
}): Promise<JoinReplay[]> => {
  const nodes = await resolveNodes({ signals, dependencyMap, logger });
  return Promise.all(
    signals.map((signal, index) =>
      replayJoinsOf({
        signal,
        others: signals.filter(
          (other, otherIndex) => otherIndex !== index && isBreachedInSource(other)
        ),
        nodes,
        dependencyMap,
        logger,
      })
    )
  );
};
