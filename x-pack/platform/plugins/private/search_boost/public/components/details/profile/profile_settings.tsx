/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiHealth, EuiSpacer, EuiText, EuiTextColor, useEuiTheme } from '@elastic/eui';
import { isCompleteDataStreamsProfile } from '../../../../common/profiles';
import type {
  IndicesFieldDefaults,
  ProfileFieldAccess,
} from '../../../../common/profile_restrictions';
import { BOOST_PERIOD_NAMES, isFieldShown } from '../../../../common/profile_restrictions';
import type {
  BoostAgedPeriod,
  BoostPeriod,
  BoostProfile,
  CompleteDataStreamsBoostProfile,
  DataStreamsBoostProfile,
  IndicesBoostProfile,
} from '../../../../common/types';
import {
  formatBoostRange,
  formatPeriodAges,
  getBoostPeriods,
  useBoostPeriodColors,
} from '../../boost_timeline';
import { BOOST_PERIOD_LABELS, formatAge } from '../../boost_timeline/boost_periods';
import { formatBoost } from '../../format';
import { DetailsSection } from '../details_section';
import type { SettingsListItem } from '../settings_list';
import { SettingsList } from '../settings_list';
import {
  BOOST_PERIOD_DESCRIPTIONS,
  OFF_LABEL,
  SETTINGS_TITLE,
  ON_LABEL,
  PROFILE_SETTING_DESCRIPTIONS,
  PROFILE_SETTING_LABELS,
  SKIPPED_LABEL,
  formatMaxBoostOnly,
  formatMinBoostOnly,
  formatPeriodBoost,
  formatPeriodMaxAge,
} from '../../../translations';

const OnOffBadge = ({ isOn }: { isOn: boolean }) => (
  <EuiBadge color={isOn ? 'success' : 'default'}>{isOn ? ON_LABEL : OFF_LABEL}</EuiBadge>
);

// When only one boost comes, it shows alone with its label.
const formatPartialBoostRange = ({
  min_boost: min,
  max_boost: max,
}: Partial<BoostPeriod>): string | undefined => {
  if (min !== undefined && max !== undefined)
    return formatBoostRange({ min_boost: min, max_boost: max });
  if (min !== undefined) return formatMinBoostOnly(formatBoost(min));
  return max === undefined ? undefined : formatMaxBoostOnly(formatBoost(max));
};

// Required fields show when they came; optional ones show unless private. A read-only one left out
// shows the builtin's value.
const getIndicesItems = (
  profile: IndicesBoostProfile,
  fieldAccess: ProfileFieldAccess['indices'],
  defaults: IndicesFieldDefaults
): SettingsListItem[] => {
  const boost = formatPartialBoostRange(profile);
  const availability = profile.availability ?? defaults.availability;
  const prewarm = profile.prewarm ?? defaults.prewarm;
  const pinned = profile.pinned ?? defaults.pinned;
  const items: Array<SettingsListItem | false> = [
    boost !== undefined && {
      id: 'boost',
      label: PROFILE_SETTING_LABELS.boost,
      value: boost,
    },
    isFieldShown(fieldAccess.availability) &&
      availability !== undefined && {
        id: 'oneExtraCopy',
        label: PROFILE_SETTING_LABELS.oneExtraCopy,
        info: PROFILE_SETTING_DESCRIPTIONS.oneExtraCopy,
        value: <OnOffBadge isOn={availability === 'one_extra_copy'} />,
      },
    isFieldShown(fieldAccess.prewarm) &&
      prewarm !== undefined && {
        id: 'prewarm',
        label: PROFILE_SETTING_LABELS.prewarm,
        info: PROFILE_SETTING_DESCRIPTIONS.prewarm,
        value: <OnOffBadge isOn={prewarm} />,
      },
    isFieldShown(fieldAccess.pinned) &&
      pinned !== undefined && {
        id: 'pinned',
        label: PROFILE_SETTING_LABELS.pinned,
        info: PROFILE_SETTING_DESCRIPTIONS.pinned,
        value: <OnOffBadge isOn={pinned} />,
      },
  ];
  return items.filter((item): item is SettingsListItem => item !== false);
};

const CompleteDataStreamsSettings = ({ profile }: { profile: CompleteDataStreamsBoostProfile }) => {
  const { euiTheme } = useEuiTheme();
  const colors = useBoostPeriodColors();

  // A skipped period never holds data: it keeps its boost, muted, and says why in its tooltip. Its
  // dot takes the disabled color, which is too light for text.
  const items = getBoostPeriods(profile).map<SettingsListItem>((period) => {
    const { id, label, boost, skippedReason } = period;
    return {
      id,
      label: (
        <EuiHealth color={skippedReason ? euiTheme.colors.textDisabled : colors[id]}>
          {label}
        </EuiHealth>
      ),
      info: skippedReason ? (
        <>
          {BOOST_PERIOD_DESCRIPTIONS[id]}
          <EuiSpacer size="s" />
          {skippedReason}
        </>
      ) : (
        BOOST_PERIOD_DESCRIPTIONS[id]
      ),
      isMuted: Boolean(skippedReason),
      value: (
        <EuiTextColor component="div" color={skippedReason ? 'subdued' : 'inherit'}>
          {formatPeriodBoost(formatBoostRange(boost))}
          <EuiText size="xs" color="subdued">
            {skippedReason ? SKIPPED_LABEL : formatPeriodAges(period)}
          </EuiText>
        </EuiTextColor>
      ),
    };
  });

  return <SettingsList items={items} data-test-subj="searchBoostProfileSettingsList" />;
};

/** Each period with the fields that came, when the project keeps some of them private. */
const getPartialDataStreamsItems = (profile: DataStreamsBoostProfile): SettingsListItem[] =>
  BOOST_PERIOD_NAMES.flatMap((id) => {
    const period: Partial<BoostAgedPeriod> = profile[id] ?? {};
    const range = formatPartialBoostRange(period);
    const boost = range === undefined ? undefined : formatPeriodBoost(range);
    const maxAge =
      period.max_age === undefined ? undefined : formatPeriodMaxAge(formatAge(period.max_age));
    if (!boost && !maxAge) return [];
    return [
      {
        id,
        label: BOOST_PERIOD_LABELS[id],
        info: BOOST_PERIOD_DESCRIPTIONS[id],
        value: (
          <EuiTextColor component="div" color="inherit">
            {boost}
            {maxAge && (
              <EuiText size="xs" color="subdued">
                {maxAge}
              </EuiText>
            )}
          </EuiTextColor>
        ),
      },
    ];
  });

export interface ProfileSettingsProps {
  profile: BoostProfile;
  fieldAccess: ProfileFieldAccess;
  indicesDefaults: IndicesFieldDefaults;
}

/** Left out when the project keeps every setting of the profile private. */
export const ProfileSettings = ({
  profile,
  fieldAccess,
  indicesDefaults,
}: ProfileSettingsProps) => {
  if (isCompleteDataStreamsProfile(profile)) {
    return (
      <DetailsSection title={SETTINGS_TITLE} data-test-subj="searchBoostProfileSettings">
        <CompleteDataStreamsSettings profile={profile} />
      </DetailsSection>
    );
  }
  const items =
    profile.type === 'indices'
      ? getIndicesItems(profile, fieldAccess.indices, indicesDefaults)
      : getPartialDataStreamsItems(profile);
  if (items.length === 0) {
    return null;
  }
  return (
    <DetailsSection title={SETTINGS_TITLE} data-test-subj="searchBoostProfileSettings">
      <SettingsList items={items} data-test-subj="searchBoostProfileSettingsList" />
    </DetailsSection>
  );
};
