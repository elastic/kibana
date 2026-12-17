/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isLabeledProfileName } from './profiles';
import type { BoostProfile, BoostProfileInput, IndicesBoostProfile } from './types';

/**
 * Set per field through `serverless.search.boost_profile.restrictions.public` and `.read_only`.
 * Elasticsearch leaves private fields out of responses and rejects them in requests. It returns
 * read-only fields but rejects them in requests too, even unchanged.
 */
export type FieldAccess = 'public' | 'read_only' | 'private';

export const INDICES_PROFILE_FIELDS = [
  'min_boost',
  'max_boost',
  'availability',
  'prewarm',
  'pinned',
] as const;

export type IndicesProfileField = (typeof INDICES_PROFILE_FIELDS)[number];

export const BOOST_PERIOD_NAMES = ['recent', 'standard', 'background'] as const;

export type BoostPeriodName = (typeof BOOST_PERIOD_NAMES)[number];

export const BOOST_PERIOD_FIELDS = {
  recent: ['min_boost', 'max_boost', 'max_age'],
  standard: ['min_boost', 'max_boost', 'max_age'],
  background: ['min_boost', 'max_boost'],
} as const;

export type BoostPeriodField<Period extends BoostPeriodName> =
  (typeof BOOST_PERIOD_FIELDS)[Period][number];

export type DataStreamsProfileFieldAccess = {
  readonly [Period in BoostPeriodName]: Readonly<Record<BoostPeriodField<Period>, FieldAccess>>;
};

export interface ProfileFieldAccess {
  indices: Readonly<Record<IndicesProfileField, FieldAccess>>;
  data_streams: DataStreamsProfileFieldAccess;
}

/** A field as a restriction names it, such as `indices.prewarm` or `data_streams.recent.max_age`. */
export type ProfileFieldPath =
  | `indices.${IndicesProfileField}`
  | {
      [Period in BoostPeriodName]: `data_streams.${Period}.${BoostPeriodField<Period>}`;
    }[BoostPeriodName];

/** Every field a restriction can name. */
export const PROFILE_FIELD_PATHS: readonly ProfileFieldPath[] = [
  ...INDICES_PROFILE_FIELDS.map((field): ProfileFieldPath => `indices.${field}`),
  ...BOOST_PERIOD_FIELDS.recent.map((field): ProfileFieldPath => `data_streams.recent.${field}`),
  ...BOOST_PERIOD_FIELDS.standard.map(
    (field): ProfileFieldPath => `data_streams.standard.${field}`
  ),
  ...BOOST_PERIOD_FIELDS.background.map(
    (field): ProfileFieldPath => `data_streams.background.${field}`
  ),
];

/** The two settings, as Elasticsearch returns them: lists of paths, which may name anything. */
export interface ProfileRestrictions {
  public: readonly string[];
  read_only: readonly string[];
}

/** Every field is private unless a setting lists it. A field `read_only` lists is read-only. */
export const resolveProfileFieldAccess = (
  restrictions: ProfileRestrictions
): ProfileFieldAccess => {
  const getAccess = (path: ProfileFieldPath): FieldAccess => {
    if (restrictions.read_only.includes(path)) return 'read_only';
    return restrictions.public.includes(path) ? 'public' : 'private';
  };
  const getPeriodAccess = (period: BoostPeriodName) => ({
    min_boost: getAccess(`data_streams.${period}.min_boost`),
    max_boost: getAccess(`data_streams.${period}.max_boost`),
  });
  const prewarm = getAccess('indices.prewarm');

  return {
    indices: {
      min_boost: getAccess('indices.min_boost'),
      max_boost: getAccess('indices.max_boost'),
      availability: getAccess('indices.availability'),
      prewarm,
      // Pinned needs prewarm.
      pinned: prewarm === 'private' ? 'private' : getAccess('indices.pinned'),
    },
    data_streams: {
      recent: { ...getPeriodAccess('recent'), max_age: getAccess('data_streams.recent.max_age') },
      standard: {
        ...getPeriodAccess('standard'),
        max_age: getAccess('data_streams.standard.max_age'),
      },
      background: getPeriodAccess('background'),
    },
  };
};

/** The default of each read-only indices field. */
export type IndicesFieldDefaults = Pick<IndicesBoostProfile, 'availability' | 'prewarm' | 'pinned'>;

