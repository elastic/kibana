/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_ROUNDING_SCHEDULE_SEGMENTS } from '../../../common/constants';
import type { RoundingSchedule } from './rounding_schedule';
import {
  convergeRoundingSchedule,
  createRoundingSchedule,
  getCutover,
  isValidRoundingSchedule,
  toDatedSliIndexRounding,
} from './rounding_schedule';

const at = (iso: string) => new Date(iso);

describe('getCutover', () => {
  it.each([
    ['2026-12-03T10:00:00.000Z', '2027-01-01T00:00:00.000Z'],
    ['2026-12-25T00:00:00.000Z', '2027-01-01T00:00:00.000Z'],
    ['2026-12-25T00:00:00.001Z', '2027-02-01T00:00:00.000Z'],
    ['2026-12-31T23:59:59.999Z', '2027-02-01T00:00:00.000Z'],
    ['2027-02-01T00:00:00.000Z', '2027-03-01T00:00:00.000Z'],
  ])('at %s is %s', (now, cutover) => {
    expect(getCutover(at(now))).toBe(cutover);
  });
});

describe('toDatedSliIndexRounding', () => {
  it.each([
    ['monthly', 'M'],
    ['weekly', 'w'],
    ['daily', 'd'],
  ] as const)('maps %s to %s', (requested, rounding) => {
    expect(toDatedSliIndexRounding(requested, 'd')).toBe(rounding);
  });

  it('uses the automatic rounding when no rounding is requested', () => {
    expect(toDatedSliIndexRounding(undefined, 'w')).toBe('w');
  });
});

describe('createRoundingSchedule', () => {
  const now = at('2026-12-03T10:00:00.000Z');

  it('applies the chosen rounding to every document when no dated SLI index exists', () => {
    expect(createRoundingSchedule({ chosen: 'M', hasDatedIndices: false, now })).toEqual([
      { from: null, rounding: 'M' },
    ]);
  });

  it('keeps the legacy rounding until the cutover when dated SLI indices exist', () => {
    expect(createRoundingSchedule({ chosen: 'w', hasDatedIndices: true, now })).toEqual([
      { from: null, rounding: 'legacy' },
      { from: '2027-01-01T00:00:00.000Z', rounding: 'w' },
    ]);
  });
});

describe('convergeRoundingSchedule', () => {
  const now = at('2027-03-10T10:00:00.000Z');
  const nextDay = '2027-03-11T00:00:00.000Z';

  it('keeps the schedule when the last segment has the target rounding', () => {
    const schedule = [
      { from: null, rounding: 'legacy' as const },
      { from: '2027-01-01T00:00:00.000Z', rounding: 'M' as const },
    ];

    expect(convergeRoundingSchedule(schedule, 'M', now)).toBe(schedule);
  });

  it('appends a segment from the next UTC day when the last segment is in effect', () => {
    expect(
      convergeRoundingSchedule(
        [
          { from: null, rounding: 'legacy' },
          { from: '2027-01-01T00:00:00.000Z', rounding: 'M' },
        ],
        'd',
        now
      )
    ).toEqual([
      { from: null, rounding: 'legacy' },
      { from: '2027-01-01T00:00:00.000Z', rounding: 'M' },
      { from: nextDay, rounding: 'd' },
    ]);
  });

  it('appends a segment after a single segment with a null start', () => {
    expect(convergeRoundingSchedule([{ from: null, rounding: 'M' }], 'w', now)).toEqual([
      { from: null, rounding: 'M' },
      { from: nextDay, rounding: 'w' },
    ]);
  });

  it('changes a pending segment in place, keeping its start', () => {
    expect(
      convergeRoundingSchedule(
        [
          { from: null, rounding: 'legacy' },
          { from: '2027-04-01T00:00:00.000Z', rounding: 'M' },
        ],
        'd',
        now
      )
    ).toEqual([
      { from: null, rounding: 'legacy' },
      { from: '2027-04-01T00:00:00.000Z', rounding: 'd' },
    ]);
  });

  it('drops a pending segment when the target returns to the rounding in effect', () => {
    expect(
      convergeRoundingSchedule(
        [
          { from: null, rounding: 'M' },
          { from: nextDay, rounding: 'd' },
        ],
        'M',
        now
      )
    ).toEqual([{ from: null, rounding: 'M' }]);
  });

  it('never drops the cutover after a legacy segment', () => {
    expect(
      convergeRoundingSchedule(
        [
          { from: null, rounding: 'legacy' },
          { from: '2027-04-01T00:00:00.000Z', rounding: 'w' },
        ],
        'M',
        now
      )
    ).toEqual([
      { from: null, rounding: 'legacy' },
      { from: '2027-04-01T00:00:00.000Z', rounding: 'M' },
    ]);
  });

  it('treats a segment starting now as in effect', () => {
    expect(
      convergeRoundingSchedule(
        [
          { from: null, rounding: 'M' },
          { from: '2027-03-10T10:00:00.000Z', rounding: 'w' },
        ],
        'd',
        now
      )
    ).toEqual([
      { from: null, rounding: 'M' },
      { from: '2027-03-10T10:00:00.000Z', rounding: 'w' },
      { from: nextDay, rounding: 'd' },
    ]);
  });
});

describe('convergeRoundingSchedule with a full schedule', () => {
  it('keeps the schedule when no further segment fits', () => {
    const schedule: RoundingSchedule = Array.from(
      { length: MAX_ROUNDING_SCHEDULE_SEGMENTS },
      (_, index) => ({
        from: index === 0 ? null : new Date(Date.UTC(2026, 0, index)).toISOString(),
        rounding: index % 2 === 0 ? 'M' : 'w',
      })
    );

    expect(convergeRoundingSchedule(schedule, 'd', new Date('2026-12-10T10:00:00.000Z'))).toBe(
      schedule
    );
  });
});

describe('isValidRoundingSchedule', () => {
  it('accepts a first segment with a null start followed by increasing starts', () => {
    expect(
      isValidRoundingSchedule([
        { from: null, rounding: 'legacy' },
        { from: '2027-01-01T00:00:00.000Z', rounding: 'M' },
        { from: '2027-03-11T00:00:00.000Z', rounding: 'd' },
      ])
    ).toBe(true);
  });

  it.each([
    ['an empty schedule', []],
    ['a first segment with a start', [{ from: '2027-01-01T00:00:00.000Z', rounding: 'M' }]],
    [
      'a later segment without a start',
      [
        { from: null, rounding: 'M' },
        { from: null, rounding: 'd' },
      ],
    ],
    [
      'starts out of order',
      [
        { from: null, rounding: 'legacy' },
        { from: '2027-02-01T00:00:00.000Z', rounding: 'M' },
        { from: '2027-01-01T00:00:00.000Z', rounding: 'd' },
      ],
    ],
    [
      'an invalid date',
      [
        { from: null, rounding: 'legacy' },
        { from: 'not a date', rounding: 'M' },
      ],
    ],
    [
      'a legacy segment after the first',
      [
        { from: null, rounding: 'M' },
        { from: '2027-01-01T00:00:00.000Z', rounding: 'legacy' },
      ],
    ],
  ] as const)('rejects %s', (_, schedule) => {
    expect(isValidRoundingSchedule(schedule)).toBe(false);
  });
});
