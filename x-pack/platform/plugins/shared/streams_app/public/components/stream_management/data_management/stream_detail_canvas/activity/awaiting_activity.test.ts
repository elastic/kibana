/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Unit } from '../../../../../services/unit_repository';
import {
  AWAITING_ACTIVITY_PERIOD_MS,
  NO_AWAITING_ACTIVITY,
  clearAwaitingActivity,
  endUnfedDestinationWaits,
  getAddedComponents,
  getAwaitingActivityRemainingMs,
  getComponentsAwaitingActivity,
  getNewlyFedDestinationIds,
  recordAwaitingActivity,
  type AwaitingActivity,
  type ComponentIds,
} from './awaiting_activity';
import {
  COMPONENT_WITH_ACTIVITY_KIND,
  type ComponentWithActivityKind,
} from './component_with_activity_kind';

const NOTHING_STARTED: ComponentIds = { source: [], destination: [], processing: [] };

type Pipeline = Unit['unit']['pipelines'][number];

const pipeline = (config: Pipeline['config'], id = 'main'): Pipeline => ({
  id,
  supported_telemetry: ['logs'],
  config,
});

const unitWith = ({
  sourceIds = [],
  destinationIds = [],
  pipelines = [],
}: {
  sourceIds?: string[];
  destinationIds?: string[];
  pipelines?: Pipeline[];
}): Unit => ({
  unit: {
    sources: sourceIds.map((id) => ({ id, type: 'otlp', supported_telemetry: ['logs'] })),
    destinations: destinationIds.map((id) => ({
      id,
      type: 'elasticsearch',
      supported_telemetry: ['logs'],
    })),
    pipelines,
  },
  ui_metadata: {},
});

const wiring = (processors: string[] = []): Pipeline['config'] => {
  const config: Pipeline['config'] = [
    { name: 'sources', value: ['in'] },
    { name: 'destinations', value: ['out'] },
  ];
  if (processors.length > 0) {
    config.push({ name: 'processors', value: processors });
  }
  return config;
};

/** A unit where the source `in` feeds the destinations `fed`, and `unfed` have no source. */
const feeding = (fed: string[], unfed: string[] = []): Unit =>
  unitWith({
    sourceIds: ['in'],
    destinationIds: [...fed, ...unfed],
    pipelines:
      fed.length > 0
        ? [
            pipeline([
              { name: 'sources', value: ['in'] },
              { name: 'destinations', value: fed },
            ]),
          ]
        : [],
  });

describe('getAddedComponents', () => {
  it.each<[string, Unit, Unit, string[]]>([
    [
      'a source that was not saved before',
      unitWith({ sourceIds: ['a'] }),
      unitWith({ sourceIds: ['a', 'b'] }),
      ['b'],
    ],
    [
      'several sources at once',
      unitWith({}),
      unitWith({ sourceIds: ['a', 'b'], destinationIds: ['c'] }),
      ['a', 'b'],
    ],
    [
      'no source, when the unit did not change',
      unitWith({ sourceIds: ['a'] }),
      unitWith({ sourceIds: ['a'] }),
      [],
    ],
    [
      'no source, when sources were removed',
      unitWith({ sourceIds: ['a', 'b'] }),
      unitWith({ sourceIds: ['a'] }),
      [],
    ],
  ])('finds %s', (_description, previous, saved, expected) => {
    expect(getAddedComponents(previous, saved).source).toEqual(expected);
  });

  it('says nothing about destinations', () => {
    expect(
      Object.keys(getAddedComponents(unitWith({}), unitWith({ destinationIds: ['a'] })))
    ).toEqual(['source', 'processing']);
  });

  describe('processing slots', () => {
    const withPipeline = (config: Pipeline['config']) =>
      unitWith({ sourceIds: ['in'], destinationIds: ['out'], pipelines: [pipeline(config)] });

    it.each<[string, Unit, Unit, string[]]>([
      [
        'a pipeline slot that got its first processors',
        withPipeline(wiring()),
        withPipeline(wiring(['parse'])),
        ['processing-pipeline-main'],
      ],
      [
        'a pipeline slot of a pipeline that is new',
        unitWith({ sourceIds: ['in'], destinationIds: ['out'] }),
        withPipeline(wiring(['parse'])),
        ['processing-pipeline-main'],
      ],
      [
        'no slot, when a slot that had processors got another',
        withPipeline(wiring(['parse'])),
        withPipeline(wiring(['parse', 'enrich'])),
        [],
      ],
      [
        'no slot, when a slot that had processors lost them',
        withPipeline(wiring(['parse'])),
        withPipeline(wiring()),
        [],
      ],
      [
        'no slot, when a slot has no processors',
        withPipeline(wiring()),
        withPipeline(wiring()),
        [],
      ],
    ])('finds %s', (_description, previous, saved, expected) => {
      expect(getAddedComponents(previous, saved).processing).toEqual(expected);
    });

    it('finds a route slot that got its first processors, by its position', () => {
      const withRoute = (processors: string[]) =>
        withPipeline([
          ...wiring(),
          { name: 'routes', value: [{ when: 'a', processors, destinations: ['out'] }] },
        ]);

      expect(getAddedComponents(withRoute([]), withRoute(['tag'])).processing).toEqual([
        'processing-route-main-0',
      ]);
    });
  });
});

