/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IStorageWrapper } from '@kbn/kibana-utils-plugin/public';
import { readSavedSort } from './read_saved_sort';

const storageWith = (value: unknown) => ({ get: () => value }) as unknown as IStorageWrapper;

describe('readSavedSort', () => {
  it('returns the saved sort', () => {
    const sort = [{ '@timestamp': { order: 'asc' } }];
    expect(readSavedSort(storageWith(JSON.stringify({ columns: [], sort })), 'id')).toEqual(sort);
  });

  it('keeps an empty sort: the user removed the last sort', () => {
    expect(readSavedSort(storageWith('{"sort":[]}'), 'id')).toEqual([]);
  });

  it.each([
    ['no storage', undefined, undefined],
    ['nothing saved', storageWith(null), undefined],
    ['invalid JSON', storageWith('{'), undefined],
    ['no sort', storageWith('{"columns":[]}'), undefined],
    ['malformed entries', storageWith('{"sort":[{"a":"asc"}]}'), undefined],
    ['unknown order', storageWith('{"sort":[{"a":{"order":"up"}}]}'), undefined],
    ['non-object entries', storageWith('{"sort":["a"]}'), undefined],
  ])('returns undefined for %s', (_name, storage, expected) => {
    expect(readSavedSort(storage, 'id')).toBe(expected);
  });

  it('reads localStorage when there is no storage wrapper, like the table does', () => {
    const sort = [{ a: { order: 'desc' } }];
    window.localStorage.setItem('id', JSON.stringify({ sort }));

    expect(readSavedSort(undefined, 'id')).toEqual(sort);

    window.localStorage.removeItem('id');
  });
});
