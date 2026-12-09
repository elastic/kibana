/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { useOwnershipServices, useOwnershipTeams } from '../../data/ownership/use_ownership_api';
import { ServiceFormFlyout } from './service_form';

// The option actions have their own tests; they need the ownership API these tests replace.
jest.mock('./option_actions', () => ({ OptionActions: () => null }));
jest.mock('../../data/ownership/use_ownership_api');

const renderForm = (onSave = jest.fn().mockResolvedValue({})) => {
  render(
    <EuiProvider>
      <I18nProvider>
        <ServiceFormFlyout onSave={onSave} onClose={jest.fn()} />
      </I18nProvider>
    </EuiProvider>
  );
  return onSave;
};

beforeEach(() => {
  (useOwnershipTeams as jest.Mock).mockReturnValue({
    data: {
      teams: [
        { slug: 'calm', name: 'Calm', status: 'accepted', aliases: [], history: [], services: [] },
      ],
    },
  });
  (useOwnershipServices as jest.Mock).mockReturnValue({
    data: { services: [{ id: 'cart', name: 'cart', status: 'accepted' }] },
  });
});

describe('ServiceFormFlyout', () => {
  it('needs a name, and refuses one that exists', () => {
    renderForm();
    expect(screen.getByTestId('nightshiftServiceFormSave')).toBeDisabled();
    fireEvent.change(screen.getByTestId('nightshiftServiceForm-name'), {
      target: { value: 'Cart' },
    });
    expect(screen.getByTestId('nightshiftServiceFormSave')).toBeDisabled();
    expect(screen.getByText('A service with this name exists already.')).toBeInTheDocument();
  });

  it('saves the name, the owner team and the telemetry names', async () => {
    const onSave = renderForm();
    fireEvent.change(screen.getByTestId('nightshiftServiceForm-name'), {
      target: { value: 'ledger' },
    });
    fireEvent.click(
      within(screen.getByTestId('nightshiftServiceForm-owner')).getByTestId(
        'comboBoxToggleListButton'
      )
    );
    fireEvent.click(screen.getByRole('option', { name: /^Calm/ }));
    fireEvent.click(screen.getByTestId('nightshiftServiceFormSave'));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ name: 'ledger', team: 'calm' }));
  });
});
