/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InferenceConnectorType, type ApiInferenceConnector } from '@kbn/inference-common';
import { toAIConnector } from '../load_connectors';
import { ModelSelector } from './model_selector';

const createConnector = (overrides: Partial<ApiInferenceConnector> = {}) =>
  toAIConnector({
    type: InferenceConnectorType.Inference,
    name: 'Model',
    connectorId: 'model',
    config: {},
    capabilities: {},
    isInferenceEndpoint: true,
    isPreconfigured: true,
    ...overrides,
  });

const first = createConnector({ connectorId: 'first', name: 'First model' });
const second = createConnector({ connectorId: 'second', name: 'Second model' });

const openPopover = () => fireEvent.click(screen.getByTestId('inferenceModelSelectorButton'));

describe('ModelSelector', () => {
  it('lists connectors in the order given', () => {
    render(<ModelSelector connectors={[second, first]} onChange={jest.fn()} />);
    openPopover();

    const optionIds = screen
      .getAllByTestId(/^inferenceModelSelectorOption-/)
      .map((option) => option.getAttribute('data-test-subj'));
    expect(optionIds).toEqual([
      'inferenceModelSelectorOption-second',
      'inferenceModelSelectorOption-first',
    ]);
  });

  it('calls onChange with the clicked connector and closes the list', async () => {
    const onChange = jest.fn();
    render(<ModelSelector connectors={[first, second]} onChange={onChange} />);
    openPopover();

    fireEvent.click(screen.getByTestId('inferenceModelSelectorOption-second'));

    expect(onChange).toHaveBeenCalledWith(second);
    await waitFor(() =>
      expect(screen.queryByTestId('inferenceModelSelectorList')).not.toBeInTheDocument()
    );
  });

  it('does not call onChange when the selected connector is clicked again', () => {
    const onChange = jest.fn();
    render(
      <ModelSelector
        connectors={[first, second]}
        selectedConnectorId="second"
        onChange={onChange}
      />
    );
    openPopover();

    fireEvent.click(screen.getByTestId('inferenceModelSelectorOption-second'));

    expect(onChange).not.toHaveBeenCalled();
  });

  it('disables the button when isDisabled is set', () => {
    render(<ModelSelector connectors={[first]} isDisabled onChange={jest.fn()} />);

    expect(screen.getByTestId('inferenceModelSelectorButton')).toBeDisabled();
  });

  it('closes the list when the selector becomes disabled', async () => {
    const { rerender } = render(<ModelSelector connectors={[first]} onChange={jest.fn()} />);
    openPopover();
    expect(screen.getByTestId('inferenceModelSelectorList')).toBeInTheDocument();

    rerender(<ModelSelector connectors={[first]} isDisabled onChange={jest.fn()} />);

    await waitFor(() =>
      expect(screen.queryByTestId('inferenceModelSelectorList')).not.toBeInTheDocument()
    );
  });

  it('shows the selected connector name on the button', () => {
    render(
      <ModelSelector
        connectors={[first, second]}
        selectedConnectorId="second"
        onChange={jest.fn()}
      />
    );

    expect(screen.getByTestId('inferenceModelSelectorButton')).toHaveTextContent('Second model');
  });

  it('shows a placeholder when nothing is selected', () => {
    render(<ModelSelector connectors={[first]} onChange={jest.fn()} />);

    expect(screen.getByTestId('inferenceModelSelectorButton')).toHaveTextContent('Select a model');
  });

  it('shows a spinner and disables the button while loading', () => {
    render(<ModelSelector connectors={[]} isLoading onChange={jest.fn()} />);

    expect(screen.getByTestId('inferenceModelSelectorLoading')).toBeInTheDocument();
    expect(screen.getByTestId('inferenceModelSelectorButton')).toBeDisabled();
  });

  it('does not show a spinner when not loading', () => {
    render(<ModelSelector connectors={[first]} onChange={jest.fn()} />);

    expect(screen.queryByTestId('inferenceModelSelectorLoading')).not.toBeInTheDocument();
    expect(screen.getByTestId('inferenceModelSelectorButton')).toBeEnabled();
  });

  it('shows an empty message when there are no connectors', () => {
    render(<ModelSelector connectors={[]} onChange={jest.fn()} />);
    openPopover();

    expect(screen.getByTestId('euiSelectableMessage')).toHaveTextContent('No models available');
  });
});
