/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BoostLimitsByType, BoostProfileInput } from '../../common/types';
import { getProfileInputError } from './profile_input_error';

describe('getProfileInputError', () => {
  const LIMITS_BY_TYPE: BoostLimitsByType = {
    indices: { minBoost: 1, maxBoost: 20 },
    data_streams: { minBoost: 1, maxBoost: 1 },
  };

  const indicesProfile: BoostProfileInput = {
    name: 'catalog-fast',
    type: 'indices',
    min_boost: 2,
    max_boost: 20,
    availability: 'base',
    prewarm: true,
    pinned: false,
  };

  const dataStreamsProfile: BoostProfileInput = {
    name: 'logs-recent',
    type: 'data_streams',
    recent: { min_boost: 1, max_boost: 1, max_age: '1d' },
    standard: { min_boost: 1, max_boost: 1, max_age: '7d' },
    background: { min_boost: 1, max_boost: 1 },
  };

  it.each([indicesProfile, dataStreamsProfile])('accepts a valid $type profile', (profile) => {
    expect(getProfileInputError(profile, LIMITS_BY_TYPE)).toBeUndefined();
  });

  it('checks an indices profile against the indices limits', () => {
    expect(
      getProfileInputError({ ...indicesProfile, max_boost: 21 }, LIMITS_BY_TYPE)
    ).toStrictEqual({ field: 'max_boost', message: 'Enter a value from 1 to 20.' });
  });

  it('checks each period of a data streams profile against the data streams limits', () => {
    expect(
      getProfileInputError(
        { ...dataStreamsProfile, standard: { min_boost: 1, max_boost: 2, max_age: '7d' } },
        LIMITS_BY_TYPE
      )
    ).toStrictEqual({ field: 'standard.max_boost', message: 'Enter a value from 1 to 1.' });
  });

  it('checks the min boost before the max boost', () => {
    expect(
      getProfileInputError(
        { ...dataStreamsProfile, background: { min_boost: 0, max_boost: 0 } },
        LIMITS_BY_TYPE
      )
    ).toStrictEqual({ field: 'background.min_boost', message: 'Enter a value from 1 to 1.' });
  });

  it('rejects a standard max age below the recent one', () => {
    expect(
      getProfileInputError(
        { ...dataStreamsProfile, standard: { min_boost: 1, max_boost: 1, max_age: '12h' } },
        LIMITS_BY_TYPE
      )
    ).toStrictEqual({
      field: 'standard.max_age',
      message: "Must be at least the recent phase's age.",
    });
  });

  it('rejects a max age that is not in hours or days', () => {
    expect(
      getProfileInputError(
        { ...dataStreamsProfile, recent: { min_boost: 1, max_boost: 1, max_age: '90m' } },
        LIMITS_BY_TYPE
      )
    ).toStrictEqual({ field: 'recent.max_age', message: 'Enter an age.' });
  });
});
