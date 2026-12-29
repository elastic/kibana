/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { DeleteDestinationConfirmation } from './delete_destination_confirmation';

const renderDialog = (discardSourceNames?: string[]) => {
  const onCancel = jest.fn();
  const onConfirm = jest.fn();
  render(
    <I18nProvider>
      <DeleteDestinationConfirmation
        destinationName="Production"
        discardSourceNames={discardSourceNames}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    </I18nProvider>
  );
  return { onCancel, onConfirm };
};

describe('DeleteDestinationConfirmation', () => {
  it('deletes without a tick when nothing would reach Discard', () => {
    const { onConfirm } = renderDialog();

    expect(screen.queryByTestId('streamsDeleteDestinationDiscard')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('holds the delete until the user ticks, and Cancel sends nothing', () => {
    const { onConfirm, onCancel } = renderDialog(['US Store']);

    expect(screen.getByText('US Store')).toBeInTheDocument();
    expect(screen.getByTestId('confirmModalConfirmButton')).toBeDisabled();
    fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('streamsDeleteDestinationDiscardAcknowledge'));
    fireEvent.click(screen.getByTestId('confirmModalConfirmButton'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('confirmModalCancelButton'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
