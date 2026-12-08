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
 * - `unitComponent`: a processing node or a destination. It runs in the unit collector, so the
 *   health of the unit applies to it.
 * - `source`: counted by the ingest collector, apart from the unit, so the health of the unit does
 *   not change what it says.
 */
export const ACTIVITY_NODE_KIND = {
  unitComponent: 'unitComponent',
  source: 'source',
} as const;

export type ActivityNodeKind = (typeof ACTIVITY_NODE_KIND)[keyof typeof ACTIVITY_NODE_KIND];

/**
 * The status of a node, from the health of the unit, the activity the stats show, and whether a
 * save in this session just added the node. Exactly one status matches any input.
 *
 * - A down unit and a failed measurement are red. A down unit overrides the data, because the
 *   window still holds rows for a while after the unit stops.
 * - Otherwise data is Running, and a node still waiting for its first stats is Loading.
 * - With no data, a unit component is Loading until the first health response arrives. After that,
 *   `up`, `no_heartbeat`, `failed` and `notFound` read the same: Waiting for a new node, else No data.
 */
export const deriveActivityStatus = ({
  nodeKind,
  health,
  activity,
  isNew,
}: {
  nodeKind: ActivityNodeKind;
  health: UnitHealth;
  activity: NodeActivityState;
  isNew: boolean;
}): ActivityStatus => {
  const isUnitComponent = nodeKind === ACTIVITY_NODE_KIND.unitComponent;
  const isUnitDown = isUnitComponent && health === LIVENESS_STATE.down;

  if (isUnitDown || activity.state === NODE_ACTIVITY_STATE.error) {
    return ACTIVITY_STATUS.somethingWentWrong;
  }

  switch (activity.state) {
    case NODE_ACTIVITY_STATE.loading:
      return ACTIVITY_STATUS.loading;
    case NODE_ACTIVITY_STATE.data:
      return ACTIVITY_STATUS.running;
    case NODE_ACTIVITY_STATE.none:
      if (isUnitComponent && health === HEALTH_REQUEST_STATE.pending) {
        return ACTIVITY_STATUS.loading;
      }
      return isNew ? ACTIVITY_STATUS.waiting : ACTIVITY_STATUS.noData;
  }
};
