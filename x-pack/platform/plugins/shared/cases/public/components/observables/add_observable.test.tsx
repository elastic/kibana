/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { noCasesPermissions, renderWithTestingProviders } from '../../common/mock';
import type { AddObservableProps } from './add_observable';
import { AddObservable } from './add_observable';
import { mockCase, mockObservables } from '../../containers/mock';
import { licensingMock } from '@kbn/licensing-plugin/public/mocks';
import userEvent from '@testing-library/user-event';
import { screen } from '@testing-library/react';
import { bulkCreateObservables } from '../../containers/api';
import { KibanaServices } from '../../common/lib/kibana';

jest.mock('../../containers/api');

const platinumLicense = licensingMock.createLicense({
  license: { type: 'platinum' },
});

const basicLicense = licensingMock.createLicense({
  license: { type: 'basic' },
});

const getConfigMock = jest.spyOn(KibanaServices, 'getConfig');
const getCasesConfig = (
  observablesTypeWritesEnabled: boolean
): ReturnType<typeof KibanaServices.getConfig> =>
  ({ observablesTypeWrites: { enabled: observablesTypeWritesEnabled } }) as ReturnType<
    typeof KibanaServices.getConfig
  >;

describe('AddObservable', () => {
  const props: AddObservableProps = {
    caseData: mockCase,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    getConfigMock.mockReturnValue(getCasesConfig(false));
  });

  it('renders the button as enabled when subscribed to platinum', async () => {
    renderWithTestingProviders(<AddObservable {...props} />, {
      wrapperProps: { license: platinumLicense },
    });

    const addButton = screen.getByTestId('cases-observables-add');

    expect(addButton).toBeInTheDocument();
    expect(addButton).toBeEnabled();
  });

  it('opens the modal when clicked', async () => {
    renderWithTestingProviders(<AddObservable {...props} />, {
      wrapperProps: { license: platinumLicense },
    });

    const addButton = screen.getByTestId('cases-observables-add');

    expect(addButton).toBeInTheDocument();
    expect(addButton).toBeEnabled();

    await userEvent.click(addButton);

    expect(await screen.findByTestId('cases-observables-add-modal')).toBeInTheDocument();
  });

  const submitObservable = async () => {
    await userEvent.click(screen.getByTestId('cases-observables-add'));
    await userEvent.click(screen.getByTestId('observable-type-select'));
    await userEvent.click(screen.getByRole('option', { name: 'IPv4' }));

    await userEvent.click(screen.getByTestId('observable-value-field'));
    await userEvent.paste('127.0.0.1');

    await userEvent.click(screen.getByTestId('save-observable'));
  };

  it('keeps the form open when the observable is not added', async () => {
    const observable = { description: '', typeKey: 'observable-type-ipv4', value: '127.0.0.1' };
    jest.mocked(bulkCreateObservables).mockResolvedValueOnce({
      added: [],
      skipped_duplicates: [observable],
      skipped_over_limit: [],
      total_observables: 1,
    });
    renderWithTestingProviders(<AddObservable {...props} />, {
      wrapperProps: { license: platinumLicense },
    });

    await submitObservable();

    expect(jest.mocked(bulkCreateObservables)).toHaveBeenCalledWith('mock-id', [observable]);
    expect(screen.getByTestId('cases-observables-add-modal')).toBeInTheDocument();
    expect(screen.getByTestId('observable-value-field')).toHaveValue('127.0.0.1');
  });

  it('submits the data on save', async () => {
    jest.mocked(bulkCreateObservables).mockResolvedValueOnce({
      added: [mockObservables[0]],
      skipped_duplicates: [],
      skipped_over_limit: [],
      total_observables: 1,
    });
    renderWithTestingProviders(<AddObservable {...props} />, {
      wrapperProps: { license: platinumLicense },
    });

    await userEvent.click(screen.getByTestId('cases-observables-add'));
    await userEvent.click(screen.getByTestId('observable-type-select'));
    await userEvent.click(screen.getByRole('option', { name: 'IPv4' }));

    await userEvent.click(screen.getByTestId('observable-value-field'));
    await userEvent.paste('127.0.0.1');

    await userEvent.click(screen.getByTestId('save-observable'));

    expect(screen.queryByTestId('cases-observables-add-modal')).not.toBeInTheDocument();

    expect(jest.mocked(bulkCreateObservables)).toHaveBeenCalledWith('mock-id', [
      { description: '', typeKey: 'observable-type-ipv4', value: '127.0.0.1' },
    ]);
  });

  it.each([
    [false, 50],
    [true, 10_000],
  ])(
    'renders the button as disabled when the case is at its limit (observable type writes %s)',
    (observablesTypeWritesEnabled, limit) => {
      getConfigMock.mockReturnValue(getCasesConfig(observablesTypeWritesEnabled));

      renderWithTestingProviders(
        <AddObservable caseData={{ ...mockCase, totalObservables: limit }} />,
        { wrapperProps: { license: platinumLicense } }
      );

      const addButton = screen.getByTestId('cases-observables-add');
      expect(addButton).toBeDisabled();
      expect(addButton).toHaveAttribute(
        'title',
        `This case holds the maximum of ${limit.toLocaleString('en-US')} observables`
      );
    }
  );

  it('renders the button as disabled when the case is past its limit', () => {
    renderWithTestingProviders(<AddObservable caseData={{ ...mockCase, totalObservables: 57 }} />, {
      wrapperProps: { license: platinumLicense },
    });

    const addButton = screen.getByTestId('cases-observables-add');
    expect(addButton).toBeDisabled();
    expect(addButton).toHaveAttribute(
      'title',
      'This case holds more than the maximum of 50 observables'
    );
  });

  it.each([
    [false, 49],
    [true, 9_999],
    [true, 50],
  ])(
    'renders the button as enabled below the limit (observable type writes %s, %s observables)',
    (observablesTypeWritesEnabled, totalObservables) => {
      getConfigMock.mockReturnValue(getCasesConfig(observablesTypeWritesEnabled));

      renderWithTestingProviders(<AddObservable caseData={{ ...mockCase, totalObservables }} />, {
        wrapperProps: { license: platinumLicense },
      });

      const addButton = screen.getByTestId('cases-observables-add');
      expect(addButton).toBeEnabled();
      expect(addButton).not.toHaveAttribute('title');
    }
  );

  it('renders the button as disabled when license is too low', async () => {
    renderWithTestingProviders(<AddObservable {...props} />, {
      wrapperProps: { license: basicLicense },
    });

    const addButton = screen.getByTestId('cases-observables-add');

    expect(addButton).toBeInTheDocument();
    expect(addButton).toBeDisabled();
  });

  it('does not render the button with insufficient permissions', async () => {
    renderWithTestingProviders(<AddObservable {...props} />, {
      wrapperProps: { permissions: noCasesPermissions() },
    });

    expect(screen.queryByTestId('cases-observables-add')).not.toBeInTheDocument();
  });
});
