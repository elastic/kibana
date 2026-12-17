/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { ProfileRestrictions } from '../../../../common/profile_restrictions';
import {
  ALL_PRIVATE_FIELD_ACCESS,
  PROFILE_FIELD_PATHS,
  resolveProfileFieldAccess,
} from '../../../../common/profile_restrictions';
import type { BoostProfile, IndicesBoostProfile } from '../../../../common/types';
import {
  ALL_PUBLIC_FIELD_ACCESS,
  ALL_READ_ONLY_FIELD_ACCESS,
  MOCK_INDICES_DEFAULTS,
  READ_ONLY_INDICES_DEFAULTS,
} from '../../test_utils/mock_boost_data';
import { getMockProfile } from '../../test_utils/mock_details_data';
import type { ProfileSettingsProps } from './profile_settings';
import { ProfileSettings } from './profile_settings';

const renderSettings = ({
  profile = getMockProfile('catalog-fast'),
  fieldAccess = ALL_PUBLIC_FIELD_ACCESS,
  indicesDefaults = MOCK_INDICES_DEFAULTS,
}: Partial<ProfileSettingsProps> = {}) =>
  render(
    <I18nProvider>
      <ProfileSettings
        profile={profile}
        fieldAccess={fieldAccess}
        indicesDefaults={indicesDefaults}
      />
    </I18nProvider>
  );

const withRestrictions = (restrictions: Partial<ProfileRestrictions>) =>
  resolveProfileFieldAccess({ public: PROFILE_FIELD_PATHS, read_only: [], ...restrictions });

const getSetting = (id: string) => screen.queryByTestId(`searchBoostSetting-${id}`);

describe('ProfileSettings', () => {
  it('shows every indices field when all are public', () => {
    renderSettings();

    expect(getSetting('boost')).toHaveTextContent('2–8.5');
    expect(getSetting('oneExtraCopy')).toHaveTextContent('On');
    expect(getSetting('prewarm')).toHaveTextContent('On');
    expect(getSetting('pinned')).toHaveTextContent('Off');
  });

  it('shows the builtin value of a read-only field the profile leaves out', () => {
    const { availability, prewarm, pinned, ...profile } = getMockProfile(
      'catalog-fast'
    ) as IndicesBoostProfile;
    renderSettings({
      profile,
      fieldAccess: ALL_READ_ONLY_FIELD_ACCESS,
      indicesDefaults: READ_ONLY_INDICES_DEFAULTS,
    });

    expect(getSetting('oneExtraCopy')).toHaveTextContent('Off');
    expect(getSetting('prewarm')).toHaveTextContent('On');
    expect(getSetting('pinned')).toHaveTextContent('On');
  });

  it('leaves out a public field the profile leaves out', () => {
    const { availability, prewarm, pinned, ...profile } = getMockProfile(
      'catalog-fast'
    ) as IndicesBoostProfile;
    renderSettings({ profile });

    expect(getSetting('oneExtraCopy')).not.toBeInTheDocument();
    expect(getSetting('prewarm')).not.toBeInTheDocument();
    expect(getSetting('pinned')).not.toBeInTheDocument();
  });

  it('shows nothing for a read-only field when the builtin leaves it out', () => {
    const { availability, prewarm, pinned, ...profile } = getMockProfile(
      'catalog-fast'
    ) as IndicesBoostProfile;
    renderSettings({
      profile,
      fieldAccess: ALL_READ_ONLY_FIELD_ACCESS,
      indicesDefaults: { availability: 'one_extra_copy', prewarm: false, pinned: undefined },
    });

    expect(getSetting('oneExtraCopy')).toHaveTextContent('On');
    expect(getSetting('prewarm')).toHaveTextContent('Off');
    expect(getSetting('pinned')).not.toBeInTheDocument();
  });

  it('shows a boost alone with its label when the other one is private', () => {
    const { min_boost: _, ...profile } = getMockProfile('catalog-fast') as IndicesBoostProfile;
    renderSettings({ profile });

    expect(getSetting('boost')).toHaveTextContent('Max 8.5');
  });

  it('shows read-only fields and leaves out private ones', () => {
    renderSettings({
      fieldAccess: withRestrictions({
        public: PROFILE_FIELD_PATHS.filter((path) => path !== 'indices.availability'),
        read_only: ['indices.prewarm'],
      }),
    });

    expect(getSetting('oneExtraCopy')).not.toBeInTheDocument();
    expect(getSetting('prewarm')).toHaveTextContent('On');
    expect(getSetting('pinned')).toBeInTheDocument();
  });

  it('leaves out pinned along with a private prewarm', () => {
    renderSettings({
      fieldAccess: withRestrictions({
        public: PROFILE_FIELD_PATHS.filter((path) => path !== 'indices.prewarm'),
      }),
    });

    expect(getSetting('prewarm')).not.toBeInTheDocument();
    expect(getSetting('pinned')).not.toBeInTheDocument();
  });

  it.each(['indices', 'data_streams'] as const)(
    'leaves out the section for a %s profile whose fields are all private',
    (type) => {
      const profile = { name: 'builtin', is_builtin: true, type } as BoostProfile;
      renderSettings({ profile, fieldAccess: ALL_PRIVATE_FIELD_ACCESS });

      expect(screen.queryByTestId('searchBoostProfileSettings')).not.toBeInTheDocument();
    }
  );

  it('shows each period of a data streams profile with every field', () => {
    renderSettings({ profile: getMockProfile('logs-recent-week') });

    expect(getSetting('recent')).toHaveTextContent('1.5–5,000 boost');
    expect(getSetting('recent')).toHaveTextContent('Data up to 1 day old');
    expect(getSetting('background')).toHaveTextContent('Data older than 7 days');
  });

  it('shows only the fields that came for a data streams profile missing some', () => {
    renderSettings({
      profile: {
        name: 'logs',
        is_builtin: false,
        type: 'data_streams',
        recent: { min_boost: 1, max_boost: 5 },
        standard: { max_age: '7d' },
      },
    });

    expect(getSetting('recent')).toHaveTextContent('1–5 boost');
    expect(getSetting('recent')).not.toHaveTextContent('Max age');
    expect(getSetting('standard')).toHaveTextContent('Max age 7 days');
    expect(getSetting('standard')).not.toHaveTextContent('boost');
    expect(getSetting('background')).not.toBeInTheDocument();
  });
});
