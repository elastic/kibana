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
      newSourceNames={[]}
      isDiscarding={false}
      onCancel={onCancel}
      onDiscard={onDiscard}
      {...props}
    />
  );
  return { onCancel, onDiscard };
};

describe('UnitDiscardModal', () => {
  it('asks to discard the changes without mentioning sources', () => {
    const { onCancel, onDiscard } = renderModal();
    expect(screen.getByText('Discard 3 unsaved changes?')).toBeInTheDocument();
    expect(screen.getByText('The map goes back to how it was last saved.')).toBeInTheDocument();
    expect(screen.queryByTestId('streamsCanvasDiscardNewSources')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Keep editing'));
    fireEvent.click(screen.getByText('Discard changes'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it('says it deletes the new sources without naming them', () => {
    renderModal({ changeCount: 1, newSourceNames: ['US Store'] });
    expect(screen.getByText('Discard 1 unsaved change?')).toBeInTheDocument();
    expect(screen.getByTestId('streamsCanvasDiscardNewSources')).toHaveTextContent(
      'This also deletes the source you added since then, and its API key stops working.'
    );
  });

  it('uses the plural for several new sources', () => {
    renderModal({ newSourceNames: ['US Store', 'EU Store'] });
    expect(screen.getByTestId('streamsCanvasDiscardNewSources')).toHaveTextContent(
      'This also deletes the sources you added since then, and their API keys stop working.'
    );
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
