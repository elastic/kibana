/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_STREAMS_UNIT_DESTINATIONS, streamsUnitSchema, type StreamsUnit } from '../models/unit';
import {
  DISCARD_DESTINATION_ID,
  getDiscardState,
  isDiscardDestination,
  referencesDiscard,
  withDiscardDestination,
  type DiscardState,
} from './unit_discard_destination';
import type { UnitDestination } from './unit_destination_targets';

type Configuration = StreamsUnit.Configuration;

const discard: UnitDestination = {
  id: 'streams--discard',
  type: 'nop',
  supported_telemetry: ['logs', 'metrics', 'traces', 'docs', 'profiles'],
};

const deepFreeze = <Value>(value: Value): Value => {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

const legacyUnit: Configuration = deepFreeze<Configuration>({
  sources: [{ id: 'app', type: 'otlp', supported_telemetry: ['logs'] }],
  destinations: [
    { id: 'discard', name: 'Discard', type: 'elasticsearch', supported_telemetry: ['logs'] },
    { id: 'hidden-sink', type: 'nop', supported_telemetry: ['logs'] },
  ],
  pipelines: [
    {
      id: 'main',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['app'] },
        {
          name: 'routes',
          value: [
            { when: 'log.body == "streams--discard"', destinations: ['hidden-sink'] },
            { destinations: ['discard'] },
          ],
        },
      ],
    },
  ],
});

const withDestinations = (...destinations: UnitDestination[]): Configuration => ({
  ...legacyUnit,
  destinations,
});

const withPipelineConfig = (
  config: Configuration['pipelines'][number]['config'],
  destinations = legacyUnit.destinations
): Configuration => ({
  ...legacyUnit,
  destinations,
  pipelines: [
    legacyUnit.pipelines[0],
    { id: 'child', supported_telemetry: ['logs', 'metrics'], config },
  ],
});

const fillDestinations = (count: number): UnitDestination[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `d-${index}`,
    type: 'nop',
    supported_telemetry: ['logs'],
  }));

const malformed = (overrides: Record<string, unknown>): Configuration =>
  ({ ...legacyUnit, ...overrides }) as unknown as Configuration;

