/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  BoostProfile,
  BoostProfileBase,
  BoostProfileType,
  CompleteDataStreamsBoostProfile,
} from './types';

export const LABELED_PROFILE_NAME = {
  defaultIndices: '_indices_boost_1',
  dataStreams1d: '_data_streams_boost_1_1d',
  dataStreams3d: '_data_streams_boost_1_3d',
  defaultDataStreams7d: '_data_streams_boost_1_7d',
} as const;

/**
 * TODO: remove once the Elasticsearch snapshots no longer serve the previous builtin profile names.
 * https://github.com/elastic/kibana/issues/312022
 */
export const LEGACY_LABELED_PROFILE_NAME = {
  defaultIndices: 'default_indices',
  dataStreams1d: 'data_streams_1d',
  dataStreams3d: 'data_streams_3d',
  defaultDataStreams7d: 'default_data_streams_7d',
} as const;

/** An Elastic-managed profile with its own label and description. */
export type LabeledProfileName =
  | (typeof LABELED_PROFILE_NAME)[keyof typeof LABELED_PROFILE_NAME]
  | (typeof LEGACY_LABELED_PROFILE_NAME)[keyof typeof LEGACY_LABELED_PROFILE_NAME];

export const LABELED_PROFILE_NAMES: Readonly<
  Record<BoostProfileType, readonly LabeledProfileName[]>
> = {
  indices: [LABELED_PROFILE_NAME.defaultIndices],
  data_streams: [
    LABELED_PROFILE_NAME.dataStreams1d,
    LABELED_PROFILE_NAME.dataStreams3d,
    LABELED_PROFILE_NAME.defaultDataStreams7d,
  ],
};

/**
 * The labeled profile marked as the default, per type. Indices have none, because the label of
 * their only labeled profile already says "Default".
 */
export const DEFAULT_LABELED_PROFILE_NAMES: Readonly<
  Record<BoostProfileType, LabeledProfileName | undefined>
> = {
  indices: undefined,
  data_streams: LABELED_PROFILE_NAME.defaultDataStreams7d,
};

const ALL_LABELED_PROFILE_NAMES: readonly string[] = [
  ...Object.values(LABELED_PROFILE_NAME),
  ...Object.values(LEGACY_LABELED_PROFILE_NAME),
];

export const isLabeledProfileName = (name: string): name is LabeledProfileName =>
  ALL_LABELED_PROFILE_NAMES.includes(name);

/** Whether Elastic manages the profile, so it can't be edited. */
export const isManagedProfile = ({ is_builtin: isBuiltin }: BoostProfileBase): boolean => isBuiltin;

/** A data streams profile that came with every period field, so its timeline can be drawn. */
export const isCompleteDataStreamsProfile = (
  profile: BoostProfile
): profile is CompleteDataStreamsBoostProfile =>
  profile.type === 'data_streams' &&
  [profile.recent, profile.standard].every(
    (period) =>
      period?.min_boost !== undefined &&
      period.max_boost !== undefined &&
      period.max_age !== undefined
  ) &&
  profile.background?.min_boost !== undefined &&
  profile.background.max_boost !== undefined;

const CONVERTED_PROFILE_NAME_PREFIX = '_converted';

export const isConvertedProfileName = (name: string): boolean =>
  name.startsWith(CONVERTED_PROFILE_NAME_PREFIX);
