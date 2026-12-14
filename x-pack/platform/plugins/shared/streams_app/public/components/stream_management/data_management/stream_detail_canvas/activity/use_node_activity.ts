/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useUnitHealth } from '../../../../unit_stats/unit_health/unit_health_provider';
import {
  ACTIVITY_STATUS,
  deriveActivityStatus,
  isUnitDownForComponent,
  type ActivityStatus,
} from './activity_status';
import { UNIT_NOT_DETECTED_ERROR, type ActivityError } from './activity_status_line';
import type { ComponentWithActivityKind } from './component_with_activity_kind';
import { NODE_ACTIVITY_STATE, type NodeActivityState } from './node_activity_state';
import { useIsAwaitingActivity } from './use_is_awaiting_activity';

interface UseNodeActivityParams {
  componentKind: ComponentWithActivityKind;
  /** The id of a source or destination, or the node id of a processing slot. */
  id: string;
  /** What the stats say about the node. `null` when the node has nothing to measure. */
  activity: NodeActivityState | null;
}

interface NodeActivity {
  /** Unset when the node has nothing to measure, so it shows no status. */
  status: ActivityStatus | undefined;
  /** Why the node went wrong: a down unit, or the code and the reason of a failed measurement. */
  error: ActivityError | undefined;
  isRunning: boolean;
  isNoData: boolean;
}

const NO_ACTIVITY: NodeActivity = {
  status: undefined,
  error: undefined,
  isRunning: false,
  isNoData: false,
};

/**
 * The Activity status of a node, from its stats, the health of the unit, and whether it is still
 * waiting for its first activity after a save. The wait ends when the stats show activity. The
 * nodes differ in how they read their stats and in what they show for Running, and share the rest.
 */
export const useNodeActivity = ({
  componentKind,
  id,
  activity,
}: UseNodeActivityParams): NodeActivity => {
  const health = useUnitHealth();
  const isAwaitingActivity = useIsAwaitingActivity(
    componentKind,
    id,
    activity?.state === NODE_ACTIVITY_STATE.data ||
      activity?.state === NODE_ACTIVITY_STATE.rejecting
  );

  if (!activity) {
    return NO_ACTIVITY;
  }

  const status = deriveActivityStatus({ componentKind, health, activity, isAwaitingActivity });

  // A down unit is the cause, so it is the reason shown even when the stats failed as well.
  const getError = (): ActivityError | undefined => {
    if (isUnitDownForComponent(componentKind, health)) return UNIT_NOT_DETECTED_ERROR;
    if (activity.state === NODE_ACTIVITY_STATE.error) {
      return { code: activity.code, reason: activity.reason };
    }
    return undefined;
  };

  return {
    status,
    error: getError(),
    isRunning: status === ACTIVITY_STATUS.running,
    isNoData: status === ACTIVITY_STATUS.noData,
  };
};
