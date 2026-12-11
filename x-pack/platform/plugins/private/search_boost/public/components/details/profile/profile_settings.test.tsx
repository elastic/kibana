/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { ProfileFieldFlags } from '../../../../common/profile_fields';
import type { IndicesBoostProfile } from '../../../../common/types';
import { getMockProfile } from '../../test_utils/mock_details_data';
import { ProfileSettings } from './profile_settings';

const renderSettings = (fieldFlags: ProfileFieldFlags) =>
  render(
    <I18nProvider>
      <ProfileSettings profile={getMockProfile('catalog-fast')} fieldFlags={fieldFlags} />
    </I18nProvider>
  );

const getSetting = (id: string) => screen.queryByTestId(`searchBoostSetting-${id}`);

describe('ProfileSettings', () => {
  it('shows every indices field the flags show', () => {
    renderSettings({ oneExtraCopy: true, prewarm: true, pinned: true });

    expect(getSetting('boost')).toHaveTextContent('2–8.5');
    expect(getSetting('oneExtraCopy')).toHaveTextContent('On');
    expect(getSetting('prewarm')).toHaveTextContent('On');
    expect(getSetting('pinned')).toHaveTextContent('Off');
  });

  it('shows the defaults Elasticsearch applies to fields the profile leaves out', () => {
    const { availability, prewarm, pinned, ...profile } = getMockProfile(
      'catalog-fast'
    ) as IndicesBoostProfile;
    render(
      <I18nProvider>
        <ProfileSettings
          profile={profile}
          fieldFlags={{ oneExtraCopy: true, prewarm: true, pinned: true }}
        />
      </I18nProvider>
    );

    expect(getSetting('oneExtraCopy')).toHaveTextContent('Off');
    expect(getSetting('prewarm')).toHaveTextContent('On');
    expect(getSetting('pinned')).toHaveTextContent('On');
  });

  it('leaves out the fields the flags hide', () => {
    renderSettings({ oneExtraCopy: false, prewarm: false, pinned: true });

    expect(getSetting('boost')).toBeInTheDocument();
    expect(getSetting('oneExtraCopy')).not.toBeInTheDocument();
    expect(getSetting('prewarm')).not.toBeInTheDocument();
    // Pinned needs prewarm, so it's hidden along with it.
    expect(getSetting('pinned')).not.toBeInTheDocument();
  });
});
