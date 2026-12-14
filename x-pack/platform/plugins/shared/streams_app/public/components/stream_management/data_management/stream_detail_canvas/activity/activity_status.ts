/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  HEALTH_REQUEST_STATE,
  LIVENESS_STATE,
  type UnitHealth,
} from '../../../../unit_stats/unit_health/unit_health_stream';
import {
  COMPONENT_WITH_ACTIVITY_KIND,
  type ComponentWithActivityKind,
} from './component_with_activity_kind';
import { NODE_ACTIVITY_STATE, type NodeActivityState } from './node_activity_state';

/** What a node shows about its activity. */
export const ACTIVITY_STATUS = {
  somethingWentWrong: 'somethingWentWrong',
  loading: 'loading',
  running: 'running',
  waiting: 'waiting',
  noData: 'noData',
} as const;

export type ActivityStatus = (typeof ACTIVITY_STATUS)[keyof typeof ACTIVITY_STATUS];

/**
 * Whether a down unit makes a node red. A source is counted by the ingest collector, apart from
 * the unit, so the health of the unit does not change it.
 */
export const isUnitDownForComponent = (
  componentKind: ComponentWithActivityKind,
  health: UnitHealth
): boolean =>
  componentKind !== COMPONENT_WITH_ACTIVITY_KIND.source && health === LIVENESS_STATE.down;

/**
 * The status of a node, from the health of the unit, the activity the stats show, and whether the
 * node is still waiting for its first activity after a save. Exactly one status matches any input.
 *
 * A source is counted by the ingest collector, apart from the unit, so the health of the unit does
 * not change what it says. Destinations and processing nodes run in the unit collector, so it does.
 *
 * - A down unit and a failed measurement are red. A down unit overrides the data, because the
 *   window still holds rows for a while after the unit stops.
 * - Otherwise data is Running, and a node still waiting for its first stats is Loading.
 * - A node that rejects requests is not idle: it is never Waiting, and shows No data, with the
 *   node's own badge saying why. Like data, it is evidence, so the health of the unit does not
 *   change it, except for a down unit.
 * - With no data, a unit component is Loading until the first health response arrives. After that,
 *   `up`, `no_heartbeat`, `failed` and `notFound` read the same: Waiting for a node that is still
 *   waiting for its first activity, else No data.
 */
export const deriveActivityStatus = ({
  componentKind,
  health,
  activity,
  isAwaitingActivity,
}: {
  componentKind: ComponentWithActivityKind;
  health: UnitHealth;
  activity: NodeActivityState;
  isAwaitingActivity: boolean;
}): ActivityStatus => {
  const isUnitComponent = componentKind !== COMPONENT_WITH_ACTIVITY_KIND.source;

  if (
    isUnitDownForComponent(componentKind, health) ||
    activity.state === NODE_ACTIVITY_STATE.error
  ) {
    return ACTIVITY_STATUS.somethingWentWrong;
  }

  switch (activity.state) {
    case NODE_ACTIVITY_STATE.loading:
      return ACTIVITY_STATUS.loading;
    case NODE_ACTIVITY_STATE.data:
      return ACTIVITY_STATUS.running;
    case NODE_ACTIVITY_STATE.rejecting:
      return ACTIVITY_STATUS.noData;
    case NODE_ACTIVITY_STATE.none:
      if (isUnitComponent && health === HEALTH_REQUEST_STATE.pending) {
        return ACTIVITY_STATUS.loading;
      }
      return isAwaitingActivity ? ACTIVITY_STATUS.waiting : ACTIVITY_STATUS.noData;
  }
};
