/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { CanvasSaveArea, type CanvasSaveAreaProps } from './canvas_save_area';

const renderArea = (props: Partial<CanvasSaveAreaProps> = {}) => {
  const onDiscard = jest.fn();
  const onSave = jest.fn();
  render(
    <CanvasSaveArea
      changeCount={2}
      isBusy={false}
      isSaving={false}
      isSaveBlocked={false}
      onDiscard={onDiscard}
      onSave={onSave}
      {...props}
    />
  );
  return { onDiscard, onSave };
};

describe('CanvasSaveArea', () => {
  it('shows the count and runs Discard and Save', () => {
    const { onDiscard, onSave } = renderArea();
    expect(screen.getByTestId('streamsCanvasUnsavedCount')).toHaveTextContent('2 unsaved changes');

    fireEvent.click(screen.getByTestId('streamsCanvasDiscardChanges'));
    fireEvent.click(screen.getByTestId('streamsCanvasSaveChanges'));
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('stays visible but disabled without changes, with the count hidden', () => {
    const { onSave } = renderArea({ changeCount: 0 });
    expect(screen.getByTestId('streamsCanvasUnsavedCount')).toBeEmptyDOMElement();
    expect(screen.getByTestId('streamsCanvasDiscardChanges')).toBeDisabled();

    const save = screen.getByTestId('streamsCanvasSaveChanges');
    expect(save).toHaveAttribute('aria-disabled', 'true');
    act(() => save.focus());
    expect(save).toHaveFocus();
    fireEvent.click(save);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('blocks Save but keeps Discard after an unconfirmed Discard', () => {
    const { onDiscard, onSave } = renderArea({ isSaveBlocked: true });
    fireEvent.click(screen.getByTestId('streamsCanvasSaveChanges'));
    fireEvent.click(screen.getByTestId('streamsCanvasDiscardChanges'));

    expect(screen.getByTestId('streamsCanvasSaveChanges')).toHaveAttribute('aria-disabled', 'true');
    expect(onSave).not.toHaveBeenCalled();
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });
});
