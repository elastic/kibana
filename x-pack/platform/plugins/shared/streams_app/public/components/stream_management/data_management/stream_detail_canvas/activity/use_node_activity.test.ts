/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import {
  LIVENESS_STATE,
  type UnitHealth,
} from '../../../../unit_stats/unit_health/unit_health_stream';
import { ACTIVITY_STATUS, type ActivityStatus } from './activity_status';
import {
  COMPONENT_WITH_ACTIVITY_KIND,
  type ComponentWithActivityKind,
} from './component_with_activity_kind';
import {
  NODE_ACTIVITY_DATA,
  NODE_ACTIVITY_LOADING,
  NODE_ACTIVITY_NONE,
  NODE_ACTIVITY_STATE,
  type NodeActivityState,
} from './node_activity_state';
import { useNodeActivity } from './use_node_activity';

const mockUseUnitHealth = jest.fn();
const mockUseIsAwaitingActivity = jest.fn();

jest.mock('../../../../unit_stats/unit_health/unit_health_provider', () => ({
  useUnitHealth: () => mockUseUnitHealth(),
}));

jest.mock('./use_is_awaiting_activity', () => ({
  useIsAwaitingActivity: (kind: string, id: string) => mockUseIsAwaitingActivity(kind, id),
}));

const { source, destination, processing } = COMPONENT_WITH_ACTIVITY_KIND;
const FAILED: NodeActivityState = {
  state: NODE_ACTIVITY_STATE.error,
  code: 'unavailable',
  reason: 'Elasticsearch is unavailable',
};

interface Options {
  health?: UnitHealth;
  isAwaitingActivity?: boolean;
  componentKind?: ComponentWithActivityKind;
}

const renderActivity = (
  activity: NodeActivityState | null,
  {
    health = LIVENESS_STATE.up,
    isAwaitingActivity = false,
    componentKind = destination,
  }: Options = {}
) => {
  mockUseUnitHealth.mockReturnValue(health);
  mockUseIsAwaitingActivity.mockReturnValue(isAwaitingActivity);
  return renderHook(() => useNodeActivity({ componentKind, id: 'es-prod', activity })).result
    .current;
};

beforeEach(() => {
  mockUseUnitHealth.mockReset();
  mockUseIsAwaitingActivity.mockReset();
});

describe('useNodeActivity', () => {
  it('asks whether the component is new, by its kind and id', () => {
    renderActivity(NODE_ACTIVITY_DATA, { componentKind: processing });

    expect(mockUseIsAwaitingActivity).toHaveBeenCalledWith(processing, 'es-prod');
  });

  it.each<[string, NodeActivityState, Options, ActivityStatus]>([
    ['data', NODE_ACTIVITY_DATA, {}, ACTIVITY_STATUS.running],
    ['no data', NODE_ACTIVITY_NONE, {}, ACTIVITY_STATUS.noData],
    [
      'no data on a new component',
      NODE_ACTIVITY_NONE,
      { isAwaitingActivity: true },
      ACTIVITY_STATUS.waiting,
    ],
    ['loading', NODE_ACTIVITY_LOADING, {}, ACTIVITY_STATUS.loading],
    ['a failed measurement', FAILED, {}, ACTIVITY_STATUS.somethingWentWrong],
    [
      'data on a unit that is down',
      NODE_ACTIVITY_DATA,
      { health: LIVENESS_STATE.down },
      ACTIVITY_STATUS.somethingWentWrong,
    ],
    [
      'data on a source when the unit is down',
      NODE_ACTIVITY_DATA,
      { health: LIVENESS_STATE.down, componentKind: source },
      ACTIVITY_STATUS.running,
    ],
  ])('gives the status for %s', (_description, activity, options, expected) => {
    expect(renderActivity(activity, options).status).toBe(expected);
  });

  it.each<[string, NodeActivityState, boolean, boolean]>([
    ['data', NODE_ACTIVITY_DATA, true, false],
    ['no data', NODE_ACTIVITY_NONE, false, true],
    ['loading', NODE_ACTIVITY_LOADING, false, false],
  ])('flags Running and No data for %s', (_description, activity, isRunning, isNoData) => {
    expect(renderActivity(activity)).toMatchObject({ isRunning, isNoData });
  });

  it('returns the code and the reason of a failed measurement', () => {
    expect(renderActivity(FAILED).error).toEqual({
      code: 'unavailable',
      reason: 'Elasticsearch is unavailable',
    });
  });

  it('returns no error when the measurement did not fail, even if the unit is down', () => {
    expect(
      renderActivity(NODE_ACTIVITY_DATA, { health: LIVENESS_STATE.down }).error
    ).toBeUndefined();
  });

  it('returns no status for a node with nothing to measure, even if the unit is down', () => {
    expect(renderActivity(null, { health: LIVENESS_STATE.down })).toEqual({
      status: undefined,
      error: undefined,
      isRunning: false,
      isNoData: false,
    });
  });
});
