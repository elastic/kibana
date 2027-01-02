/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { JOURNEY_EXIT_NODE_ID, type JourneyNodeRef } from '../../../common/journeys';
import { filterJourneyMoves, journeyMovesCsv, sortJourneyMoves } from './journey_moves_table';
import { describeJourneyNode, type JourneyMove } from './to_journey_chart';
import type { JourneyMovesView } from './use_journey_insights_state';

const move = (
  source: string,
  target: string,
  patch: Partial<JourneyMove> = {},
  offset = 0
): JourneyMove => ({
  source: { offset, id: source },
  target: { offset: offset + 1, id: target },
  sessions: 10,
  stepSessions: 20,
  share: 0.5,
  wentBack: 0,
  ...patch,
});

const describeNode = ({ id }: JourneyNodeRef) => describeJourneyNode(id);
const ALL: JourneyMovesView = { search: '', boundaryOnly: false, wentBackOnly: false };

describe('filterJourneyMoves', () => {
  const moves = [
    move('page:/cart', 'page:/checkout', { sessions: 30 }),
    move('page:/cart', JOURNEY_EXIT_NODE_ID, { sessions: 3 }),
    move('page:/checkout', 'click:#pay', { wentBack: 2 }, 1),
  ];
  const targetsOf = (view: Partial<JourneyMovesView>) =>
    filterJourneyMoves(moves, { ...ALL, ...view }, describeNode).map(({ target }) => target.id);

  it('keeps the moves to or from a step whose name has the text, in any case', () => {
    expect(targetsOf({ search: '  CHECKOUT ' })).toEqual(['page:/checkout', 'click:#pay']);
    expect(targetsOf({ search: '#pay' })).toEqual(['click:#pay']);
    expect(targetsOf({})).toHaveLength(3);
  });

  it('keeps the moves of a pair of columns, and those of enough sessions', () => {
    expect(targetsOf({ column: 1 })).toEqual(['click:#pay']);
    expect(targetsOf({ minSessions: 10 })).toEqual(['page:/checkout', 'click:#pay']);
  });

  it('keeps only the moves where sessions ended, or went back, when asked to', () => {
    expect(targetsOf({ boundaryOnly: true })).toEqual([JOURNEY_EXIT_NODE_ID]);
    expect(targetsOf({ wentBackOnly: true })).toEqual(['click:#pay']);
    expect(targetsOf({ boundaryOnly: true, search: 'checkout' })).toEqual([]);
  });
});

describe('sortJourneyMoves', () => {
  const moves = [
    move('page:/a', 'page:/b', { jsErrors: 0.1, sessions: 5 }),
    move('page:/a', 'page:/c', { jsErrors: null, sessions: 50 }),
    move('page:/a', 'page:/d', { jsErrors: 0.4, sessions: 7 }),
    move('page:/a', 'page:/e', { sessions: 9 }),
  ];
  const targetsOf = (sort?: JourneyMovesView['sort']) =>
    sortJourneyMoves(moves, sort).map(({ target }) => target.id);

  it('keeps the order it was given without a sort', () => {
    expect(targetsOf()).toEqual(['page:/b', 'page:/c', 'page:/d', 'page:/e']);
  });

  it('sorts by a column either way, the moves without a value of it last', () => {
    expect(targetsOf({ field: 'jsErrors', direction: 'desc' })).toEqual([
      'page:/d',
      'page:/b',
      'page:/c',
      'page:/e',
    ]);
    expect(targetsOf({ field: 'jsErrors', direction: 'asc' })).toEqual([
      'page:/b',
      'page:/d',
      'page:/c',
      'page:/e',
    ]);
    expect(targetsOf({ field: 'sessions', direction: 'desc' })[0]).toBe('page:/c');
  });
});

describe('journeyMovesCsv', () => {
  it('writes a row a move, with its columns, steps, numbers and a dash for nothing', () => {
    const csv = journeyMovesCsv(
      [
        move('page:/cart', 'click:=HYPERLINK("x")', {
          medianMs: 4321.6,
          p75Ms: 9000,
          jsErrors: 0.123456,
          frustration: null,
          wentBack: 2,
          before: { sessions: 4, share: 0.4 },
          shareChange: 10,
        }),
      ],
      { describe: describeNode, columnTitleOf: (offset) => `Column ${offset}` }
    );

    expect(csv.split('\r\n')).toEqual([
      'Columns,From,To,Sessions,Share,Median time (ms),p75 time (ms),JS errors,Frustration,Went back,Share before,Change (pp)',
      // A name that starts like a formula is kept from being read as one.
      `Column 0 → Column 1,/cart,"'=HYPERLINK(""x"")",10,0.5,4322,9000,0.1235,,2,0.4,10`,
    ]);
  });
});