describe('getNewlyFedDestinationIds', () => {
  it.each<[string, Unit, Unit, string[]]>([
    ['a destination added and fed by the same save', feeding([]), feeding(['a']), ['a']],
    [
      'a destination that was saved with no source, and got one',
      feeding([], ['a']),
      feeding(['a']),
      ['a'],
    ],
    ['only the destination that got its source', feeding(['a'], ['b']), feeding(['a', 'b']), ['b']],
    [
      'nothing, for a destination that is added with no source',
      feeding([]),
      feeding([], ['a']),
      [],
    ],
    ['nothing, for a destination that was fed already', feeding(['a']), feeding(['a']), []],
    ['nothing, when a destination lost its source', feeding(['a']), feeding([], ['a']), []],
  ])('finds %s', (_description, previous, saved, expected) => {
    expect(getNewlyFedDestinationIds(previous, saved)).toEqual(expected);
  });
});

describe('getComponentsAwaitingActivity', () => {
  it('merges what a save added with the destinations it newly fed', () => {
    const previous = unitWith({ sourceIds: ['in'], destinationIds: ['out'] });
    const saved = unitWith({
      sourceIds: ['in', 'extra'],
      destinationIds: ['out'],
      pipelines: [pipeline(wiring(['parse']))],
    });

    expect(getComponentsAwaitingActivity(previous, saved)).toEqual({
      source: ['extra'],
      destination: ['out'],
      processing: ['processing-pipeline-main'],
    });
  });

  it('is empty when nothing changed', () => {
    expect(getComponentsAwaitingActivity(feeding(['a']), feeding(['a']))).toEqual(NOTHING_STARTED);
  });
});

describe('recordAwaitingActivity', () => {
  const NOW = 1_000_000;

  it('stamps what a save started waiting with the save time', () => {
    expect(
      recordAwaitingActivity(
        undefined,
        { source: ['a'], destination: ['b'], processing: ['processing-pipeline-main'] },
        NOW
      )
    ).toEqual({
      source: { a: NOW },
      destination: { b: NOW },
      processing: { 'processing-pipeline-main': NOW },
    });
  });

  it('keeps what an earlier save started waiting, while the wait lasts', () => {
    const current: AwaitingActivity = { ...NO_AWAITING_ACTIVITY, source: { a: NOW - 1000 } };

    expect(
      recordAwaitingActivity(current, { ...NOTHING_STARTED, source: ['b'] }, NOW).source
    ).toEqual({ a: NOW - 1000, b: NOW });
  });

  it('stamps a component again when a later save starts its wait again', () => {
    const current: AwaitingActivity = { ...NO_AWAITING_ACTIVITY, source: { a: NOW - 1000 } };

    expect(
      recordAwaitingActivity(current, { ...NOTHING_STARTED, source: ['a'] }, NOW).source
    ).toEqual({ a: NOW });
  });

  it('drops the waits that have ended, of every kind', () => {
    const expiredAt = NOW - AWAITING_ACTIVITY_PERIOD_MS;
    const current: AwaitingActivity = {
      source: { old: expiredAt },
      destination: { old: expiredAt },
      processing: { old: expiredAt },
    };

    expect(recordAwaitingActivity(current, NOTHING_STARTED, NOW)).toEqual(NO_AWAITING_ACTIVITY);
  });

  it('keeps a wait that is just inside the period', () => {
    const current: AwaitingActivity = {
      ...NO_AWAITING_ACTIVITY,
      source: { a: NOW - AWAITING_ACTIVITY_PERIOD_MS + 1 },
    };

    expect(recordAwaitingActivity(current, NOTHING_STARTED, NOW).source).toEqual({
      a: NOW - AWAITING_ACTIVITY_PERIOD_MS + 1,
    });
  });

  it('does not change the record it was given', () => {
    const current: AwaitingActivity = { ...NO_AWAITING_ACTIVITY, source: { a: NOW - 1000 } };

    recordAwaitingActivity(current, { ...NOTHING_STARTED, source: ['b'] }, NOW);

    expect(current).toEqual({ ...NO_AWAITING_ACTIVITY, source: { a: NOW - 1000 } });
  });
});

