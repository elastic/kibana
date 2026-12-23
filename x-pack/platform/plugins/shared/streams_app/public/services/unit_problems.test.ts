/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Unit } from './unit_repository';
import { getUnitProblems, type UnitProblemCode } from './unit_problems';

type Pipeline = Unit['unit']['pipelines'][number];

const unitWith = (config: Pipeline['config'], overrides: Partial<Unit['unit']> = {}): Unit => ({
  unit: {
    sources: [{ id: 'src', type: 'otlp', supported_telemetry: ['logs'] }],
    destinations: [{ id: 'es', type: 'elasticsearch', supported_telemetry: ['logs'] }],
    pipelines: [{ id: 'p', supported_telemetry: ['logs'], config }],
    ...overrides,
  },
  ui_metadata: {},
});

const wired: Pipeline['config'] = [
  { name: 'sources', value: ['src'] },
  { name: 'destinations', value: ['es'] },
];

const codesOf = (unit: Unit): UnitProblemCode[] => getUnitProblems(unit).map(({ code }) => code);

describe('getUnitProblems', () => {
  it('reports no problem for a connected unit', () => {
    expect(getUnitProblems(unitWith(wired))).toEqual([]);
  });

  it.each<[string, Unit, UnitProblemCode]>([
    [
      'duplicate source IDs',
      unitWith(wired, {
        sources: [
          { id: 'src', type: 'otlp', supported_telemetry: ['logs'] },
          { id: 'src', type: 'otlp', supported_telemetry: ['logs'] },
        ],
      }),
      'duplicate_source_ids',
    ],
    [
      'duplicate destination IDs',
      unitWith(wired, {
        destinations: [
          { id: 'es', type: 'elasticsearch', supported_telemetry: ['logs'] },
          { id: 'es', type: 'elasticsearch', supported_telemetry: ['logs'] },
        ],
      }),
      'duplicate_destination_ids',
    ],
    [
      'a processing node with no destination',
      unitWith([{ name: 'sources', value: ['src'] }]),
      'processing_without_destination',
    ],
    [
      'a pipeline no source feeds',
      unitWith([{ name: 'destinations', value: ['es'] }]),
      'pipeline_without_source',
    ],
    [
      'a routing rule with no target',
      unitWith([...wired, { name: 'routes', value: [{ when: 'true', destinations: [] }] }]),
      'rule_without_target',
    ],
    [
      'a scope no source reaches',
      unitWith([
        { name: 'sources', value: ['src'] },
        { name: 'destinations', value: ['es'], telemetry: ['metrics'] },
      ]),
      'unreachable_scope',
    ],
    [
      'a destination no forwarded signal reaches',
      unitWith(wired, {
        destinations: [{ id: 'es', type: 'elasticsearch', supported_telemetry: ['metrics'] }],
      }),
      'unfed_destination',
    ],
  ])('gives %s its own code', (_name, unit, code) => {
    expect(codesOf(unit)).toEqual([code]);
  });

  it('lists the codes in the order Save reports the problems', () => {
    const unit = unitWith([{ name: 'sources', value: ['src'] }], {
      sources: [
        { id: 'src', type: 'otlp', supported_telemetry: ['logs'] },
        { id: 'src', type: 'otlp', supported_telemetry: ['logs'] },
      ],
    });
    expect(codesOf(unit)).toEqual(['duplicate_source_ids', 'processing_without_destination']);
  });
});
