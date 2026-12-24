/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BoostLimits } from '../../../common/profile_validation';
import type {
  BoostLimitsByType,
  DataStreamsBoostProfile,
  IndicesBoostProfile,
} from '../../../common/types';
import { ALL_PUBLIC_FIELD_ACCESS, MOCK_INDICES_DEFAULTS } from '../test_utils/mock_boost_data';
import {
  getDefaultMinBoost,
  getDefaultValues,
  toProfileInput,
  toTimelineProfile,
  withProfileSettings,
} from './profile_form_values';

const bothTypes = (limits: BoostLimits): BoostLimitsByType => ({
  indices: limits,
  data_streams: limits,
});

const LIMITS = bothTypes({ minBoost: 1, maxBoost: 19 });

const indicesProfile: IndicesBoostProfile = {
  name: 'storefront-search',
  is_builtin: false,
  type: 'indices',
  min_boost: 3,
  max_boost: 15,
  availability: 'one_extra_copy',
  prewarm: true,
  pinned: false,
};

const dataStreamsProfile: DataStreamsBoostProfile = {
  name: 'clickstream-recent',
  is_builtin: false,
  type: 'data_streams',
  recent: { min_boost: 2, max_boost: 19, max_age: '12h' },
  standard: { min_boost: 1, max_boost: 10, max_age: '3d' },
  background: { min_boost: 1, max_boost: 2 },
};

describe('getDefaultMinBoost', () => {
  it.each([
    [{ minBoost: 1, maxBoost: 19 }, 1],
    [{ minBoost: 0, maxBoost: 5000 }, 1],
    [{ minBoost: 2, maxBoost: 19 }, 2],
    [{ minBoost: 0, maxBoost: 0.5 }, 0.5],
  ])('keeps 1 within %p', (limits, expected) => {
    expect(getDefaultMinBoost(limits)).toBe(expected);
  });
});

describe('getDefaultValues', () => {
  it('starts every period at a min boost of 1 and the highest max boost', () => {
    const values = getDefaultValues('indices', LIMITS, MOCK_INDICES_DEFAULTS);

    expect(values.indices).toEqual({
      minBoost: '1',
      maxBoost: '19',
      oneExtraCopy: false,
      prewarm: true,
      pinned: true,
    });
    expect(values.recent).toEqual({ minBoost: '1', maxBoost: '19', maxAge: '1', maxAgeUnit: 'd' });
    expect(values.standard).toEqual({
      minBoost: '1',
      maxBoost: '19',
      maxAge: '7',
      maxAgeUnit: 'd',
    });
  });

  it('starts the indices options from the defaults it gets', () => {
    const values = getDefaultValues('indices', LIMITS, {
      availability: 'one_extra_copy',
      prewarm: false,
      pinned: false,
    });

    expect(values.indices).toEqual(
      expect.objectContaining({ oneExtraCopy: true, prewarm: false, pinned: false })
    );
  });

  it('starts pinned off when prewarm starts off', () => {
    const values = getDefaultValues('indices', LIMITS, { prewarm: false });

    expect(values.indices).toEqual(expect.objectContaining({ prewarm: false, pinned: false }));
  });

  it('keeps the defaults within the limits and the ratio', () => {
    expect(
      getDefaultValues(
        'indices',
        bothTypes({ minBoost: 2, maxBoost: 19, maxRatio: 3 }),
        MOCK_INDICES_DEFAULTS
      ).indices
    ).toEqual(expect.objectContaining({ minBoost: '2', maxBoost: '6' }));
    expect(
      getDefaultValues('indices', bothTypes({ minBoost: 0, maxBoost: 0.5 }), MOCK_INDICES_DEFAULTS)
        .indices
    ).toEqual(expect.objectContaining({ minBoost: '0.5', maxBoost: '0.5' }));
  });

  it('starts the fields of each type within the limits of that type', () => {
    const values = getDefaultValues(
      'indices',
      {
        indices: { minBoost: 1, maxBoost: 20 },
        data_streams: { minBoost: 1, maxBoost: 1 },
      },
      MOCK_INDICES_DEFAULTS
    );

    expect(values.indices).toEqual(expect.objectContaining({ minBoost: '1', maxBoost: '20' }));
    expect(values.recent).toEqual(expect.objectContaining({ minBoost: '1', maxBoost: '1' }));
    expect(values.standard).toEqual(expect.objectContaining({ minBoost: '1', maxBoost: '1' }));
    expect(values.background).toEqual({ minBoost: '1', maxBoost: '1' });
  });
});

