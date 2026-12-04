/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  applySourceCreate,
  getSourceCreationId,
  isSameUnit,
  withCreatedSourceIds,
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

const web = { id: 'web', type: 'otlp', supported_telemetry: ['logs' as const] };
const withWeb = (unit: Unit): Unit => ({
  ...unit,
  unit: { ...unit.unit, sources: [...unit.unit.sources, web] },
});

describe('applySourceCreate', () => {
  it('takes only the created sources from the staged unit', () => {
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

  it('takes every creation id the answer lists and keeps the held one for any other source', () => {
    const base: Unit = { ...saved, source_creation_ids: { in: 'held', gone: 'old' } };
    const created: Unit = { ...withWeb(saved), source_creation_ids: { web: 'w-1' } };
    const readded: Unit = { ...withWeb(saved), source_creation_ids: { in: 'new', web: 'w-1' } };

    expect(applySourceCreate(base, created, ['web']).source_creation_ids).toEqual({
      in: 'held',
      web: 'w-1',
    });
    expect(applySourceCreate(base, readded, ['web']).source_creation_ids).toEqual({
      in: 'new',
      web: 'w-1',
    });
  });

  it('holds no creation id for a created source the answer has none for', () => {
    const base: Unit = { ...saved, source_creation_ids: { in: 'held' } };

    expect(applySourceCreate(base, withWeb(saved), ['web']).source_creation_ids).toEqual({
      in: 'held',
    });
  });
});

describe('withCreatedSourceIds', () => {
  const held: Unit = { ...withWeb(saved), source_creation_ids: { in: 'in-1', web: 'w-1' } };
  const storedWith = (ids: Record<string, string>): Unit => ({
    ...saved,
    unit: { ...saved.unit, sources: [...saved.unit.sources, web, { ...web, id: 'api' }] },
    source_creation_ids: ids,
  });

  it('keeps the held id of every source the answer does not list', () => {
    expect(withCreatedSourceIds(storedWith({ api: 'a-1' }), held).source_creation_ids).toEqual({
      in: 'in-1',
      web: 'w-1',
      api: 'a-1',
    });
  });

  it('takes the id of a source the answer lists although the tab held another', () => {
    expect(
      withCreatedSourceIds(storedWith({ web: 'w-2', api: 'a-1' }), held).source_creation_ids
    ).toEqual({ in: 'in-1', web: 'w-2', api: 'a-1' });
  });
});

describe('getSourceCreationId', () => {
  it.each(['constructor', '__proto__', 'toString'])(
    'reads no creation id for a source %s that has none',
    (id) => {
      expect(getSourceCreationId(saved, id)).toBeUndefined();
      expect(getSourceCreationId({ ...saved, source_creation_ids: {} }, id)).toBeUndefined();
    }
  );

  it.each(['constructor', '__proto__'])('keeps the creation id of a created source %s', (id) => {
    const source = { ...web, id };
    const created: Unit = {
      ...saved,
      unit: { ...saved.unit, sources: [...saved.unit.sources, source] },
      source_creation_ids: Object.fromEntries([[id, 'c-1']]),
    };

    const result = applySourceCreate(saved, created, [id]);

    expect(getSourceCreationId(result, id)).toBe('c-1');
    expect(Object.getPrototypeOf(result.source_creation_ids)).toBe(Object.prototype);
  });
});

describe('isSameUnit', () => {
  it('ignores creation ids and nothing else', () => {
    expect(isSameUnit(saved, { ...saved, source_creation_ids: { in: 'c-1' } })).toBe(true);
    expect(isSameUnit(saved, withWeb(saved))).toBe(false);
  });
});
