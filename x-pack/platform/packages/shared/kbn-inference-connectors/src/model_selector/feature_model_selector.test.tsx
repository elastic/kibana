/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import type { HttpSetup } from '@kbn/core-http-browser';
import { InferenceConnectorType, type ApiInferenceConnector } from '@kbn/inference-common';
import { toAIConnector } from '../load_connectors';
import { useLoadConnectors, type UseLoadConnectorsResult } from '../use_load_connectors';
import { FeatureModelSelector } from './feature_model_selector';

jest.mock('../use_load_connectors');
const useLoadConnectorsMock = useLoadConnectors as jest.MockedFn<typeof useLoadConnectors>;

const http = {} as HttpSetup;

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

const mockLoadConnectors = (result: Partial<UseLoadConnectorsResult>) =>
  useLoadConnectorsMock.mockReturnValue({
    soEntryFound: false,
    isPreviousData: false,
    ...result,
  } as UseLoadConnectorsResult);

describe('FeatureModelSelector', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('loads connectors for the given feature', () => {
    mockLoadConnectors({ data: [first], isLoading: false });

    render(<FeatureModelSelector featureId="my_feature" http={http} onChange={jest.fn()} />);

    expect(useLoadConnectorsMock).toHaveBeenCalledWith(
      expect.objectContaining({ http, featureId: 'my_feature' })
    );
  });

  it('selects the first connector when nothing is selected', () => {
    mockLoadConnectors({ data: [first, second], isLoading: false });
    const onChange = jest.fn();

    render(<FeatureModelSelector featureId="my_feature" http={http} onChange={onChange} />);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(first);
  });

  it('selects the first connector when the selected one is no longer listed', () => {
    mockLoadConnectors({ data: [first, second], isLoading: false });
    const onChange = jest.fn();

    render(
      <FeatureModelSelector
        featureId="my_feature"
        http={http}
        selectedConnectorId="removed"
        onChange={onChange}
      />
    );

    expect(onChange).toHaveBeenCalledWith(first);
  });

  it('keeps a selection that is still listed', () => {
    mockLoadConnectors({ data: [first, second], isLoading: false });
    const onChange = jest.fn();

    render(
      <FeatureModelSelector
        featureId="my_feature"
        http={http}
        selectedConnectorId="second"
        onChange={onChange}
      />
    );

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('inferenceModelSelectorButton')).toHaveTextContent('Second model');
  });

  it('does not select anything when there are no connectors', () => {
    mockLoadConnectors({ data: [], isLoading: false });
    const onChange = jest.fn();

    render(<FeatureModelSelector featureId="my_feature" http={http} onChange={onChange} />);

    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not repeat the automatic selection when the parent re-renders with a new onChange', () => {
    mockLoadConnectors({ data: [first, second], isLoading: false });
    const firstOnChange = jest.fn();
    const secondOnChange = jest.fn();

    const { rerender } = render(
      <FeatureModelSelector featureId="my_feature" http={http} onChange={firstOnChange} />
    );
    rerender(<FeatureModelSelector featureId="my_feature" http={http} onChange={secondOnChange} />);

    expect(firstOnChange).toHaveBeenCalledTimes(1);
    expect(secondOnChange).not.toHaveBeenCalled();
  });

  it('does not select from the previous feature while the new feature loads', () => {
    mockLoadConnectors({ data: [first, second], isLoading: false, isPreviousData: true });
    const onChange = jest.fn();

    render(<FeatureModelSelector featureId="other_feature" http={http} onChange={onChange} />);

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('inferenceModelSelectorLoading')).toBeInTheDocument();
  });

  it('does not select anything while loading', () => {
    mockLoadConnectors({ data: undefined, isLoading: true });
    const onChange = jest.fn();

    render(<FeatureModelSelector featureId="my_feature" http={http} onChange={onChange} />);

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('inferenceModelSelectorLoading')).toBeInTheDocument();
  });
});
