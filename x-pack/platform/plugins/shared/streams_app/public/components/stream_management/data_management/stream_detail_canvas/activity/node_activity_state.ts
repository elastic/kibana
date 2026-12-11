/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SLOT_STATS_STATUS,
  type SlotStats,
} from '../../../../unit_stats/state_management/get_slot_stats';
import type { StatsEntry } from '../../../../unit_stats/state_management/types';
import { STATS_REQUEST_FAILED_ERROR_CODE } from '../../../../../services/unit_stats_client/map_stats_response';
import { STATS_STATUS } from '../../../../../services/unit_stats_client/types';

/**
 * What the stats say about the activity of a node in the window.
 * - `loading`: the stats of the node are not in yet.
 * - `none`: no items in the window. A missing rate and a rate of zero are the same.
 * - `rejecting`: no items in the window, but requests arrive and fail. The node is not idle.
 * - `data`: items in the window.
 * - `error`: the stats could not be loaded, and there are no earlier values.
 */
export const NODE_ACTIVITY_STATE = {
  loading: 'loading',
  none: 'none',
  rejecting: 'rejecting',
  data: 'data',
  error: 'error',
} as const;

export type NodeActivityState =
  | { state: typeof NODE_ACTIVITY_STATE.loading }
  | { state: typeof NODE_ACTIVITY_STATE.none }
  | { state: typeof NODE_ACTIVITY_STATE.rejecting }
  | { state: typeof NODE_ACTIVITY_STATE.data }
  | { state: typeof NODE_ACTIVITY_STATE.error; code: string; reason: string };

export const NODE_ACTIVITY_LOADING: NodeActivityState = { state: NODE_ACTIVITY_STATE.loading };
export const NODE_ACTIVITY_NONE: NodeActivityState = { state: NODE_ACTIVITY_STATE.none };
export const NODE_ACTIVITY_REJECTING: NodeActivityState = { state: NODE_ACTIVITY_STATE.rejecting };
export const NODE_ACTIVITY_DATA: NodeActivityState = { state: NODE_ACTIVITY_STATE.data };

/** What a node reads from its stats to tell whether items arrived. */
export interface StatsActivity {
  /** The rate of the items that count: the accepted rate of a source, the incoming rate of a destination. */
  rate: number | null;
  /** No item is accepted, but requests arrive and fail. Only a source can tell this apart from idle. */
  isRejecting?: boolean;
}

const fromStats = ({ rate, isRejecting = false }: StatsActivity): NodeActivityState => {
  if (rate !== null && rate > 0) return NODE_ACTIVITY_DATA;
  return isRejecting ? NODE_ACTIVITY_REJECTING : NODE_ACTIVITY_NONE;
};

/**
 * The activity of a source, destination or processor from its stats entry. `getStatsActivity` says
 * whether items arrived, and whether requests are failing while none do. A `stale` entry still has
 * its last values, so it reads like a `ready` one.
 */
export const getNodeActivityState = <TStats>(
  entry: StatsEntry<TStats> | undefined,
  getStatsActivity: (stats: TStats) => StatsActivity
): NodeActivityState => {
  if (!entry || entry.status === STATS_STATUS.loading) return NODE_ACTIVITY_LOADING;

  switch (entry.status) {
    case STATS_STATUS.noData:
      return NODE_ACTIVITY_NONE;
    case STATS_STATUS.error:
      return {
        state: NODE_ACTIVITY_STATE.error,
        code: entry.error?.code ?? STATS_REQUEST_FAILED_ERROR_CODE,
        reason: entry.error?.reason ?? '',
      };
    default: {
      if (!entry.stats) return NODE_ACTIVITY_NONE;
      const stats = getStatsActivity(entry.stats);
      // A partial result without the rate has lost the number the node is built around, so it reads
      // like a failed query. A rate of zero is a value, and a rejecting node is not idle.
      if (entry.error && stats.rate === null && !stats.isRejecting) {
        return {
          state: NODE_ACTIVITY_STATE.error,
          code: entry.error.code,
          reason: entry.error.reason,
        };
      }
      return fromStats(stats);
    }
  }
};

/**
 * The activity of a processing node from the stats of its slot. A slot with no saved processors has
 * nothing to measure, so it has no activity to read, and the node shows no status.
 */
export const getSlotActivityState = (
  slot: SlotStats,
  hasProcessors: boolean
): NodeActivityState | null => {
  if (!hasProcessors) return null;

  switch (slot.status) {
    case SLOT_STATS_STATUS.unknown:
      return NODE_ACTIVITY_LOADING;
    case SLOT_STATS_STATUS.error:
      return { state: NODE_ACTIVITY_STATE.error, code: slot.errorCode, reason: slot.errorReason };
    default:
      return fromStats({ rate: slot.eventsRate });
  }
};
