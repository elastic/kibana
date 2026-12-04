/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  applySourceCreate,
  getSourceCreationToken,
  withNewSourceCreationToken,
} from './unit_component_save';
import type { Unit } from './unit_repository';

const saved: Unit = {
  unit: {
    sources: [{ id: 'in', type: 'otlp', supported_telemetry: ['logs'] }],
    destinations: [{ id: 'es', type: 'elasticsearch', supported_telemetry: ['logs'] }],
    pipelines: [
      {
        id: 'p-in',
        supported_telemetry: ['logs'],
        config: [
          { name: 'sources', value: ['in'] },
          { name: 'destinations', value: ['es'] },
        ],
      },
    ],
  },
  ui_metadata: {},
};

describe('applySourceCreate', () => {
  it('takes only the created sources from the staged unit', () => {
    const web = { id: 'web', type: 'otlp', supported_telemetry: ['logs' as const] };
    const created: Unit = {
      ...saved,
      unit: {
        ...saved.unit,
        sources: [
          ...saved.unit.sources,
          web,
          { id: 'other', type: 'otlp', supported_telemetry: [] },
        ],
        pipelines: [],
      },
    };

    expect(applySourceCreate(saved, created, ['web'])).toEqual({
      ...saved,
      unit: { ...saved.unit, sources: [...saved.unit.sources, web] },
    });
  });

  it('replaces a source with the same id instead of adding a second one', () => {
    const renamed = { ...saved.unit.sources[0], name: 'Renamed' };
    const created: Unit = { ...saved, unit: { ...saved.unit, sources: [renamed] } };

    expect(applySourceCreate(saved, created, ['in']).unit.sources).toEqual([renamed]);
  });

  it('takes the creation token of the created source and drops tokens of absent sources', () => {
    const web = { id: 'web', type: 'otlp', supported_telemetry: ['logs' as const] };
    const created = withNewSourceCreationToken(
      { ...saved, unit: { ...saved.unit, sources: [...saved.unit.sources, web] } },
      'web'
    );
    const base: Unit = { ...saved, ui_metadata: { source_creations: { gone: 'old' }, other: 1 } };

    const result = applySourceCreate(base, created, ['web']);
    expect(getSourceCreationToken(result, 'web')).toBe(getSourceCreationToken(created, 'web'));
    expect(result.ui_metadata).toEqual({
      other: 1,
      source_creations: { web: getSourceCreationToken(created, 'web') },
    });
  });
});

describe('getSourceCreationToken', () => {
  it.each(['constructor', '__proto__', 'toString'])(
    'reads no token for a source %s that has none',
    (id) => {
      expect(getSourceCreationToken(saved, id)).toBeUndefined();
    }
  );

  it.each(['constructor', '__proto__'])('keeps the token of a created source %s', (id) => {
    const source = { id, type: 'otlp', supported_telemetry: ['logs' as const] };
    const created = withNewSourceCreationToken(
      { ...saved, unit: { ...saved.unit, sources: [...saved.unit.sources, source] } },
      id
    );
    const result = applySourceCreate(saved, created, [id]);

    expect(getSourceCreationToken(result, id)).toEqual(expect.any(String));
    expect(getSourceCreationToken(result, id)).toBe(getSourceCreationToken(created, id));
    expect(Object.getPrototypeOf(result.ui_metadata)).toBe(Object.prototype);
  });
});

describe('withNewSourceCreationToken', () => {
  it('writes a new token each time a source is created', () => {
    const first = withNewSourceCreationToken(saved, 'in');
    const second = withNewSourceCreationToken(first, 'in');
    expect(getSourceCreationToken(first, 'in')).toEqual(expect.any(String));
    expect(getSourceCreationToken(second, 'in')).not.toBe(getSourceCreationToken(first, 'in'));
  });
});
