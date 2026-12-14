/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expandDottedObject } from './expand_dotted';
import { expandFlatSource } from './expand_flat_source';

jest.mock('./expand_dotted', () => {
  const actual = jest.requireActual('./expand_dotted');
  return { ...actual, expandDottedObject: jest.fn(actual.expandDottedObject) };
});

const expandDottedObjectMock = jest.mocked(expandDottedObject);

type Source = Record<string, unknown>;

const copy = (source: Source): Source => JSON.parse(JSON.stringify(source));

describe('expandFlatSource', () => {
  beforeEach(() => {
    expandDottedObjectMock.mockClear();
  });

  it('returns a source with no dotted key as it is, including a key with brackets', () => {
    const source = { 'labels[0]': 'a', process: { pid: 4 } };

    expect(expandFlatSource(source)).toBe(source);
  });

  it('keeps the object references of a nested source', () => {
    const processField = { entity_id: 'p1' };
    const source = { process: processField };

    expect(expandFlatSource(source).process).toBe(processField);
  });

  describe('a source with a nested object and a flat key under the same root', () => {
    const createAlertSource = (): Source => ({
      '@timestamp': '2026-12-01T12:00:00.000Z',
      event: { id: 'e1', category: ['process'] },
      process: { entity_id: 'p1', parent: { entity_id: 'p0' } },
      'event.kind': 'signal',
      'process.parent.name': 'cmd.exe',
      'kibana.alert.rule.name': 'Rule R',
    });

    it('expands it in the single pass, without the helper', () => {
      expect(expandFlatSource(createAlertSource())).toEqual({
        '@timestamp': '2026-12-01T12:00:00.000Z',
        event: { id: 'e1', category: ['process'], kind: 'signal' },
        process: { entity_id: 'p1', parent: { entity_id: 'p0', name: 'cmd.exe' } },
        kibana: { alert: { rule: { name: 'Rule R' } } },
      });
      expect(expandDottedObjectMock).not.toHaveBeenCalled();
    });

    it('does not change the source it was given', () => {
      const source = createAlertSource();

      expandFlatSource(source);

      expect(source).toEqual(createAlertSource());
    });
  });

  describe('a key longer than the expansion limit', () => {
    const longKey = Array.from({ length: 200 }, () => 'a').join('.');

    it('is kept as it is while the other keys are expanded', () => {
      expect(expandFlatSource({ [longKey]: 1, 'event.id': 'e1' })).toEqual({
        [longKey]: 1,
        event: { id: 'e1' },
      });
      expect(expandDottedObjectMock).not.toHaveBeenCalled();
    });

    it('is kept as it is when the source goes through the helper', () => {
      expect(expandFlatSource({ [longKey]: 1, 'labels[0]': 'a', 'event.id': 'e1' })).toEqual({
        [longKey]: 1,
        labels: { 0: 'a' },
        event: { id: 'e1' },
      });
      expect(expandDottedObjectMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('parity with expandDottedObject', () => {
    const fixtures: Record<string, Source> = {
      'flat document': { '@timestamp': 't', 'event.id': 'e1', 'process.pid': 4, 'a.b.c.d': 'x' },
      'nested document': { '@timestamp': 't', event: { id: 'e1' }, process: { pid: 4 } },
      'mixed shapes under one root, flat first': { 'process.pid': 4, process: { name: 'a' } },
      'mixed shapes under one root, nested first': { process: { name: 'a' }, 'process.pid': 4 },
      'same leaf in both shapes, flat first': { 'a.b': 1, a: { b: 2 } },
      'same leaf in both shapes, nested first': { a: { b: 2 }, 'a.b': 1 },
      'scalar against object, scalar first': { a: 1, 'a.b': 2 },
      'scalar against object, object first': { 'a.b': 2, a: 1 },
      'scalar against a deeper object': { 'a.b': 1, 'a.b.c': 2 },
      'same leaf as arrays in both shapes': { 'a.b': [1], a: { b: [2, 3] } },
      'null leaf': { 'a.b': null, 'c.d': 'x' },
      'null against a deeper object': { 'a.b': null, 'a.b.c': 1 },
      'nested object then a deeper flat key': { a: { b: { c: 1 } }, 'a.b.d': 2, 'a.e': 3 },
      'nested array then a flat key into it': { a: [{ b: 1 }], 'a.0.c': 2 },
      'two flat keys into the same nested object': { a: { b: 1 }, 'a.c': 2, 'a.d.e': 3 },
      'bracket key': { 'a[0].b': 1, 'c.d': 2 },
      'array of objects as a leaf': { 'a.b': [{ c: 1 }, { c: 2 }] },
      'single element array where a scalar is usual': { 'event.category': ['process'], 'a.b': 1 },
      'scalar where an array is usual': { 'event.category': 'process', 'event.type': 'start' },
      'numeric segment': { 'a.0.b': 1 },
      'empty segment': { 'a..b': 1 },
      'proto segment': { '__proto__.polluted': true, 'a.b': 1 },
      'constructor segment': { 'constructor.prototype.polluted': true, 'a.b': 1 },
    };

    it.each(Object.keys(fixtures))('matches the helper for %s', (name) => {
      const expected = expandDottedObject(copy(fixtures[name]));

      expect(expandFlatSource(copy(fixtures[name]))).toEqual(expected);
    });

    it('does not write to an object prototype', () => {
      expandFlatSource({ '__proto__.polluted': true, 'constructor.prototype.polluted': true });

      expect(({} as Source).polluted).toBeUndefined();
      expect(Object.prototype).not.toHaveProperty('polluted');
    });

    it('does not change the source it was given', () => {
      const source = { 'process.pid': 4, process: { name: 'a' }, 'a.b': [1] };

      expandFlatSource(source);

      expect(source).toEqual({ 'process.pid': 4, process: { name: 'a' }, 'a.b': [1] });
    });
  });
});
