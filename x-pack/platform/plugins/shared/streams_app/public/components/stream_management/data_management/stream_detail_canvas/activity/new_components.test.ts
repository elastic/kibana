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
  recordNewComponents,
  type AddedComponents,
  type NewComponents,
} from './new_components';

const NOTHING_ADDED: AddedComponents = { sourceIds: [], destinationIds: [], slotKeys: [] };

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

describe('getAddedComponents', () => {
  it.each<[string, Unit, Unit, AddedComponents]>([
    [
      'a source that was not saved before',
      unitWith({ sourceIds: ['a'] }),
      unitWith({ sourceIds: ['a', 'b'] }),
      { ...NOTHING_ADDED, sourceIds: ['b'] },
    ],
    [
      'a destination that was not saved before',
      unitWith({ destinationIds: ['a'] }),
      unitWith({ destinationIds: ['a', 'b'] }),
      { ...NOTHING_ADDED, destinationIds: ['b'] },
    ],
    [
      'several components at once',
      unitWith({}),
      unitWith({ sourceIds: ['a', 'b'], destinationIds: ['c'] }),
      { ...NOTHING_ADDED, sourceIds: ['a', 'b'], destinationIds: ['c'] },
    ],
    [
      'nothing, when the unit did not change',
      unitWith({ sourceIds: ['a'], destinationIds: ['b'] }),
      unitWith({ sourceIds: ['a'], destinationIds: ['b'] }),
      NOTHING_ADDED,
    ],
    [
      'nothing, when components were removed',
      unitWith({ sourceIds: ['a', 'b'], destinationIds: ['c'] }),
      unitWith({ sourceIds: ['a'] }),
      NOTHING_ADDED,
    ],
  ])('finds %s', (_description, previous, saved, expected) => {
    expect(getAddedComponents(previous, saved)).toEqual(expected);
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
    ])('finds %s', (_description, previous, saved, expectedSlotKeys) => {
      expect(getAddedComponents(previous, saved).slotKeys).toEqual(expectedSlotKeys);
    });

    it('finds a route slot that got its first processors, by its position', () => {
      const withRoute = (processors: string[]) =>
        withPipeline([
          ...wiring(),
          { name: 'routes', value: [{ when: 'a', processors, destinations: ['out'] }] },
        ]);

      expect(getAddedComponents(withRoute([]), withRoute(['tag'])).slotKeys).toEqual([
        'processing-route-main-0',
      ]);
    });
  });
});

describe('recordNewComponents', () => {
  const NOW = 1_000_000;

  it('stamps what a save added with the save time', () => {
    expect(
      recordNewComponents(
        undefined,
        { sourceIds: ['a'], destinationIds: ['b'], slotKeys: ['processing-pipeline-main'] },
        NOW
      )
    ).toEqual({
      source: { a: NOW },
      destination: { b: NOW },
      slot: { 'processing-pipeline-main': NOW },
    });
  });

  it('keeps what an earlier save added, while it is still new', () => {
    const current: NewComponents = { ...NO_NEW_COMPONENTS, source: { a: NOW - 1000 } };

    expect(
      recordNewComponents(current, { ...NOTHING_ADDED, sourceIds: ['b'] }, NOW).source
    ).toEqual({ a: NOW - 1000, b: NOW });
  });

  it('stamps a component again when a later save adds it again', () => {
    const current: NewComponents = { ...NO_NEW_COMPONENTS, source: { a: NOW - 1000 } };

    expect(
      recordNewComponents(current, { ...NOTHING_ADDED, sourceIds: ['a'] }, NOW).source
    ).toEqual({ a: NOW });
  });

  it('drops what is no longer new, of every kind', () => {
    const expiredAt = NOW - NEW_COMPONENT_PERIOD_MS;
    const current: NewComponents = {
      source: { old: expiredAt },
      destination: { old: expiredAt },
      slot: { old: expiredAt },
    };

    expect(recordNewComponents(current, NOTHING_ADDED, NOW)).toEqual(NO_NEW_COMPONENTS);
  });

  it('keeps a component that is just inside the period', () => {
    const current: NewComponents = {
      ...NO_NEW_COMPONENTS,
      source: { a: NOW - NEW_COMPONENT_PERIOD_MS + 1 },
    };

    expect(recordNewComponents(current, NOTHING_ADDED, NOW).source).toEqual({
      a: NOW - NEW_COMPONENT_PERIOD_MS + 1,
    });
  });

  it('does not change the record it was given', () => {
    const current: NewComponents = { ...NO_NEW_COMPONENTS, source: { a: NOW - 1000 } };

    recordNewComponents(current, { ...NOTHING_ADDED, sourceIds: ['b'] }, NOW);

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
