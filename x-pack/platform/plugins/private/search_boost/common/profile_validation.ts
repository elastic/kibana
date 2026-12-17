/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

import { splitTimeValue } from './time_value';
import type { ValidationError } from './validation';

/** Operator limits on the boost range of custom profiles, which Elasticsearch enforces on save. */
export interface BoostLimits {
  minBoost: number;
  maxBoost: number;
  maxRatio?: number;
  /** When true, a boost value taken for the API must be a whole number. */
  integersOnly?: boolean;
}

export const MAX_AGE_MAX_DAYS = 3650;

/** The units a max age can be in, in the order the unit menu offers them. */
export const MAX_AGE_UNITS = ['h', 'd'] as const;

export type MaxAgeUnit = (typeof MAX_AGE_UNITS)[number];

/** The max age of a data streams period, in the units Elasticsearch accepts for it. */
export interface MaxAge {
  value: number;
  unit: MaxAgeUnit;
}

export type BoostErrorCode =
  | 'required'
  | 'outOfRange'
  | 'notWholeNumber'
  | 'notPositive'
  | 'belowMin'
  | 'aboveRatio'
  | 'aboveMax'
  | 'belowRatio';
export type BoostError = ValidationError<BoostErrorCode>;

export type MaxAgeErrorCode = 'required' | 'outOfRange' | 'belowRecent' | 'aboveStandard';
export type MaxAgeError = ValidationError<MaxAgeErrorCode>;

const HOURS_PER_UNIT: Readonly<Record<MaxAgeUnit, number>> = { h: 1, d: 24 };

export const MAX_AGE_MAX_VALUES: Readonly<Record<MaxAgeUnit, number>> = {
  h: MAX_AGE_MAX_DAYS * HOURS_PER_UNIT.d,
  d: MAX_AGE_MAX_DAYS,
};

const MIN_BOOST_REQUIRED = i18n.translate('xpack.searchBoost.validation.minBoostRequired', {
  defaultMessage: 'Enter a minimum boost.',
});

const MAX_BOOST_REQUIRED = i18n.translate('xpack.searchBoost.validation.maxBoostRequired', {
  defaultMessage: 'Enter a maximum boost.',
});

const BOOST_NOT_WHOLE_NUMBER = i18n.translate('xpack.searchBoost.validation.boostNotWholeNumber', {
  defaultMessage: 'Enter a whole number.',
});

const MAX_BOOST_NOT_POSITIVE = i18n.translate('xpack.searchBoost.validation.maxBoostNotPositive', {
  defaultMessage: 'Maximum boost must be greater than 0.',
});

const MAX_BOOST_BELOW_MIN = i18n.translate('xpack.searchBoost.validation.maxBoostBelowMin', {
  defaultMessage: 'Maximum boost must be at least the minimum boost.',
});

const MIN_BOOST_ABOVE_MAX = i18n.translate('xpack.searchBoost.validation.minBoostAboveMax', {
  defaultMessage: 'Minimum boost must be at most the maximum boost.',
});

/** Whether the limits allow a single boost value. */
export const isBoostFixed = ({ minBoost, maxBoost }: BoostLimits): boolean => minBoost === maxBoost;

const getBoostOutOfRangeMessage = (limits: BoostLimits): string =>
  isBoostFixed(limits)
    ? i18n.translate('xpack.searchBoost.validation.boostNotFixedValue', {
        defaultMessage: 'Boost must be {boost, number}.',
        values: { boost: limits.minBoost },
      })
    : i18n.translate('xpack.searchBoost.validation.boostOutOfRange', {
        defaultMessage: 'Enter a value from {min, number} to {max, number}.',
        values: { min: limits.minBoost, max: limits.maxBoost },
      });

const getMaxBoostAboveRatioMessage = (maxRatio: number): string =>
  i18n.translate('xpack.searchBoost.validation.maxBoostAboveRatio', {
    defaultMessage: 'Maximum boost must be at most {maxRatio, number} times the minimum boost.',
    values: { maxRatio },
  });

