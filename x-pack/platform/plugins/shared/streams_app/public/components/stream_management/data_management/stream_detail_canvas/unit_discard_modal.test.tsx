/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { UnitDiscardModal, type UnitDiscardModalProps } from './unit_discard_modal';

const renderModal = (props: Partial<UnitDiscardModalProps> = {}) => {
  const onCancel = jest.fn();
  const onDiscard = jest.fn();
  render(
    <UnitDiscardModal
      changeCount={3}
      isDiscarding={false}
      onCancel={onCancel}
      onDiscard={onDiscard}
      {...props}
    />
  );
  return { onCancel, onDiscard };
};

describe('UnitDiscardModal', () => {
  it('asks to discard the changes', () => {
    const { onCancel, onDiscard } = renderModal();
    expect(screen.getByText('Discard 3 unsaved changes?')).toBeInTheDocument();
    expect(screen.getByText('The map goes back to how it was last saved.')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Keep editing'));
    fireEvent.click(screen.getByText('Discard changes'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it('asks before a reload drops the changes', () => {
    const { onCancel, onDiscard } = renderModal({ mode: 'reload' });
    expect(screen.getByText('Discard 3 unsaved changes?')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Reloading the Map discards your unsaved changes and loads the latest saved Map.'
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByText('The map goes back to how it was last saved.')
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Keep editing'));
    fireEvent.click(screen.getByText('Discard and reload'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it('cannot be closed while discarding', () => {
    const { onCancel } = renderModal({ isDiscarding: true });
    expect(screen.getByTestId('streamsCanvasDiscardCancel')).toBeDisabled();
    fireEvent.keyDown(screen.getByTestId('streamsCanvasDiscardModal'), { key: 'Escape' });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('shows a failed Discard and offers to try again', () => {
    renderModal({ error: new Error('Rejected') });
    expect(screen.getByTestId('streamsCanvasDiscardError')).toHaveTextContent('Rejected');
    expect(screen.getByTestId('streamsCanvasDiscardConfirm')).toHaveTextContent('Try again');
  });
});
