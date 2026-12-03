/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  parseMaxAge,
  validateMaxAge,
  validateMaxBoost,
  validateMinBoost,
} from '../../common/profile_validation';
import type {
  BoostLimits,
  BoostLimitsByType,
  BoostPeriod,
  BoostProfileInput,
} from '../../common/types';

export interface ProfileInputError {
  /** The path of the field, such as `recent.max_boost`. */
  field: string;
  message: string;
}

const getRangeError = (
  prefix: string,
  { min_boost: minBoost, max_boost: maxBoost }: BoostPeriod,
  limits: BoostLimits
): ProfileInputError | undefined => {
  const minBoostError = validateMinBoost(minBoost, limits);
  if (minBoostError) {
    return { field: `${prefix}min_boost`, message: minBoostError.message };
  }
  const maxBoostError = validateMaxBoost(maxBoost, minBoost, limits);
  return maxBoostError && { field: `${prefix}max_boost`, message: maxBoostError.message };
};

/**
 * The first error in the boosts and max ages of a profile to save, checked as the profile form
 * checks them, against the limits of the profile's type.
 */
export const getProfileInputError = (
  profile: BoostProfileInput,
  limitsByType: BoostLimitsByType
): ProfileInputError | undefined => {
  const limits = limitsByType[profile.type];
  if (profile.type === 'indices') {
    return getRangeError('', profile, limits);
  }
  const { recent, standard, background } = profile;
  const recentMaxAge = parseMaxAge(recent.max_age);
  const recentMaxAgeError = validateMaxAge(recentMaxAge);
  const standardMaxAgeError = validateMaxAge(parseMaxAge(standard.max_age), recentMaxAge);
  return (
    getRangeError('recent.', recent, limits) ??
    getRangeError('standard.', standard, limits) ??
    getRangeError('background.', background, limits) ??
    (recentMaxAgeError && { field: 'recent.max_age', message: recentMaxAgeError.message }) ??
    (standardMaxAgeError && { field: 'standard.max_age', message: standardMaxAgeError.message })
  );
};
