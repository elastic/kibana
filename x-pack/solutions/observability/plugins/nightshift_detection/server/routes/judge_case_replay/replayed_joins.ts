/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// TEMPORARY (#2080): debug view of join scoring on replayed cases; remove with its call site.

import type { Logger } from '@kbn/core/server';
import type { IDependencyMap } from '../../../common/dependency_map';
import type { BaselineComparison } from '../../../common/baseline_comparison';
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
import { JOIN_DECISION_SETTINGS, JOIN_SETTINGS } from '../../lib/triage/joins/constants';
import { decideJoin } from '../../lib/triage/joins/decide_join';
import { readJoinDependencies } from '../../lib/triage/joins/read_join_dependencies';
import { scoreJoinCandidates } from '../../lib/triage/joins/score_join_candidates';
import type { NodesByGroup } from '../../lib/triage/joins/resolve_nodes';

/**
 * The same relations with no window, no age limit and no fan-in cap, to tell "outside its window"
 * and "over the fan-in cap" from "no relation".
 */
const UNLIMITED_SETTINGS: JoinSettings = {
  ...JOIN_SETTINGS,
  window_minutes: {
    same_entity: Infinity,
    source_wide_event: Infinity,
    ki_edge: Infinity,
    shared_node: Infinity,
    shared_dependency: Infinity,
    same_source: Infinity,
  },
  max_event_age_minutes: Infinity,
  max_shared_dependency_fan_in: Infinity,
};

/** The real fan-in cap with no window and no age limit, to name the relation a window left out. */
const WINDOWLESS_SETTINGS: JoinSettings = {
  ...UNLIMITED_SETTINGS,
  max_shared_dependency_fan_in: JOIN_SETTINGS.max_shared_dependency_fan_in,
};

const isBreachedInSource = (signal: DetectionSignal): boolean =>
  signal.status === 'breached' && Boolean(signal.data.source_id);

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
  uncapped,
  windowless,
}: {
  signal: DetectionSignal;
  other: DetectionSignal;
  scoring: JoinScoring;
  unlimited: JoinScoring;
  uncapped: JoinScoring;
  windowless: JoinScoring;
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
  if (!related) {
    return { kind: 'no_relation' };
  }
  // A candidate once only the fan-in cap is lifted: the cap alone left it out. Name the relation
  // it blocked, which `related` may not be when a stronger relation is only outside its window.
  const capped = uncapped.candidates.find(({ event_id: id }) => id === other.group_hash);
  if (capped) {
    return {
      kind: 'over_fan_in',
      relation: capped.relation,
      via: capped.via,
      minutes_apart: capped.minutes_apart,
      max_fan_in: JOIN_SETTINGS.max_shared_dependency_fan_in,
    };
  }
  // Scored with the real fan-in cap, so the relation is the one scoring would name.
  const outside =
    windowless.candidates.find(({ event_id: id }) => id === other.group_hash) ?? related;
  const windowMinutes = JOIN_SETTINGS.window_minutes[outside.relation];
  const { relation, via, minutes_apart: minutesApart } = outside;
  return {
    kind: 'outside_window',
    relation,
    via,
    minutes_apart: minutesApart,
    window_minutes: windowMinutes,
  };
};

const OUTCOME_ORDER: Record<JoinReplayOutcome['kind'], number> = {
  candidate: 0,
  over_fan_in: 1,
  outside_window: 2,
  no_relation: 3,
  newer: 4,
  other_source: 5,
};

/** A later stand-in is not an event yet (it would show 0 minutes apart); one minute's ties go by series. */
const isNewerThan = ({ signal, other }: { signal: DetectionSignal; other: DetectionSignal }) =>
  other.data.bucket_end === signal.data.bucket_end
    ? other.group_hash > signal.group_hash
    : other.data.bucket_end > signal.data.bucket_end;

const replayJoinsOf = async ({
  signal,
  others,
  nodes,
  comparisons,
  dependencyMap,
  logger,
}: {
  signal: DetectionSignal;
  others: DetectionSignal[];
  nodes: NodesByGroup;
  comparisons: ReadonlyMap<string, BaselineComparison>;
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
  const uncapped = scoreJoinCandidates({
    signal: joinSignal,
    openEvents,
    dependencies,
    settings: { ...JOIN_SETTINGS, max_shared_dependency_fan_in: Infinity },
  });
  const windowless = scoreJoinCandidates({
    signal: joinSignal,
    openEvents,
    dependencies,
    settings: WINDOWLESS_SETTINGS,
  });
  const order = new Map(scoring.candidates.map(({ event_id: id }, index) => [id, index]));
  const standIns = others
    .map((other): JoinReplayStandIn => {
      const { entity, strategy, title, source_id: sourceId } = other.data;
      const comparison = comparisons.get(other.group_hash);
      return {
        group_hash: other.group_hash,
        title,
        strategy,
        entity,
        source_id: sourceId ?? '',
        ...(comparison ? { comparison } : {}),
        outcome: isNewerThan({ signal, other })
          ? { kind: 'newer' }
          : getOutcome({ signal, other, scoring, unlimited, uncapped, windowless }),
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

  return {
    topology: scoring.topology,
    candidates: scoring.candidates,
    debug_decision: decideJoin({
      candidates: scoring.candidates,
      settings: JOIN_DECISION_SETTINGS,
    }),
    debug_decision_settings: JOIN_DECISION_SETTINGS,
    stand_ins: standIns,
  };
};

/**
 * What join scoring lists for each replayed signal, with every other breached signal standing in
 * as a one-member open event. `comparisons` (by `group_hash`) is shown, not scored.
 */
export const replayJoins = ({
  signals,
  nodes,
  comparisons = new Map(),
  dependencyMap,
  logger,
}: {
  signals: DetectionSignal[];
  nodes: NodesByGroup;
  comparisons?: ReadonlyMap<string, BaselineComparison>;
  dependencyMap: IDependencyMap;
  logger: Logger;
}): Promise<JoinReplay[]> =>
  Promise.all(
    signals.map((signal, index) =>
      replayJoinsOf({
        signal,
        others: signals.filter(
          (other, otherIndex) => otherIndex !== index && isBreachedInSource(other)
        ),
        nodes,
        comparisons,
        dependencyMap,
        logger,
      })
    )
  );