describe('endUnfedDestinationWaits', () => {
  const WAITING: AwaitingActivity = {
    source: { in: 1 },
    destination: { a: 2, b: 3 },
    processing: { 'processing-pipeline-main': 4 },
  };

  it.each<[string, Unit, AwaitingActivity['destination']]>([
    ['the one that lost its source', feeding(['a'], ['b']), { a: 2 }],
    ['every destination that has no source', feeding([], ['a', 'b']), {}],
    ['a destination that the unit no longer has', feeding(['a']), { a: 2 }],
  ])('drops the wait of %s', (_description, saved, expected) => {
    expect(endUnfedDestinationWaits(WAITING, saved)).toEqual({ ...WAITING, destination: expected });
  });

  it('keeps the waits of destinations that are still fed', () => {
    expect(endUnfedDestinationWaits(WAITING, feeding(['a', 'b']))).toBe(WAITING);
  });

  it('returns the same record when no destination is waiting', () => {
    expect(endUnfedDestinationWaits(NO_AWAITING_ACTIVITY, feeding([], ['a']))).toBe(
      NO_AWAITING_ACTIVITY
    );
  });

  it('does not change the record it was given', () => {
    endUnfedDestinationWaits(WAITING, feeding([], ['a', 'b']));

    expect(WAITING.destination).toEqual({ a: 2, b: 3 });
  });
});

describe('clearAwaitingActivity', () => {
  const { source, destination, processing } = COMPONENT_WITH_ACTIVITY_KIND;
  const CURRENT: AwaitingActivity = {
    source: { a: 1, b: 2 },
    destination: { a: 3 },
    processing: { 'processing-pipeline-main': 4 },
  };

  it.each<[string, ComponentWithActivityKind, string, AwaitingActivity]>([
    ['a source', source, 'a', { ...CURRENT, source: { b: 2 } }],
    [
      'a destination, and not the source with the same id',
      destination,
      'a',
      { ...CURRENT, destination: {} },
    ],
    ['a processing slot', processing, 'processing-pipeline-main', { ...CURRENT, processing: {} }],
  ])('ends the wait of %s', (_description, kind, id, expected) => {
    expect(clearAwaitingActivity(CURRENT, kind, id)).toEqual(expected);
  });

  it('returns the same record for a component that is not waiting', () => {
    expect(clearAwaitingActivity(CURRENT, source, 'missing')).toBe(CURRENT);
  });

  it('returns nothing when no wait was ever recorded', () => {
    expect(clearAwaitingActivity(undefined, source, 'a')).toBeUndefined();
  });

  it('does not change the record it was given', () => {
    clearAwaitingActivity(CURRENT, source, 'a');

    expect(CURRENT.source).toEqual({ a: 1, b: 2 });
  });
});

describe('getAwaitingActivityRemainingMs', () => {
  const NOW = 1_000_000;

  it.each<[string, number | undefined, number]>([
    ['a component that is not waiting', undefined, 0],
    ['a wait that started just now', NOW, AWAITING_ACTIVITY_PERIOD_MS],
    ['a wait that started a minute ago', NOW - 60_000, AWAITING_ACTIVITY_PERIOD_MS - 60_000],
    ['a wait whose period just ended', NOW - AWAITING_ACTIVITY_PERIOD_MS, 0],
    ['a wait whose period ended long ago', NOW - 2 * AWAITING_ACTIVITY_PERIOD_MS, 0],
  ])('is the time left for %s', (_description, since, expected) => {
    expect(getAwaitingActivityRemainingMs(since, NOW)).toBe(expected);
  });
});
