/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, screen } from '@testing-library/react';
import { AddDataModal } from './add_data_modal';
import { renderWithServices } from './add_data.mock';

describe('AddDataModal', () => {
  it('renders the catalog under an "Add data" title', async () => {
    renderWithServices(<AddDataModal onClose={jest.fn()} />);

    expect(screen.getByRole('dialog', { name: 'Add data' })).toBeInTheDocument();
    expect(await screen.findByTestId('alertZeroAddDataCard-aws')).toBeInTheDocument();
  });

  it('closes from the close button', () => {
    const onClose = jest.fn();
    renderWithServices(<AddDataModal onClose={onClose} />);

    fireEvent.click(screen.getByLabelText('Closes this modal window'));

    expect(onClose).toHaveBeenCalled();
  });

  it('closes before navigating to an integration', async () => {
    const onClose = jest.fn();
    const { core } = renderWithServices(<AddDataModal onClose={onClose} />);

    fireEvent.click(await screen.findByTestId('alertZeroAddDataBrowseAll'));

    expect(onClose).toHaveBeenCalled();
    expect(core.application.navigateToUrl).toHaveBeenCalledWith(
      '/app/integrations/browse/security'
    );
  });
});
