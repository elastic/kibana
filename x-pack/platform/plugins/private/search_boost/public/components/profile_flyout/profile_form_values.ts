/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BoostLimits, MaxAge, MaxAgeUnit } from '../../../common/profile_validation';
import {
  formatMaxAge,
  getHighestAcceptableMaxBoost,
  parseMaxAge,
  validateMaxAge,
} from '../../../common/profile_validation';
import type {
  BoostAgedPeriod,
  BoostLimitsByType,
  BoostPeriod,
  BoostProfile,
  BoostProfileInput,
  BoostProfileType,
  CompleteDataStreamsBoostProfile,
} from '../../../common/types';
import type {
  IndicesFieldDefaults,
  ProfileFieldAccess,
} from '../../../common/profile_restrictions';
import { withPublicFields } from '../../../common/profile_restrictions';

/** The numbers are the text in their fields, so they can be empty while the user retypes them. */
export interface BoostRangeValues {
  minBoost: string;
  maxBoost: string;
}

export interface AgedPeriodValues extends BoostRangeValues {
  maxAge: string;
  maxAgeUnit: MaxAgeUnit;
}

export interface IndicesValues extends BoostRangeValues {
  oneExtraCopy: boolean;
  prewarm: boolean;
  pinned: boolean;
}

/** The fields of both types, so switching the type keeps what was entered for each. */
export interface ProfileFormValues {
  name: string;
  type: BoostProfileType;
  indices: IndicesValues;
  recent: AgedPeriodValues;
  standard: AgedPeriodValues;
  background: BoostRangeValues;
}

export type BoostRangeFieldsName = 'indices' | 'recent' | 'standard' | 'background';
export type AgedPeriodName = 'recent' | 'standard';

const DEFAULT_MIN_BOOST = 1;

/** Reads a number field, `undefined` when it's empty. */
export const parseNumber = (text: string): number | undefined =>
  text.trim() === '' ? undefined : Number(text);

export const toMaxAge = ({ maxAge, maxAgeUnit }: AgedPeriodValues): MaxAge | undefined => {
  const value = parseNumber(maxAge);
  return value === undefined ? undefined : { value, unit: maxAgeUnit };
};

/** The min boost a new profile starts with: 1, kept within the limits. */
export const getDefaultMinBoost = ({ minBoost, maxBoost }: BoostLimits): number =>
  Math.min(Math.max(DEFAULT_MIN_BOOST, minBoost), maxBoost);

const getDefaultRange = (limits: BoostLimits): BoostRangeValues => {
  const minBoost = getDefaultMinBoost(limits);
  const maxBoost = getHighestAcceptableMaxBoost(minBoost, limits);
  return { minBoost: String(minBoost), maxBoost: String(maxBoost) };
};

/**
 * The values a new profile starts with: the default min boost and the highest max boost the
 * limits of each type allow, for every period, and recent and standard data up to 1 and 7 days
 * old.
 */
export const getDefaultValues = (
  type: BoostProfileType,
  limits: BoostLimitsByType,
  indicesDefaults: IndicesFieldDefaults
): ProfileFormValues => {
  const indicesRange = getDefaultRange(limits.indices);
  const dataStreamsRange = getDefaultRange(limits.data_streams);
  const prewarm = indicesDefaults.prewarm ?? true;
  return {
    name: '',
    type,
    indices: {
      ...indicesRange,
      oneExtraCopy: indicesDefaults.availability === 'one_extra_copy',
      prewarm,
      pinned: prewarm && (indicesDefaults.pinned ?? true),
    },
    recent: { ...dataStreamsRange, maxAge: '1', maxAgeUnit: 'd' },
    standard: { ...dataStreamsRange, maxAge: '7', maxAgeUnit: 'd' },
    background: dataStreamsRange,
  };
};

const toRangeValues = (
  { min_boost: min, max_boost: max }: Partial<BoostPeriod> = {},
  fallback: BoostRangeValues
): BoostRangeValues => ({
  minBoost: min === undefined ? fallback.minBoost : String(min),
  maxBoost: max === undefined ? fallback.maxBoost : String(max),
});

const toAgedPeriodValues = (
  period: Partial<BoostAgedPeriod> = {},
  fallback: AgedPeriodValues
): AgedPeriodValues => {
  const range = toRangeValues(period, fallback);
  if (period.max_age === undefined) {
    return { ...range, maxAge: fallback.maxAge, maxAgeUnit: fallback.maxAgeUnit };
  }
  const maxAge = parseMaxAge(period.max_age);
  return {
    ...range,
    maxAge: maxAge ? String(maxAge.value) : '',
    maxAgeUnit: maxAge?.unit ?? 'd',
  };
};