describe('withProfileSettings', () => {
  it('fills in an indices profile, keeping the name', () => {
    const values = withProfileSettings(
      getDefaultValues('indices', LIMITS, MOCK_INDICES_DEFAULTS),
      indicesProfile
    );

    expect(values.name).toBe('');
    expect(values.indices).toEqual({
      minBoost: '3',
      maxBoost: '15',
      oneExtraCopy: true,
      prewarm: true,
      pinned: false,
    });
  });

  it('keeps the value a field starts from when the profile comes without it', () => {
    const { availability, ...profile } = indicesProfile;
    const values = withProfileSettings(
      getDefaultValues('indices', LIMITS, {
        ...MOCK_INDICES_DEFAULTS,
        availability: 'one_extra_copy',
      }),
      profile
    );

    expect(values.indices.oneExtraCopy).toBe(true);
  });

  it('fills in the periods of a data streams profile', () => {
    const values = withProfileSettings(
      getDefaultValues('data_streams', LIMITS, MOCK_INDICES_DEFAULTS),
      dataStreamsProfile
    );

    expect(values.recent).toEqual({ minBoost: '2', maxBoost: '19', maxAge: '12', maxAgeUnit: 'h' });
    expect(values.standard).toEqual({
      minBoost: '1',
      maxBoost: '10',
      maxAge: '3',
      maxAgeUnit: 'd',
    });
    expect(values.background).toEqual({ minBoost: '1', maxBoost: '2' });
  });

  it('leaves a max age in other units empty', () => {
    const values = withProfileSettings(
      getDefaultValues('data_streams', LIMITS, MOCK_INDICES_DEFAULTS),
      {
        ...dataStreamsProfile,
        recent: { ...dataStreamsProfile.recent, max_age: '90m' },
      }
    );

    expect(values.recent).toEqual(expect.objectContaining({ maxAge: '', maxAgeUnit: 'd' }));
  });

  it('never fills in pinned without prewarm', () => {
    const values = withProfileSettings(getDefaultValues('indices', LIMITS, MOCK_INDICES_DEFAULTS), {
      ...indicesProfile,
      prewarm: false,
      pinned: true,
    });

    expect(values.indices.pinned).toBe(false);
  });
});

describe('withProfileSettings for a profile that leaves out fields', () => {
  it('keeps the values they start from', () => {
    const { availability, prewarm, pinned, ...profile } = indicesProfile;

    const { indices } = withProfileSettings(
      getDefaultValues('indices', LIMITS, MOCK_INDICES_DEFAULTS),
      profile
    );

    expect(indices).toEqual({
      minBoost: '3',
      maxBoost: '15',
      oneExtraCopy: false,
      prewarm: true,
      pinned: true,
    });
  });
});

describe('toProfileInput', () => {
  it.each([indicesProfile, dataStreamsProfile])('turns the values back into %p', (profile) => {
    const values = {
      ...withProfileSettings(
        getDefaultValues(profile.type, LIMITS, MOCK_INDICES_DEFAULTS),
        profile
      ),
      name: profile.name,
    };
    // `toEqual` treats an undefined property as missing.
    expect(toProfileInput(values, ALL_PUBLIC_FIELD_ACCESS)).toEqual({
      ...profile,
      is_builtin: undefined,
    });
  });

  it("leaves out the indices options that aren't public", () => {
    const values = {
      ...withProfileSettings(
        getDefaultValues('indices', LIMITS, MOCK_INDICES_DEFAULTS),
        indicesProfile
      ),
      name: indicesProfile.name,
    };

    const input = toProfileInput(values, {
      ...ALL_PUBLIC_FIELD_ACCESS,
      indices: { ...ALL_PUBLIC_FIELD_ACCESS.indices, availability: 'private', pinned: 'read_only' },
    });

    expect(input).toStrictEqual({
      name: 'storefront-search',
      type: 'indices',
      min_boost: 3,
      max_boost: 15,
      prewarm: true,
    });
  });

  it("leaves out the period fields that aren't public", () => {
    const values = {
      ...withProfileSettings(
        getDefaultValues('data_streams', LIMITS, MOCK_INDICES_DEFAULTS),
        dataStreamsProfile
      ),
      name: dataStreamsProfile.name,
    };
    const { data_streams: periodsAccess } = ALL_PUBLIC_FIELD_ACCESS;

    const input = toProfileInput(values, {
      ...ALL_PUBLIC_FIELD_ACCESS,
      data_streams: {
        ...periodsAccess,
        recent: { ...periodsAccess.recent, max_age: 'read_only' },
        background: { min_boost: 'private', max_boost: 'private' },
      },
    });

    expect(input).toStrictEqual({
      name: dataStreamsProfile.name,
      type: 'data_streams',
      recent: {
        min_boost: dataStreamsProfile.recent?.min_boost,
        max_boost: dataStreamsProfile.recent?.max_boost,
      },
      standard: dataStreamsProfile.standard,
    });
  });

  it('turns pinned off along with prewarm', () => {
    const values = getDefaultValues('indices', LIMITS, MOCK_INDICES_DEFAULTS);
    const prewarmOff = { ...values, indices: { ...values.indices, prewarm: false, pinned: true } };

    expect(toProfileInput(prewarmOff, ALL_PUBLIC_FIELD_ACCESS)).toMatchObject({
      prewarm: false,
      pinned: false,
    });
  });
});

describe('toTimelineProfile', () => {
  it('shows the saved value of a field that is empty or invalid', () => {
    const saved = withProfileSettings(
      getDefaultValues('data_streams', LIMITS, MOCK_INDICES_DEFAULTS),
      dataStreamsProfile
    );
    const values = {
      ...saved,
      recent: { ...saved.recent, maxAge: '', minBoost: '' },
      standard: { ...saved.standard, maxAge: '5' },
    };

    expect(toTimelineProfile(values, saved)).toEqual(
      expect.objectContaining({
        recent: { min_boost: 2, max_boost: 19, max_age: '12h' },
        standard: { min_boost: 1, max_boost: 10, max_age: '5d' },
      })
    );
  });
});
