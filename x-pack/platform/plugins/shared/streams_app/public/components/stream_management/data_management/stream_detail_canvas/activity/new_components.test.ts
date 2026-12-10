/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Unit } from '../../../../../services/unit_repository';
import {
  NEW_COMPONENT_PERIOD_MS,
  NO_NEW_COMPONENTS,
  getAddedComponents,
  getNewComponentRemainingMs,
  getNewComponents,
  getNewlyFedDestinationIds,
  recordNewComponents,
  type ComponentIds,
  type NewComponents,
} from './new_components';

const NOTHING_NEW: ComponentIds = { source: [], destination: [], processing: [] };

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

describe('getNewComponents', () => {
  it('merges what a save added with the destinations it newly fed', () => {
    const previous = unitWith({ sourceIds: ['in'], destinationIds: ['out'] });
    const saved = unitWith({
      sourceIds: ['in', 'extra'],
      destinationIds: ['out'],
      pipelines: [pipeline(wiring(['parse']))],
    });

    expect(getNewComponents(previous, saved)).toEqual({
      source: ['extra'],
      destination: ['out'],
      processing: ['processing-pipeline-main'],
    });
  });

  it('is empty when nothing changed', () => {
    expect(getNewComponents(feeding(['a']), feeding(['a']))).toEqual(NOTHING_NEW);
  });
});

describe('recordNewComponents', () => {
  const NOW = 1_000_000;

  it('stamps what a save made new with the save time', () => {
    expect(
      recordNewComponents(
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

  it('keeps what an earlier save made new, while it is still new', () => {
    const current: NewComponents = { ...NO_NEW_COMPONENTS, source: { a: NOW - 1000 } };

    expect(recordNewComponents(current, { ...NOTHING_NEW, source: ['b'] }, NOW).source).toEqual({
      a: NOW - 1000,
      b: NOW,
    });
  });

  it('stamps a component again when a later save makes it new again', () => {
    const current: NewComponents = { ...NO_NEW_COMPONENTS, source: { a: NOW - 1000 } };

    expect(recordNewComponents(current, { ...NOTHING_NEW, source: ['a'] }, NOW).source).toEqual({
      a: NOW,
    });
  });

  it('drops what is no longer new, of every kind', () => {
    const expiredAt = NOW - NEW_COMPONENT_PERIOD_MS;
    const current: NewComponents = {
      source: { old: expiredAt },
      destination: { old: expiredAt },
      processing: { old: expiredAt },
    };

    expect(recordNewComponents(current, NOTHING_NEW, NOW)).toEqual(NO_NEW_COMPONENTS);
  });

  it('keeps a component that is just inside the period', () => {
    const current: NewComponents = {
      ...NO_NEW_COMPONENTS,
      source: { a: NOW - NEW_COMPONENT_PERIOD_MS + 1 },
    };

    expect(recordNewComponents(current, NOTHING_NEW, NOW).source).toEqual({
      a: NOW - NEW_COMPONENT_PERIOD_MS + 1,
    });
  });

  it('does not change the record it was given', () => {
    const current: NewComponents = { ...NO_NEW_COMPONENTS, source: { a: NOW - 1000 } };

    recordNewComponents(current, { ...NOTHING_NEW, source: ['b'] }, NOW);

    expect(current).toEqual({ ...NO_NEW_COMPONENTS, source: { a: NOW - 1000 } });
  });
});

describe('getNewComponentRemainingMs', () => {
  const NOW = 1_000_000;

  it.each<[string, number | undefined, number]>([
    ['a component that is not new', undefined, 0],
    ['a component saved just now', NOW, NEW_COMPONENT_PERIOD_MS],
    ['a component saved a minute ago', NOW - 60_000, NEW_COMPONENT_PERIOD_MS - 60_000],
    ['a component whose period just ended', NOW - NEW_COMPONENT_PERIOD_MS, 0],
    ['a component whose period ended long ago', NOW - 2 * NEW_COMPONENT_PERIOD_MS, 0],
  ])('is the time left for %s', (_description, savedAt, expected) => {
    expect(getNewComponentRemainingMs(savedAt, NOW)).toBe(expected);
  });
});
