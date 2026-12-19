/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LABELED_PROFILE_NAME } from './profiles';
import type { BoostProfile } from './types';
import {
  ALL_PRIVATE_FIELD_ACCESS,
  PROFILE_FIELD_PATHS,
  getIndicesFieldDefaults,
  resolveProfileFieldAccess,
  withPublicFields,
  withReadOnlyHidden,
} from './profile_restrictions';

const publicExcept = (...paths: string[]) =>
  resolveProfileFieldAccess({
    public: PROFILE_FIELD_PATHS.filter((path) => !paths.includes(path)),
    read_only: [],
  });

describe('PROFILE_FIELD_PATHS', () => {
  it('lists every field as Elasticsearch names it', () => {
    expect(PROFILE_FIELD_PATHS).toEqual([
      'indices.min_boost',
      'indices.max_boost',
      'indices.availability',
      'indices.prewarm',
      'indices.pinned',
      'data_streams.recent.min_boost',
      'data_streams.recent.max_boost',
      'data_streams.recent.max_age',
      'data_streams.standard.min_boost',
      'data_streams.standard.max_boost',
      'data_streams.standard.max_age',
      'data_streams.background.min_boost',
      'data_streams.background.max_boost',
    ]);
  });
});

describe('resolveProfileFieldAccess', () => {
  it('makes every field private when neither setting lists it', () => {
    expect(ALL_PRIVATE_FIELD_ACCESS.indices.min_boost).toBe('private');
    expect(ALL_PRIVATE_FIELD_ACCESS.data_streams.background.max_boost).toBe('private');
  });

  it('makes a field listed in both settings read-only', () => {
    const access = resolveProfileFieldAccess({
      public: ['indices.prewarm', 'data_streams.recent.max_age'],
      read_only: ['indices.prewarm'],
    });

    expect(access.indices.prewarm).toBe('read_only');
    expect(access.data_streams.recent.max_age).toBe('public');
    expect(access.data_streams.recent.min_boost).toBe('private');
  });

  it('makes a field listed only in read_only read-only', () => {
    const access = resolveProfileFieldAccess({ public: [], read_only: ['indices.prewarm'] });

    expect(access.indices.prewarm).toBe('read_only');
  });

  it('ignores a period named on its own, which Elasticsearch rejects', () => {
    const access = resolveProfileFieldAccess({ public: ['data_streams.recent'], read_only: [] });

    expect(access.data_streams.recent).toEqual({
      min_boost: 'private',
      max_boost: 'private',
      max_age: 'private',
    });
  });

  it('makes pinned private along with prewarm', () => {
    expect(publicExcept('indices.prewarm').indices.pinned).toBe('private');
    expect(
      resolveProfileFieldAccess({ public: ['indices.pinned'], read_only: ['indices.prewarm'] })
        .indices.pinned
    ).toBe('public');
  });
});

describe('withReadOnlyHidden', () => {
  it('hides read-only boosts and max ages, and keeps the indices options', () => {
    const access = withReadOnlyHidden(
      resolveProfileFieldAccess({
        public: ['indices.min_boost', 'indices.pinned', 'data_streams.recent.min_boost'],
        read_only: ['indices.prewarm', 'data_streams.recent.max_age'],
      })
    );

    expect(access.indices).toMatchObject({
      min_boost: 'public',
      max_boost: 'private',
      prewarm: 'read_only',
      pinned: 'public',
    });
    expect(access.data_streams.recent).toEqual({
      min_boost: 'public',
      max_boost: 'private',
      max_age: 'private',
    });
  });
});

describe('withPublicFields', () => {
  it('keeps the name, the type and the public fields of an indices profile', () => {
    expect(
      withPublicFields(
        {
          name: 'catalog',
          type: 'indices',
          min_boost: 1,
          max_boost: 3,
          availability: 'base',
          prewarm: false,
          pinned: false,
        },
        resolveProfileFieldAccess({
          public: ['indices.min_boost', 'indices.max_boost', 'indices.pinned'],
          read_only: ['indices.prewarm'],
        })
      )
    ).toStrictEqual({
      name: 'catalog',
      type: 'indices',
      min_boost: 1,
      max_boost: 3,
      pinned: false,
    });
  });

  it('leaves out each private field of a period, and a period with none left', () => {
    expect(
      withPublicFields(
        {
          name: 'logs',
          type: 'data_streams',
          recent: { min_boost: 1, max_boost: 2, max_age: '1d' },
          standard: { min_boost: 1, max_boost: 2, max_age: '7d' },
          background: { min_boost: 0, max_boost: 1 },
        },
        publicExcept(
          'data_streams.recent.max_age',
          'data_streams.background.min_boost',
          'data_streams.background.max_boost'
        )
      )
    ).toStrictEqual({
      name: 'logs',
      type: 'data_streams',
      recent: { min_boost: 1, max_boost: 2 },
      standard: { min_boost: 1, max_boost: 2, max_age: '7d' },
    });
  });

  it('keeps only the name and type when every field is private', () => {
    expect(
      withPublicFields(
        { name: 'catalog', type: 'indices', min_boost: 1, max_boost: 3 },
        ALL_PRIVATE_FIELD_ACCESS
      )
    ).toStrictEqual({ name: 'catalog', type: 'indices' });
  });
});

describe('getIndicesFieldDefaults', () => {
  const builtin: BoostProfile = {
    name: LABELED_PROFILE_NAME.defaultIndices,
    is_builtin: true,
    type: 'indices',
    min_boost: 1,
    max_boost: 1,
    availability: 'base',
    prewarm: false,
    pinned: false,
  };
  const allReadOnly = resolveProfileFieldAccess({ public: [], read_only: PROFILE_FIELD_PATHS });
  const noDefaults = { availability: undefined, prewarm: undefined, pinned: undefined };

  it('reads the defaults from the builtin indices profile', () => {
    expect(
      getIndicesFieldDefaults(
        [
          { ...builtin, name: 'custom', is_builtin: false, prewarm: true },
          { ...builtin, name: 'other_builtin', prewarm: true },
          { name: 'streams', is_builtin: true, type: 'data_streams' },
          builtin,
        ],
        allReadOnly.indices
      )
    ).toStrictEqual({ availability: 'base', prewarm: false, pinned: false });
  });

  it('has a default only for the read-only fields', () => {
    expect(
      getIndicesFieldDefaults(
        [builtin],
        resolveProfileFieldAccess({
          public: ['indices.prewarm'],
          read_only: ['indices.pinned'],
        }).indices
      )
    ).toStrictEqual({ availability: undefined, prewarm: undefined, pinned: false });
  });

  it('has no default for a field the builtin profile leaves out', () => {
    expect(
      getIndicesFieldDefaults(
        [{ name: builtin.name, is_builtin: true, type: 'indices', prewarm: true }],
        allReadOnly.indices
      )
    ).toStrictEqual({ availability: undefined, prewarm: true, pinned: undefined });
  });

  it('has no defaults without a builtin indices profile', () => {
    expect(getIndicesFieldDefaults([], allReadOnly.indices)).toStrictEqual(noDefaults);
  });
});
