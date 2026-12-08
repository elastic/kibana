/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Unit } from './unit_repository';
import { getUnitProblems } from './unit_problems';

const unitWith = (pipelines: Unit['unit']['pipelines'], sources = ['src']): Unit => ({
  unit: {
    sources: sources.map((id) => ({ id, type: 'otlp', supported_telemetry: ['logs'] })),
    destinations: [{ id: 'es', type: 'elasticsearch', supported_telemetry: ['logs'] }],
    processors: [{ id: 'proc', type: 'add_fields', supported_telemetry: ['logs'], config: [] }],
    pipelines,
  },
  ui_metadata: {},
});

const connected: Unit['unit']['pipelines'][number] = {
  id: 'p-src',
  supported_telemetry: ['logs'],
  config: [
    { name: 'sources', value: ['src'] },
    { name: 'destinations', value: ['es'] },
  ],
};

const processingWithoutDestination: Unit['unit']['pipelines'][number] = {
  id: 'p-proc',
  supported_telemetry: ['logs'],
  config: [
    { name: 'sources', value: ['src'] },
    { name: 'processors', value: ['proc'] },
  ],
};

describe('getUnitProblems', () => {
  it('finds nothing on a connected unit', () => {
    expect(getUnitProblems(unitWith([connected]))).toEqual([]);
  });

  it('lists every problem in the order Save reports them', () => {
    const problems = getUnitProblems(unitWith([processingWithoutDestination], ['src', 'src']));
    expect(problems.map(({ message }) => message)).toEqual([
      'Source IDs must be unique.',
      'Connect each processing node to a destination before saving. To remove a processing node, delete all of its processors.',
    ]);
  });
});
