/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { SetTeamButton } from './set_team_button';
import { useOwnershipTeams } from '../../data/ownership/use_ownership_api';

jest.mock('../../data/ownership/use_ownership_api');

describe('SetTeamButton', () => {
  it('offers accepted teams only, and passes the picked slug on', () => {
    (useOwnershipTeams as jest.Mock).mockReturnValue({
      data: {
        teams: [
          { slug: 'opex', name: 'Opex', status: 'confirmed' },
          { slug: 'maybe', name: 'Maybe', status: 'suggested' },
        ],
      },
    });
    const onSelect = jest.fn();
    render(
      <EuiProvider>
        <I18nProvider>
          <SetTeamButton onSelect={onSelect} testSubject="bulk" />
        </I18nProvider>
      </EuiProvider>
    );

    fireEvent.click(screen.getByTestId('bulkButton'));
    expect(screen.queryByTestId('bulkOption-maybe')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('bulkOption-opex'));

    expect(onSelect).toHaveBeenCalledWith('opex');
  });
});
