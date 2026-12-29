/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_ROUNDING_SCHEDULE_SEGMENTS } from '../../../common/constants';
import type { RoundingSchedule, RoundingSegment } from './rounding_schedule';
import {
  canApplyRounding,
  convergeRoundingSchedule,
  createRoundingSchedule,
  getCutover,
  getNextSegmentStart,
  isValidRoundingSchedule,
  MIN_SEGMENT_START_DELAY_MS,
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

  it('uses the default rounding when no rounding is requested', () => {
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

// A segment in effect (null start, or a start before now + MIN_SEGMENT_START_DELAY_MS) must never change:
// changing it would route a rollup bucket rewritten later to another index than the original document.
describe('getNextSegmentStart', () => {
  it.each([
    ['2027-03-10T10:00:00.000Z', '2027-03-11T00:00:00.000Z'],
    ['2027-03-10T23:54:59.000Z', '2027-03-11T00:00:00.000Z'],
    ['2027-03-10T23:55:00.000Z', '2027-03-11T00:00:00.000Z'],
    ['2027-03-10T23:55:01.000Z', '2027-03-12T00:00:00.000Z'],
    ['2027-03-31T23:54:59.000Z', '2027-04-01T00:00:00.000Z'],
    ['2027-03-31T23:55:01.000Z', '2027-04-02T00:00:00.000Z'],
    ['2027-12-31T23:58:00.000Z', '2028-01-02T00:00:00.000Z'],
  ])('starts a segment added at %s at %s', (now, expected) => {
    expect(getNextSegmentStart(at(now))).toBe(expected);
  });
});

describe('convergeRoundingSchedule with the segment start delay', () => {
  it('appends a segment from the next UTC day when saved at 23:54:59', () => {
    expect(
      convergeRoundingSchedule([{ from: null, rounding: 'M' }], 'd', at('2027-03-10T23:54:59.000Z'))
    ).toEqual([
      { from: null, rounding: 'M' },
      { from: '2027-03-11T00:00:00.000Z', rounding: 'd' },
    ]);
  });

  it('appends a segment from the UTC day after next when saved at 23:55:01', () => {
    expect(
      convergeRoundingSchedule([{ from: null, rounding: 'M' }], 'd', at('2027-03-10T23:55:01.000Z'))
    ).toEqual([
      { from: null, rounding: 'M' },
      { from: '2027-03-12T00:00:00.000Z', rounding: 'd' },
    ]);
  });

  const pending: RoundingSchedule = [
    { from: null, rounding: 'M' },
    { from: '2027-03-11T00:00:00.000Z', rounding: 'w' },
  ];

  it('changes a pending segment in place when it starts after the delay', () => {
    expect(convergeRoundingSchedule(pending, 'd', at('2027-03-10T23:50:00.000Z'))).toEqual([
      { from: null, rounding: 'M' },
      { from: '2027-03-11T00:00:00.000Z', rounding: 'd' },
    ]);
  });

  it('keeps a pending segment starting within the delay and appends after it', () => {
    expect(convergeRoundingSchedule(pending, 'd', at('2027-03-10T23:57:00.000Z'))).toEqual([
      ...pending,
      { from: '2027-03-12T00:00:00.000Z', rounding: 'd' },
    ]);
  });

  it('does not drop a pending segment starting within the delay', () => {
    expect(convergeRoundingSchedule(pending, 'M', at('2027-03-10T23:57:00.000Z'))).toEqual([
      ...pending,
      { from: '2027-03-12T00:00:00.000Z', rounding: 'M' },
    ]);
  });

  it('keeps the cutover at the UTC month start once it is within the delay', () => {
    const schedule: RoundingSchedule = [
      { from: null, rounding: 'legacy' },
      { from: '2027-04-01T00:00:00.000Z', rounding: 'M' },
    ];

    expect(convergeRoundingSchedule(schedule, 'd', at('2027-03-31T23:54:59.000Z'))).toEqual([
      { from: null, rounding: 'legacy' },
      { from: '2027-04-01T00:00:00.000Z', rounding: 'd' },
    ]);
    expect(convergeRoundingSchedule(schedule, 'd', at('2027-03-31T23:55:01.000Z'))).toEqual([
      ...schedule,
      { from: '2027-04-02T00:00:00.000Z', rounding: 'd' },
    ]);
  });
});

describe('convergeRoundingSchedule keeps every segment in effect', () => {
  const schedules: RoundingSchedule[] = [
    [{ from: null, rounding: 'M' }],
    [
      { from: null, rounding: 'legacy' },
      { from: '2027-04-01T00:00:00.000Z', rounding: 'M' },
    ],
    [
      { from: null, rounding: 'M' },
      { from: '2027-03-31T00:00:00.000Z', rounding: 'w' },
    ],
    [
      { from: null, rounding: 'M' },
      { from: '2027-03-01T00:00:00.000Z', rounding: 'w' },
      { from: '2027-04-01T00:00:00.000Z', rounding: 'd' },
    ],
  ];
  // Around the UTC midnight starting a pending segment and the margin before it, and around the UTC month start.
  const instants = [
    '2027-03-30T23:54:59.999Z',
    '2027-03-30T23:55:00.000Z',
    '2027-03-30T23:55:00.001Z',
    '2027-03-30T23:59:59.999Z',
    '2027-03-31T00:00:00.000Z',
    '2027-03-31T00:00:00.001Z',
    '2027-03-31T23:54:59.999Z',
    '2027-03-31T23:55:00.001Z',
    '2027-03-31T23:59:59.999Z',
    '2027-04-01T00:00:00.000Z',
    '2027-04-01T00:00:00.001Z',
  ];
  const targets = ['M', 'w', 'd'] as const;

  const isInEffect = ({ from }: RoundingSegment, now: Date) =>
    from === null || Date.parse(from) - now.getTime() < MIN_SEGMENT_START_DELAY_MS;

  for (const schedule of schedules) {
    for (const instant of instants) {
      for (const target of targets) {
        it(`keeps ${JSON.stringify(schedule)} in effect at ${instant} when converging to ${target}`, () => {
          const now = at(instant);
          const converged = convergeRoundingSchedule(schedule, target, now);
          const inEffect = schedule.filter((segment) => isInEffect(segment, now));

          expect(converged.slice(0, inEffect.length)).toEqual(inEffect);
          for (const { from } of converged.slice(inEffect.length)) {
            expect(from !== null && Date.parse(from) - now.getTime()).toBeGreaterThanOrEqual(
              MIN_SEGMENT_START_DELAY_MS
            );
          }
          expect(isValidRoundingSchedule(converged)).toBe(true);
        });
      }
    }
  }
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

describe('canApplyRounding', () => {
  const NOW = new Date('2026-12-10T10:00:00.000Z');
  const scheduleOf = (length: number, lastFrom?: string): RoundingSchedule =>
    Array.from({ length }, (_, index) => ({
      from:
        index === 0
          ? null
          : index === length - 1 && lastFrom !== undefined
            ? lastFrom
            : new Date(Date.UTC(2026, 0, index)).toISOString(),
      rounding: index % 2 === 0 ? 'M' : 'w',
    }));

  it.each([
    [
      'a schedule with room for a new segment',
      scheduleOf(MAX_ROUNDING_SCHEDULE_SEGMENTS - 1),
      'd',
      true,
    ],
    [
      'a full schedule already ending with the target',
      scheduleOf(MAX_ROUNDING_SCHEDULE_SEGMENTS),
      'w',
      true,
    ],
    [
      'a full schedule whose pending segment is changed in place',
      scheduleOf(MAX_ROUNDING_SCHEDULE_SEGMENTS, '2026-12-11T00:00:00.000Z'),
      'd',
      true,
    ],
    [
      'a full schedule needing a new segment',
      scheduleOf(MAX_ROUNDING_SCHEDULE_SEGMENTS),
      'd',
      false,
    ],
    [
      'a full schedule whose pending segment starts within 5 minutes',
      scheduleOf(MAX_ROUNDING_SCHEDULE_SEGMENTS, '2026-12-10T10:04:59.999Z'),
      'd',
      false,
    ],
  ] as const)('tells %s', (_, schedule, target, expected) => {
    expect(canApplyRounding(schedule, target, NOW)).toBe(expected);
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
