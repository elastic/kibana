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
  ACTIVITY_NODE_KIND,
  ACTIVITY_STATUS,
  deriveActivityStatus,
  type ActivityNodeKind,
  type ActivityStatus,
} from './activity_status';
import {
  NODE_ACTIVITY_DATA,
  NODE_ACTIVITY_LOADING,
  NODE_ACTIVITY_NONE,
  NODE_ACTIVITY_STATE,
  type NodeActivityState,
} from './node_activity_state';

const { somethingWentWrong, loading, running, waiting, noData } = ACTIVITY_STATUS;
const { unitComponent, source } = ACTIVITY_NODE_KIND;
const { up, down, noHeartbeat } = LIVENESS_STATE;
const { failed, pending, notFound } = HEALTH_REQUEST_STATE;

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
  nodeKind: ActivityNodeKind;
  health: UnitHealth[];
  isNew: boolean[];
  expected: ActivityStatus;
}

/** Each case checks its status for every listed health and every listed value of `isNew`. */
const expectStatuses = (activity: NodeActivityState) => (testCase: Case) => {
  const { nodeKind, health, isNew, expected } = testCase;

  for (const healthValue of health) {
    for (const isNewValue of isNew) {
      expect({
        health: healthValue,
        isNew: isNewValue,
        status: deriveActivityStatus({
          nodeKind,
          health: healthValue,
          activity,
          isNew: isNewValue,
        }),
      }).toEqual({ health: healthValue, isNew: isNewValue, status: expected });
    }
  }
};

describe('deriveActivityStatus', () => {
  describe('stats loading', () => {
    it.each<Case>([
      {
        name: 'unit component, unit not down',
        nodeKind: unitComponent,
        health: NOT_DOWN,
        isNew: EITHER,
        expected: loading,
      },
      {
        name: 'unit component, unit down',
        nodeKind: unitComponent,
        health: [down],
        isNew: EITHER,
        expected: somethingWentWrong,
      },
      {
        name: 'source, any unit health',
        nodeKind: source,
        health: ANY_HEALTH,
        isNew: EITHER,
        expected: loading,
      },
    ])('$name', expectStatuses(NODE_ACTIVITY_LOADING));
  });

  describe('no data', () => {
    it.each<Case>([
      {
        name: 'unit component, unit answered and not down, not new',
        nodeKind: unitComponent,
        health: SETTLED,
        isNew: [false],
        expected: noData,
      },
      {
        name: 'unit component, unit answered and not down, new',
        nodeKind: unitComponent,
        health: SETTLED,
        isNew: [true],
        expected: waiting,
      },
      {
        name: 'unit component, no health response yet',
        nodeKind: unitComponent,
        health: [pending],
        isNew: EITHER,
        expected: loading,
      },
      {
        name: 'unit component, unit down',
        nodeKind: unitComponent,
        health: [down],
        isNew: EITHER,
        expected: somethingWentWrong,
      },
      {
        name: 'source, not new, any unit health',
        nodeKind: source,
        health: ANY_HEALTH,
        isNew: [false],
        expected: noData,
      },
      {
        name: 'source, new, any unit health',
        nodeKind: source,
        health: ANY_HEALTH,
        isNew: [true],
        expected: waiting,
      },
    ])('$name', expectStatuses(NODE_ACTIVITY_NONE));
  });

  describe('data', () => {
    it.each<Case>([
      {
        name: 'unit component, unit not down',
        nodeKind: unitComponent,
        health: NOT_DOWN,
        isNew: EITHER,
        expected: running,
      },
      {
        name: 'unit component, unit down',
        nodeKind: unitComponent,
        health: [down],
        isNew: EITHER,
        expected: somethingWentWrong,
      },
      {
        name: 'source, any unit health',
        nodeKind: source,
        health: ANY_HEALTH,
        isNew: EITHER,
        expected: running,
      },
    ])('$name', expectStatuses(NODE_ACTIVITY_DATA));
  });

  describe('stats failed', () => {
    it.each<Case>([
      {
        name: 'unit component, any unit health',
        nodeKind: unitComponent,
        health: ANY_HEALTH,
        isNew: EITHER,
        expected: somethingWentWrong,
      },
      {
        name: 'source, any unit health',
        nodeKind: source,
        health: ANY_HEALTH,
        isNew: EITHER,
        expected: somethingWentWrong,
      },
    ])('$name', expectStatuses(ERROR));
  });
});