const getMinBoostBelowRatioMessage = (maxRatio: number): string =>
  i18n.translate('xpack.searchBoost.validation.minBoostBelowRatio', {
    defaultMessage:
      'Minimum boost must be at least the maximum boost divided by {maxRatio, number}.',
    values: { maxRatio },
  });

const getMaxAgeMessages = (unit?: MaxAgeUnit): Readonly<Record<MaxAgeErrorCode, string>> => ({
  required: i18n.translate('xpack.searchBoost.validation.maxAgeRequired', {
    defaultMessage: 'Enter an age.',
  }),
  outOfRange:
    unit === 'h'
      ? i18n.translate('xpack.searchBoost.validation.maxAgeOutOfRangeHours', {
          defaultMessage: 'Enter a whole number from 0 up to {max, number} hours.',
          values: { max: MAX_AGE_MAX_VALUES.h },
        })
      : i18n.translate('xpack.searchBoost.validation.maxAgeOutOfRange', {
          defaultMessage: 'Enter a whole number from 0 up to {max, number} days.',
          values: { max: MAX_AGE_MAX_VALUES.d },
        }),
  belowRecent: i18n.translate('xpack.searchBoost.validation.maxAgeBelowRecent', {
    defaultMessage: "Must be at least the recent phase's age.",
  }),
  aboveStandard: i18n.translate('xpack.searchBoost.validation.maxAgeAboveStandard', {
    defaultMessage: "Must be at most the standard phase's age.",
  }),
});

const isWithinLimits = (boost: number, { minBoost, maxBoost }: BoostLimits): boolean =>
  Number.isFinite(boost) && boost >= minBoost && boost <= maxBoost;

const validateBoostValue = (boost: number, limits: BoostLimits): BoostError | undefined => {
  if (!isWithinLimits(boost, limits)) {
    return { code: 'outOfRange', message: getBoostOutOfRangeMessage(limits) };
  }
  return limits.integersOnly && !Number.isInteger(boost)
    ? { code: 'notWholeNumber', message: BOOST_NOT_WHOLE_NUMBER }
    : undefined;
};

/**
 * Checks a min boost, `undefined` when it's missing: within the boost limits, and a whole number
 * when the limits require one. With a max boost the user can't change, it's checked against that
 * one too, as the max boost otherwise is against the min.
 */
export const validateMinBoost = (
  minBoost: number | undefined,
  limits: BoostLimits,
  fixedMaxBoost?: number
): BoostError | undefined => {
  if (minBoost === undefined) {
    return { code: 'required', message: MIN_BOOST_REQUIRED };
  }
  const valueError = validateBoostValue(minBoost, limits);
  if (valueError || fixedMaxBoost === undefined) {
    return valueError;
  }
  if (minBoost > fixedMaxBoost) {
    return { code: 'aboveMax', message: MIN_BOOST_ABOVE_MAX };
  }
  const { maxRatio } = limits;
  return maxRatio && fixedMaxBoost > minBoost * maxRatio
    ? { code: 'belowRatio', message: getMinBoostBelowRatioMessage(maxRatio) }
    : undefined;
};

/**
 * Checks a max boost, `undefined` when it's missing: within the boost limits, a whole number when
 * the limits require one, then against the min boost of its period. The comparisons with the min
 * boost wait until the min boost itself is valid.
 */
export const validateMaxBoost = (
  maxBoost: number | undefined,
  minBoost: number | undefined,
  limits: BoostLimits
): BoostError | undefined => {
  if (maxBoost === undefined) {
    return { code: 'required', message: MAX_BOOST_REQUIRED };
  }
  const valueError = validateBoostValue(maxBoost, limits);
  if (valueError) {
    return valueError;
  }
  if (maxBoost <= 0) {
    return { code: 'notPositive', message: MAX_BOOST_NOT_POSITIVE };
  }
  if (minBoost === undefined || validateMinBoost(minBoost, limits)) {
    return undefined;
  }
  if (maxBoost < minBoost) {
    return { code: 'belowMin', message: MAX_BOOST_BELOW_MIN };
  }
  const { maxRatio } = limits;
  return maxRatio && maxBoost > minBoost * maxRatio
    ? { code: 'aboveRatio', message: getMaxBoostAboveRatioMessage(maxRatio) }
    : undefined;
};