/** The builtin indices profile's values for the read-only fields, which are their defaults. */
export const getIndicesFieldDefaults = (
  profiles: readonly BoostProfile[],
  fieldAccess: ProfileFieldAccess['indices']
): IndicesFieldDefaults => {
  const builtin = profiles.find(
    (profile): profile is IndicesBoostProfile =>
      profile.is_builtin && profile.type === 'indices' && isLabeledProfileName(profile.name)
  );
  const getDefault = <Field extends keyof IndicesFieldDefaults>(
    field: Field
  ): IndicesFieldDefaults[Field] =>
    fieldAccess[field] === 'read_only' ? builtin?.[field] : undefined;
  return {
    availability: getDefault('availability'),
    prewarm: getDefault('prewarm'),
    pinned: getDefault('pinned'),
  };
};

/** What Elasticsearch defaults to: no field listed, so all private. */
export const ALL_PRIVATE_FIELD_ACCESS = resolveProfileFieldAccess({ public: [], read_only: [] });

export const isFieldShown = (access: FieldAccess): boolean => access !== 'private';

const hideReadOnly = (access: FieldAccess): FieldAccess =>
  access === 'read_only' ? 'private' : access;

/**
 * For a new profile. A read-only field can't be set, so Elasticsearch applies its own default. The
 * indices options keep showing. The boosts and max ages are hidden, since the form can't know
 * Elasticsearch's.
 */
export const withReadOnlyHidden = ({
  indices,
  data_streams: { recent, standard, background },
}: ProfileFieldAccess): ProfileFieldAccess => ({
  indices: {
    min_boost: hideReadOnly(indices.min_boost),
    max_boost: hideReadOnly(indices.max_boost),
    availability: indices.availability,
    prewarm: indices.prewarm,
    pinned: indices.pinned,
  },
  data_streams: {
    recent: {
      min_boost: hideReadOnly(recent.min_boost),
      max_boost: hideReadOnly(recent.max_boost),
      max_age: hideReadOnly(recent.max_age),
    },
    standard: {
      min_boost: hideReadOnly(standard.min_boost),
      max_boost: hideReadOnly(standard.max_boost),
      max_age: hideReadOnly(standard.max_age),
    },
    background: {
      min_boost: hideReadOnly(background.min_boost),
      max_boost: hideReadOnly(background.max_boost),
    },
  },
});

/** Whether every period field shows, so the form holds the real values of a data streams profile. */
export const areAllPeriodFieldsShown = ({ data_streams: periods }: ProfileFieldAccess): boolean =>
  BOOST_PERIOD_NAMES.every((period) => Object.values(periods[period]).every(isFieldShown));

const pickPublic = <Values extends object, Field extends keyof Values>(
  values: Values,
  fields: readonly Field[],
  access: Readonly<Record<Field, FieldAccess>>
): Partial<Pick<Values, Field>> => {
  const picked: Partial<Pick<Values, Field>> = {};
  for (const field of fields) {
    if (access[field] === 'public' && values[field] !== undefined) {
      picked[field] = values[field];
    }
  }
  return picked;
};

// A period with no public field counts as private.
const pickPublicPeriod = <Values extends object, Field extends keyof Values>(
  values: Values | undefined,
  fields: readonly Field[],
  access: Readonly<Record<Field, FieldAccess>>
): Partial<Pick<Values, Field>> | undefined => {
  const picked = values && pickPublic(values, fields, access);
  return picked && Object.keys(picked).length > 0 ? picked : undefined;
};

/** Leaves out every field that isn't public, so Elasticsearch doesn't reject the request. */
export const withPublicFields = (
  profile: BoostProfileInput,
  fieldAccess: ProfileFieldAccess
): BoostProfileInput => {
  const { name } = profile;
  if (profile.type === 'indices') {
    return {
      name,
      type: profile.type,
      ...pickPublic(profile, INDICES_PROFILE_FIELDS, fieldAccess.indices),
    };
  }
  const access = fieldAccess.data_streams;
  const recent = pickPublicPeriod(profile.recent, BOOST_PERIOD_FIELDS.recent, access.recent);
  const standard = pickPublicPeriod(
    profile.standard,
    BOOST_PERIOD_FIELDS.standard,
    access.standard
  );
  const background = pickPublicPeriod(
    profile.background,
    BOOST_PERIOD_FIELDS.background,
    access.background
  );
  return {
    name,
    type: profile.type,
    ...(recent && { recent }),
    ...(standard && { standard }),
    ...(background && { background }),
  };
};
