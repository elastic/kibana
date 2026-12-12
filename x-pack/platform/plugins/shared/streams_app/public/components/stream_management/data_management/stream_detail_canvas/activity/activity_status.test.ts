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
import { ACTIVITY_STATUS, deriveActivityStatus, type ActivityStatus } from './activity_status';
import {
  COMPONENT_WITH_ACTIVITY_KIND,
  type ComponentWithActivityKind,
} from './component_with_activity_kind';
import {
  NODE_ACTIVITY_DATA,
  NODE_ACTIVITY_LOADING,
  NODE_ACTIVITY_NONE,
  NODE_ACTIVITY_REJECTING,
  NODE_ACTIVITY_STATE,
  type NodeActivityState,
} from './node_activity_state';

const { somethingWentWrong, loading, running, waiting, noData } = ACTIVITY_STATUS;
const { up, down, noHeartbeat } = LIVENESS_STATE;
const { failed, pending, notFound } = HEALTH_REQUEST_STATE;

/** Destinations and processing nodes run in the unit collector. */
const UNIT_COMPONENTS: ComponentWithActivityKind[] = [
  COMPONENT_WITH_ACTIVITY_KIND.destination,
  COMPONENT_WITH_ACTIVITY_KIND.processing,
];
/** A source is counted by the ingest collector, apart from the unit. */
const SOURCE: ComponentWithActivityKind[] = [COMPONENT_WITH_ACTIVITY_KIND.source];

const ERROR: NodeActivityState = {
  state: NODE_ACTIVITY_STATE.error,
  code: 'unavailable',
  reason: 'Elasticsearch is unavailable',
};

const ANY_HEALTH: UnitHealth[] = [up, down, noHeartbeat, failed, pending, notFound];
const NOT_DOWN: UnitHealth[] = [up, noHeartbeat, failed, pending, notFound];
/** The healths that say nothing against a node with no data: a settled answer that is not down. */
const SETTLED: UnitHealth[] = [up, noHeartbeat, failed, notFound];
const EITHER = [false, true];

interface Case {
  name: string;
  componentKinds: ComponentWithActivityKind[];
  health: UnitHealth[];
  isAwaitingActivity: boolean[];
  expected: ActivityStatus;
}

/** Each case checks its status for every listed kind, health and value of `isAwaitingActivity`. */
const expectStatuses = (activity: NodeActivityState) => (testCase: Case) => {
  const { componentKinds, health, isAwaitingActivity, expected } = testCase;

  for (const componentKind of componentKinds) {
    for (const healthValue of health) {
      for (const awaitingValue of isAwaitingActivity) {
        expect({
          componentKind,
          health: healthValue,
          isAwaitingActivity: awaitingValue,
          status: deriveActivityStatus({
            componentKind,
            health: healthValue,
            activity,
            isAwaitingActivity: awaitingValue,
          }),
        }).toEqual({
          componentKind,
          health: healthValue,
          isAwaitingActivity: awaitingValue,
          status: expected,
        });
      }
    }
  }
};

describe('deriveActivityStatus', () => {
  describe('stats loading', () => {
    it.each<Case>([
      {
        name: 'unit component, unit not down',
        componentKinds: UNIT_COMPONENTS,
        health: NOT_DOWN,
        isAwaitingActivity: EITHER,
        expected: loading,
      },
      {
        name: 'unit component, unit down',
        componentKinds: UNIT_COMPONENTS,
        health: [down],
        isAwaitingActivity: EITHER,
        expected: somethingWentWrong,
      },
      {
        name: 'source, any unit health',
        componentKinds: SOURCE,
        health: ANY_HEALTH,
        isAwaitingActivity: EITHER,
        expected: loading,
      },
    ])('$name', expectStatuses(NODE_ACTIVITY_LOADING));
  });

  describe('no data', () => {
    it.each<Case>([
      {
        name: 'unit component, unit answered and not down, not awaiting activity',
        componentKinds: UNIT_COMPONENTS,
        health: SETTLED,
        isAwaitingActivity: [false],
        expected: noData,
      },
      {
        name: 'unit component, unit answered and not down, awaiting activity',
        componentKinds: UNIT_COMPONENTS,
        health: SETTLED,
        isAwaitingActivity: [true],
        expected: waiting,
      },
      {
        name: 'unit component, no health response yet',
        componentKinds: UNIT_COMPONENTS,
        health: [pending],
        isAwaitingActivity: EITHER,
        expected: loading,
      },
      {
        name: 'unit component, unit down',
        componentKinds: UNIT_COMPONENTS,
        health: [down],
        isAwaitingActivity: EITHER,
        expected: somethingWentWrong,
      },
      {
        name: 'source, not awaiting activity, any unit health',
        componentKinds: SOURCE,
        health: ANY_HEALTH,
        isAwaitingActivity: [false],
        expected: noData,
      },
      {
        name: 'source, awaiting activity, any unit health',
        componentKinds: SOURCE,
        health: ANY_HEALTH,
        isAwaitingActivity: [true],
        expected: waiting,
      },
    ])('$name', expectStatuses(NODE_ACTIVITY_NONE));
  });

  describe('data', () => {
    it.each<Case>([
      {
        name: 'unit component, unit not down',
        componentKinds: UNIT_COMPONENTS,
        health: NOT_DOWN,
        isAwaitingActivity: EITHER,
        expected: running,
      },
      {
        name: 'unit component, unit down',
        componentKinds: UNIT_COMPONENTS,
        health: [down],
        isAwaitingActivity: EITHER,
        expected: somethingWentWrong,
      },
      {
        name: 'source, any unit health',
        componentKinds: SOURCE,
        health: ANY_HEALTH,
        isAwaitingActivity: EITHER,
        expected: running,
      },
    ])('$name', expectStatuses(NODE_ACTIVITY_DATA));
  });

  describe('requests rejected, nothing accepted', () => {
    it.each<Case>([
      {
        name: 'unit component, unit not down, whether or not it is awaiting activity',
        componentKinds: UNIT_COMPONENTS,
        health: NOT_DOWN,
        isAwaitingActivity: EITHER,
        expected: noData,
      },
      {
        name: 'unit component, unit down',
        componentKinds: UNIT_COMPONENTS,
        health: [down],
        isAwaitingActivity: EITHER,
        expected: somethingWentWrong,
      },
      {
        name: 'source, any unit health, whether or not it is awaiting activity',
        componentKinds: SOURCE,
        health: ANY_HEALTH,
        isAwaitingActivity: EITHER,
        expected: noData,
      },
    ])('$name', expectStatuses(NODE_ACTIVITY_REJECTING));
  });

  describe('stats failed', () => {
    it.each<Case>([
      {
        name: 'unit component, any unit health',
        componentKinds: UNIT_COMPONENTS,
        health: ANY_HEALTH,
        isAwaitingActivity: EITHER,
        expected: somethingWentWrong,
      },
      {
        name: 'source, any unit health',
        componentKinds: SOURCE,
        health: ANY_HEALTH,
        isAwaitingActivity: EITHER,
        expected: somethingWentWrong,
      },
    ])('$name', expectStatuses(ERROR));
  });
});