/**
 * The highest max boost the limits allow with a min boost, ignoring the ratio until the min boost
 * is valid.
 */
export const getHighestAcceptableMaxBoost = (
  profileMinBoost: number | undefined,
  limits: BoostLimits
): number => {
  const { maxBoost, maxRatio } = limits;
  return maxRatio && profileMinBoost !== undefined && !validateMinBoost(profileMinBoost, limits)
    ? Math.min(maxBoost, profileMinBoost * maxRatio)
    : maxBoost;
};

/**
 * Bounds for a boost number input. HTML counts `step` from `min`, so a fractional minimum must be
 * ceiled or a step of 1 rejects whole numbers.
 */
export const getBoostInputBounds = (
  integersOnly: boolean,
  min: number,
  max: number
): { min: number; max: number; step?: number } => {
  if (!integersOnly) {
    return { min, max };
  }
  const wholeMin = Math.ceil(min);
  const wholeMax = Math.floor(max);
  return wholeMin > wholeMax ? { min, max } : { min: wholeMin, max: wholeMax, step: 1 };
};

const toHours = ({ value, unit }: MaxAge): number => value * HOURS_PER_UNIT[unit];

const isValidMaxAge = ({ value, unit }: MaxAge): boolean =>
  Number.isSafeInteger(value) && value >= 0 && value <= MAX_AGE_MAX_VALUES[unit];

const maxAgeError = (code: MaxAgeErrorCode, unit?: MaxAgeUnit): MaxAgeError => ({
  code,
  message: getMaxAgeMessages(unit)[code],
});

/**
 * Checks the max age of a period, `undefined` when it's missing: a whole number of hours or days,
 * up to the maximum. A standard max age can't be below the recent one, once that one is valid.
 * With a standard max age the user can't change, a recent one can't be above it.
 */
export const validateMaxAge = (
  maxAge: MaxAge | undefined,
  recentMaxAge?: MaxAge,
  fixedStandardMaxAge?: MaxAge
): MaxAgeError | undefined => {
  if (maxAge === undefined) {
    return maxAgeError('required');
  }
  if (!isValidMaxAge(maxAge)) {
    return maxAgeError('outOfRange', maxAge.unit);
  }
  if (recentMaxAge && isValidMaxAge(recentMaxAge) && toHours(maxAge) < toHours(recentMaxAge)) {
    return maxAgeError('belowRecent');
  }
  return fixedStandardMaxAge &&
    isValidMaxAge(fixedStandardMaxAge) &&
    toHours(maxAge) > toHours(fixedStandardMaxAge)
    ? maxAgeError('aboveStandard')
    : undefined;
};

const isMaxAgeUnit = (unit: string): unit is MaxAgeUnit =>
  MAX_AGE_UNITS.some((maxAgeUnit) => maxAgeUnit === unit);

/** Reads a max age in hours or days, such as "12h". A max age of 0 can come in any unit. */
export const parseMaxAge = (maxAge: string): MaxAge | undefined => {
  const parsed = splitTimeValue(maxAge);
  if (!parsed) {
    return undefined;
  }
  const { size, unit } = parsed;
  if (isMaxAgeUnit(unit)) {
    return { value: size, unit };
  }
  return size === 0 ? { value: 0, unit: 'd' } : undefined;
};

/** Such as "12h", as Elasticsearch takes it. */
export const formatMaxAge = ({ value, unit }: MaxAge): string => `${value}${unit}`;