describe('withDiscardDestination', () => {
  it('appends one declaration and changes nothing else', () => {
    const seeded = withDiscardDestination(legacyUnit);

    expect(seeded).toEqual({
      ...legacyUnit,
      destinations: [...legacyUnit.destinations, discard],
    });
    expect(streamsUnitSchema.parse(seeded)).toEqual(seeded);
    expect(withDiscardDestination(seeded)).toBe(seeded);
  });

  it('treats a missing destinations list as empty', () => {
    const { destinations, ...withoutList } = legacyUnit;

    expect(withDiscardDestination(withoutList as Configuration).destinations).toEqual([discard]);
  });

  it('hands out a fresh declaration each time', () => {
    const [first, second] = [legacyUnit, legacyUnit].map(
      (unit) => withDiscardDestination(unit).destinations[2]
    );

    expect(first).not.toBe(second);
    expect(first.supported_telemetry).not.toBe(second.supported_telemetry);
  });

  it('adds the last destination that fits', () => {
    const almostFull = withDestinations(...fillDestinations(MAX_STREAMS_UNIT_DESTINATIONS - 1));

    expect(getDiscardState(almostFull)).toBe('missing');
    expect(withDiscardDestination(almostFull).destinations).toHaveLength(
      MAX_STREAMS_UNIT_DESTINATIONS
    );
  });

  const cases: Array<[string, DiscardState, Configuration]> = [
    [
      'declared with a display name and its signals in another order',
      'present',
      withDestinations(
        {
          ...discard,
          name: 'Trash',
          config: [],
          supported_telemetry: ['profiles', 'docs', 'traces', 'metrics', 'logs'],
        },
        ...legacyUnit.destinations
      ),
    ],
    [
      'declared in a unit at the destinations limit',
      'present',
      withDestinations(...fillDestinations(MAX_STREAMS_UNIT_DESTINATIONS - 1), discard),
    ],
    ['declared twice', 'conflict', withDestinations(discard, discard)],
    [
      'declared for logs only',
      'conflict',
      withDestinations({ ...discard, supported_telemetry: ['logs'] }),
    ],
    [
      'declared with a repeated signal in place of another',
      'conflict',
      withDestinations({
        ...discard,
        supported_telemetry: ['logs', 'logs', 'traces', 'docs', 'profiles'],
      }),
    ],
    ['another destination type', 'conflict', withDestinations({ ...discard, type: 'debug' })],
    [
      'declared with config',
      'conflict',
      withDestinations({ ...discard, config: [{ name: 'verbosity', value: 'basic' }] }),
    ],
    ['a source', 'conflict', { ...legacyUnit, sources: [discard] }],
    ['a processor', 'conflict', { ...legacyUnit, processors: [discard] }],
    [
      'a pipeline',
      'conflict',
      {
        ...legacyUnit,
        pipelines: [{ ...legacyUnit.pipelines[0], id: DISCARD_DESTINATION_ID }],
      },
    ],
    [
      'declared, and also a source',
      'conflict',
      { ...withDestinations(discard), sources: [discard] },
    ],
    [
      'an undeclared direct output in a later, scoped entry',
      'dangling',
      withPipelineConfig([
        { name: 'destinations', value: ['discard'], telemetry: ['logs'] },
        { name: 'destinations', value: [DISCARD_DESTINATION_ID], telemetry: ['metrics'] },
      ]),
    ],
    [
      'an undeclared rule output in a later routes entry',
      'dangling',
      withPipelineConfig([
        { name: 'routes', value: [{ destinations: ['discard'] }] },
        {
          name: 'routes',
          value: [{ pipelines: ['main'] }, { destinations: ['discard', DISCARD_DESTINATION_ID] }],
        },
      ]),
    ],
    [
      'an undeclared output of a unit at the destinations limit',
      'dangling',
      withPipelineConfig(
        [{ name: 'destinations', value: [DISCARD_DESTINATION_ID] }],
        fillDestinations(MAX_STREAMS_UNIT_DESTINATIONS)
      ),
    ],
    [
      'absent from a unit at the destinations limit',
      'full',
      withDestinations(...fillDestinations(MAX_STREAMS_UNIT_DESTINATIONS)),
    ],
    ['absent from null destinations', 'malformed', malformed({ destinations: null })],
    ['absent from null processors', 'malformed', malformed({ processors: null })],
    ['absent from an object of sources', 'malformed', malformed({ sources: {} })],
    ['next to a null destination', 'malformed', malformed({ destinations: [null] })],
    ['next to a pipeline without config', 'malformed', malformed({ pipelines: [{ id: 'main' }] })],
    [
      'next to a null config entry',
      'malformed',
      malformed({ pipelines: [{ id: 'main', config: [null] }] }),
    ],
    [
      'next to a direct output that is not a list',
      'malformed',
      malformed({
        pipelines: [
          { id: 'main', config: [{ name: 'destinations', value: DISCARD_DESTINATION_ID }] },
        ],
      }),
    ],
    [
      'next to a null rule',
      'malformed',
      malformed({ pipelines: [{ id: 'main', config: [{ name: 'routes', value: [null] }] }] }),
    ],
    [
      'next to a rule output that is not a list',
      'malformed',
      malformed({
        pipelines: [
          {
            id: 'main',
            config: [{ name: 'routes', value: [{ destinations: DISCARD_DESTINATION_ID }] }],
          },
        ],
      }),
    ],
    ['absent from a unit that is not an object', 'malformed', null as unknown as Configuration],
  ];

  it.each(cases)('leaves a unit alone when the ID is %s (%s)', (_, state, unit) => {
    expect(getDiscardState(unit)).toBe(state);
    expect(withDiscardDestination(unit)).toBe(unit);
  });
});

describe('referencesDiscard', () => {
  it('finds outputs, not conditions, processors or declarations', () => {
    expect(referencesDiscard(withDiscardDestination(legacyUnit))).toBe(false);
    expect(
      referencesDiscard(
        withPipelineConfig([
          { name: 'processors', value: [DISCARD_DESTINATION_ID] },
          { name: 'destinations', value: ['discard'] },
        ])
      )
    ).toBe(false);
    expect(
      referencesDiscard(
        withPipelineConfig([{ name: 'destinations', value: [DISCARD_DESTINATION_ID] }])
      )
    ).toBe(true);
  });
});

describe('isDiscardDestination', () => {
  it('needs the reserved ID, not the label or the type', () => {
    expect(isDiscardDestination(discard)).toBe(true);
    expect(legacyUnit.destinations.some(isDiscardDestination)).toBe(false);
  });
});