/**
 * Fills in the settings of a profile, keeping the name and the values of the other type. A field
 * the profile came without, because the project keeps it private, keeps its value from `values`.
 */
export const withProfileSettings = (
  values: ProfileFormValues,
  profile: BoostProfile
): ProfileFormValues => {
  if (profile.type === 'indices') {
    const {
      availability,
      prewarm = values.indices.prewarm,
      pinned = values.indices.pinned,
    } = profile;
    return {
      ...values,
      indices: {
        ...toRangeValues(profile, values.indices),
        oneExtraCopy:
          availability === undefined
            ? values.indices.oneExtraCopy
            : availability === 'one_extra_copy',
        prewarm,
        pinned: prewarm && pinned,
      },
    };
  }
  return {
    ...values,
    recent: toAgedPeriodValues(profile.recent, values.recent),
    standard: toAgedPeriodValues(profile.standard, values.standard),
    background: toRangeValues(profile.background, values.background),
  };
};

/** The values of a saved profile, as the form reads them. */
export const toProfileFormValues = (
  profile: BoostProfile,
  limits: BoostLimitsByType,
  indicesDefaults: IndicesFieldDefaults
): ProfileFormValues => ({
  ...withProfileSettings(getDefaultValues(profile.type, limits, indicesDefaults), profile),
  name: profile.name,
});

const toPeriod = ({ minBoost, maxBoost }: BoostRangeValues): BoostPeriod => ({
  min_boost: Number(minBoost),
  max_boost: Number(maxBoost),
});

const toAgedPeriod = (values: AgedPeriodValues): BoostAgedPeriod => ({
  ...toPeriod(values),
  max_age: formatMaxAge({
    value: Number(values.maxAge),
    unit: values.maxAgeUnit,
  }),
});

/** The profile to save, from values that passed validation, without the fields that aren't public. */
export const toProfileInput = (
  { name, type, indices, recent, standard, background }: ProfileFormValues,
  fieldAccess: ProfileFieldAccess
): BoostProfileInput => {
  if (type === 'indices') {
    const { oneExtraCopy, prewarm, pinned } = indices;
    return withPublicFields(
      {
        name,
        type,
        ...toPeriod(indices),
        availability: oneExtraCopy ? 'one_extra_copy' : 'base',
        prewarm,
        pinned: prewarm && pinned,
      },
      fieldAccess
    );
  }
  return withPublicFields(
    {
      name,
      type,
      recent: toAgedPeriod(recent),
      standard: toAgedPeriod(standard),
      background: toPeriod(background),
    },
    fieldAccess
  );
};

const toTimelineBoost = (text: string, fallback: string): number => {
  const boost = parseNumber(text);
  return boost !== undefined && Number.isFinite(boost) ? boost : Number(fallback);
};

const toTimelinePeriod = (values: BoostRangeValues, fallback: BoostRangeValues): BoostPeriod => ({
  min_boost: toTimelineBoost(values.minBoost, fallback.minBoost),
  max_boost: toTimelineBoost(values.maxBoost, fallback.maxBoost),
});

const toTimelineAgedPeriod = (
  values: AgedPeriodValues,
  fallback: AgedPeriodValues
): BoostAgedPeriod => {
  const maxAge = toMaxAge(values);
  const fallbackMaxAge = toMaxAge(fallback);
  const shownMaxAge = maxAge && !validateMaxAge(maxAge) ? maxAge : fallbackMaxAge;
  return {
    ...toTimelinePeriod(values, fallback),
    max_age: shownMaxAge ? formatMaxAge(shownMaxAge) : '0',
  };
};

/**
 * The data streams profile the form holds, for the timeline, using `fallback` only for an empty
 * field, a boost that isn't a finite number, or a max age that isn't a whole number within the
 * allowed range, so a typed number still shows as entered.
 */
export const toTimelineProfile = (
  values: ProfileFormValues,
  fallback: ProfileFormValues
): CompleteDataStreamsBoostProfile => ({
  name: values.name,
  is_builtin: false,
  type: 'data_streams',
  recent: toTimelineAgedPeriod(values.recent, fallback.recent),
  standard: toTimelineAgedPeriod(values.standard, fallback.standard),
  background: toTimelinePeriod(values.background, fallback.background),
});
