/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { FallbackTeamSection } from './fallback_team_section';

jest.mock('../../../data/ownership/use_ownership_api', () => ({
  useOwnershipTeams: () => ({
    isLoading: false,
    data: {
      teams: [
        { slug: 'sre', name: 'SRE', status: 'accepted' },
        { slug: 'maybe', name: 'Maybe', status: 'suggested' },
      ],
    },
  }),
}));

const wrap = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <I18nProvider>{ui}</I18nProvider>
    </EuiProvider>
  );

describe('FallbackTeamSection', () => {
  it('is empty by default and offers only active teams', () => {
    const setFallbackTeam = jest.fn();
    wrap(
      <FallbackTeamSection
        fallbackTeam=""
        isSaving={false}
        setFallbackTeam={setFallbackTeam}
        canEdit
      />
    );

    expect(screen.getByTestId('comboBoxSearchInput')).toHaveValue('');
    fireEvent.click(screen.getByTestId('comboBoxToggleListButton'));

    expect(screen.getByRole('option', { name: 'SRE' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Maybe' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: 'SRE' }));
    expect(setFallbackTeam).toHaveBeenCalledWith('sre');
  });

  it('shows the team set and clears it to empty', () => {
    const setFallbackTeam = jest.fn();
    wrap(
      <FallbackTeamSection
        fallbackTeam="sre"
        isSaving={false}
        setFallbackTeam={setFallbackTeam}
        canEdit
      />
    );

    expect(screen.getByTestId('comboBoxSearchInput')).toHaveValue('SRE');
    fireEvent.click(screen.getByTestId('comboBoxClearButton'));
    expect(setFallbackTeam).toHaveBeenCalledWith('');
  });
});
