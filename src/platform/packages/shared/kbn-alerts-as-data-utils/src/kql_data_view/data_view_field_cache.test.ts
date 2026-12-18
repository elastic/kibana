/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DataViewFieldBase } from '@kbn/es-query';
import { DataViewFieldCache } from './data_view_field_cache';

const createField = (name: string, esType: string = 'keyword'): DataViewFieldBase => ({
  name,
  type: 'string',
  esTypes: [esType],
  scripted: false,
});

describe('DataViewFieldCache', () => {
  beforeEach(() => {
    // Faking `performance` does not move the clock that `lru-cache` reads, so that clock is tied to the faked `Date`.
    jest.useFakeTimers({ doNotFake: ['performance'] });
    jest.spyOn(performance, 'now').mockImplementation(() => Date.now());
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test('returns undefined for a field that was never stored', () => {
    expect(new DataViewFieldCache().get('.alerts-*', 'kibana.alert.rule.name')).toBeUndefined();
  });

  test('returns the stored field for the same index and field name', () => {
    const cache = new DataViewFieldCache();
    const field = createField('kibana.alert.rule.name');
    cache.set('.alerts-*', 'kibana.alert.rule.name', field);

    expect(cache.get('.alerts-*', 'kibana.alert.rule.name')).toEqual(field);
  });

  test('returns null for a field that was stored as left out of data views', () => {
    const cache = new DataViewFieldCache();
    cache.set('.alerts-*', 'threat.enrichments', null);

    expect(cache.get('.alerts-*', 'threat.enrichments')).toBeNull();
  });

  test('keeps entries of different indices apart', () => {
    const cache = new DataViewFieldCache();
    cache.set('.alerts-a', 'message', createField('message', 'keyword'));
    cache.set('.alerts-b', 'message', createField('message', 'text'));

    expect(cache.get('.alerts-a', 'message')).toEqual(createField('message', 'keyword'));
    expect(cache.get('.alerts-b', 'message')).toEqual(createField('message', 'text'));
  });

  test('drops an entry once it has expired', () => {
    const cache = new DataViewFieldCache({ ttlMs: 1000 });
    const field = createField('kibana.alert.rule.name');
    cache.set('.alerts-*', 'kibana.alert.rule.name', field);

    jest.advanceTimersByTime(1000);
    expect(cache.get('.alerts-*', 'kibana.alert.rule.name')).toEqual(field);

    jest.advanceTimersByTime(1);
    expect(cache.get('.alerts-*', 'kibana.alert.rule.name')).toBeUndefined();
  });

  test('expires an entry that is still being read', () => {
    const cache = new DataViewFieldCache({ ttlMs: 1000 });
    cache.set('.alerts-*', 'kibana.alert.rule.name', createField('kibana.alert.rule.name'));

    jest.advanceTimersByTime(600);
    expect(cache.get('.alerts-*', 'kibana.alert.rule.name')).toBeDefined();

    jest.advanceTimersByTime(401);
    expect(cache.get('.alerts-*', 'kibana.alert.rule.name')).toBeUndefined();
  });

  test('evicts the entry that was stored first when none has been read', () => {
    const cache = new DataViewFieldCache({ maxSize: 2 });
    cache.set('.alerts-*', 'first', createField('first'));
    cache.set('.alerts-*', 'second', createField('second'));
    cache.set('.alerts-*', 'third', createField('third'));

    expect(cache.get('.alerts-*', 'first')).toBeUndefined();
    expect(cache.get('.alerts-*', 'second')).toEqual(createField('second'));
    expect(cache.get('.alerts-*', 'third')).toEqual(createField('third'));
  });

  test('evicts the least recently read entry when it is full', () => {
    const cache = new DataViewFieldCache({ maxSize: 2 });
    cache.set('.alerts-*', 'first', createField('first'));
    cache.set('.alerts-*', 'second', createField('second'));
    cache.get('.alerts-*', 'first');
    cache.set('.alerts-*', 'third', createField('third'));

    expect(cache.get('.alerts-*', 'first')).toEqual(createField('first'));
    expect(cache.get('.alerts-*', 'second')).toBeUndefined();
    expect(cache.get('.alerts-*', 'third')).toEqual(createField('third'));
  });

  test('keeps a field that was stored as left out of data views when it is read', () => {
    const cache = new DataViewFieldCache({ maxSize: 2 });
    cache.set('.alerts-*', 'threat.enrichments', null);
    cache.set('.alerts-*', 'second', createField('second'));
    cache.get('.alerts-*', 'threat.enrichments');
    cache.set('.alerts-*', 'third', createField('third'));

    expect(cache.get('.alerts-*', 'threat.enrichments')).toBeNull();
    expect(cache.get('.alerts-*', 'second')).toBeUndefined();
  });

  test('does not evict another entry when an existing one is stored again', () => {
    const cache = new DataViewFieldCache({ maxSize: 2 });
    cache.set('.alerts-*', 'first', createField('first'));
    cache.set('.alerts-*', 'second', createField('second', 'keyword'));
    cache.set('.alerts-*', 'second', createField('second', 'text'));

    expect(cache.get('.alerts-*', 'first')).toEqual(createField('first'));
    expect(cache.get('.alerts-*', 'second')).toEqual(createField('second', 'text'));
  });
});
