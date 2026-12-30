/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_STREAMS_UNIT_DESTINATIONS, type StreamsUnit } from '../models/unit';
import {
  DISCARD_DESTINATION_ID,
  getDiscardState,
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

const legacyUnit: Configuration = {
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
};

const withDestinations = (...destinations: UnitDestination[]): Configuration => ({
  ...legacyUnit,
  destinations,
});

const withOutput = (
  output: Configuration['pipelines'][number]['config'][number]
): Configuration => ({
  ...legacyUnit,
  pipelines: [
    {
      id: 'main',
      supported_telemetry: ['logs'],
      config: [{ name: 'sources', value: ['app'] }, output],
    },
  ],
});

const fillDestinations = (count: number): UnitDestination[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `d-${index}`,
    type: 'nop',
    supported_telemetry: ['logs'],
  }));

describe('withDiscardDestination', () => {
  it('appends one declaration and changes nothing else', () => {
    const seeded = withDiscardDestination(legacyUnit);

    expect(seeded).toEqual({
      ...legacyUnit,
      destinations: [...legacyUnit.destinations, discard],
    });
    expect(withDiscardDestination(seeded)).toBe(seeded);
  });

  it.each<[string, DiscardState, Configuration]>([
    [
      'declared with a display name and its signals in another order',
      'present',
      withDestinations({
        ...discard,
        name: 'Trash',
        supported_telemetry: ['profiles', 'docs', 'traces', 'metrics', 'logs'],
      }),
    ],
    [
      'declared for logs only',
      'conflict',
      withDestinations({ ...discard, supported_telemetry: ['logs'] }),
    ],
    ['declared twice', 'conflict', withDestinations(discard, discard)],
    ['a source', 'conflict', { ...legacyUnit, sources: [discard] }],
    [
      'an undeclared direct output',
      'dangling',
      withOutput({ name: 'destinations', value: [DISCARD_DESTINATION_ID] }),
    ],
    [
      'an undeclared rule output',
      'dangling',
      withOutput({ name: 'routes', value: [{ destinations: [DISCARD_DESTINATION_ID] }] }),
    ],
    [
      'absent from a unit at the destinations limit',
      'full',
      withDestinations(...fillDestinations(MAX_STREAMS_UNIT_DESTINATIONS)),
    ],
    [
      'absent from null destinations',
      'malformed',
      { ...legacyUnit, destinations: null } as unknown as Configuration,
    ],
    [
      'absent from destinations with a null entry',
      'malformed',
      { ...legacyUnit, destinations: [null] } as unknown as Configuration,
    ],
    ['absent from a unit that is not an object', 'malformed', 'unit' as unknown as Configuration],
  ])('leaves a unit alone when the ID is %s (%s)', (_, state, unit) => {
    expect(getDiscardState(unit)).toBe(state);
    expect(withDiscardDestination(unit)).toBe(unit);
  });
});
