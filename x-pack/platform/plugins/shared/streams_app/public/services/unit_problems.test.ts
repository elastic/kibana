/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import { getDiscardProblem, getUnitProblems } from './unit_problems';
import { createDefaultUnit, type Unit } from './unit_repository';

type Configuration = StreamsUnit.Configuration;

const withConfiguration = (configuration: Partial<Configuration>): Unit => {
  const unit = createDefaultUnit();
  return { ...unit, unit: { ...unit.unit, ...configuration } };
};

const { unit: seeded } = createDefaultUnit();
const [debugOut, discard] = seeded.destinations;

describe('getDiscardProblem', () => {
  it.each<[string, Partial<Configuration>, RegExp]>([
    [
      'another component has the reserved ID',
      { destinations: [debugOut, { ...discard, type: 'debug' }] },
      /streams--discard is reserved/,
    ],
    [
      'a pipeline outputs to it undeclared',
      {
        destinations: [debugOut],
        pipelines: [
          {
            id: 'main',
            supported_telemetry: ['logs'],
            config: [
              { name: 'sources', value: ['nop-input'] },
              { name: 'destinations', value: ['streams--discard'] },
            ],
          },
        ],
      },
      /is not declared/,
    ],
  ])('blocks Save when %s', (_, configuration, message) => {
    const unit = withConfiguration(configuration);

    expect(getDiscardProblem(unit)?.message).toMatch(message);
    expect(getUnitProblems(unit)).toContainEqual(getDiscardProblem(unit));
  });
});
