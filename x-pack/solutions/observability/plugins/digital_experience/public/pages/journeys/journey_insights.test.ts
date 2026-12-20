/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { JOURNEY_EXIT_NODE_ID, type JourneyNodeRef } from '../../../common/journeys';
import { filterJourneyMoves, formatStepTime } from './journey_insights';
import { describeJourneyNode } from './to_journey_chart';

describe('formatStepTime', () => {
  it.each([
    [850, '850 ms'],
    [7_594, '7.59 s'],
    [52_400, '52.40 s'],
    [85_000, '1.4 min'],
  ])('says %p ms as %p', (ms, text) => {
    expect(formatStepTime(ms)).toBe(text);
  });
});

describe('filterJourneyMoves', () => {
  const move = (source: string, target: string) => ({
    source: { offset: 0, id: source },
    target: { offset: 1, id: target },
    sessions: 1,
    stepSessions: 2,
  });
  const moves = [
    move('page:/cart', 'page:/checkout'),
    move('page:/cart', JOURNEY_EXIT_NODE_ID),
    move('page:/checkout', 'click:#pay'),
  ];
  const describeNode = ({ id }: JourneyNodeRef) => describeJourneyNode(id);
  const targetsOf = (search: string, boundaryOnly: boolean) =>
    filterJourneyMoves(moves, { search, boundaryOnly, describe: describeNode }).map(
      ({ target }) => target.id
    );

  it('keeps the moves to or from a step whose name has the text, in any case', () => {
    expect(targetsOf('  CHECKOUT ', false)).toEqual(['page:/checkout', 'click:#pay']);
    expect(targetsOf('#pay', false)).toEqual(['click:#pay']);
    expect(targetsOf('', false)).toHaveLength(3);
  });

  it('keeps only the moves where sessions ended when asked to', () => {
    expect(targetsOf('', true)).toEqual([JOURNEY_EXIT_NODE_ID]);
    expect(targetsOf('checkout', true)).toEqual([]);
  });
});
