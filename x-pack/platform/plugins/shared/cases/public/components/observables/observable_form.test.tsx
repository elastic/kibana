/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ObservableForm, type ObservableFormProps } from './observable_form';
import { renderWithTestingProviders } from '../../common/mock';

describe('ObservableForm', () => {
  const props: ObservableFormProps = {
    isLoading: false,
    onSubmit: jest.fn(),
    onCancel: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders correctly', async () => {
    renderWithTestingProviders(<ObservableForm {...props} />);

    expect(screen.getByTestId('save-observable')).toBeInTheDocument();
  });

  describe('when the user changes the type', () => {
    const selectType = async (name: string) => {
      await userEvent.click(screen.getByTestId('observable-type-select'));
      await userEvent.click(screen.getByRole('option', { name }));
    };

    it('does not keep the error of the previous type', async () => {
      renderWithTestingProviders(<ObservableForm {...props} />);

      await selectType('IPv4');
      await userEvent.type(screen.getByTestId('observable-value-field'), 'example.com');
      await userEvent.click(screen.getByTestId('save-observable'));

      expect(
        await screen.findByText("This value doesn't match the expected format for IPv4.")
      ).toBeInTheDocument();

      await selectType('Domain');
      await userEvent.type(screen.getByTestId('observable-value-field'), 'example.com');
      await userEvent.click(screen.getByTestId('save-observable'));

      expect(
        screen.queryByText("This value doesn't match the expected format for IPv4.")
      ).not.toBeInTheDocument();
      expect(props.onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ typeKey: 'observable-type-domain', value: 'example.com' })
      );
    });

    it('does not submit a value that was valid only for the previous type', async () => {
      renderWithTestingProviders(<ObservableForm {...props} />);

      await selectType('IPv4');
      await userEvent.type(screen.getByTestId('observable-value-field'), '1.1.1.1');
      await selectType('Email');
      await userEvent.click(screen.getByTestId('save-observable'));

      expect(props.onSubmit).not.toHaveBeenCalled();
    });
  });
});
