/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { waitForEuiPopoverOpen } from '@elastic/eui/es/test/rtl';
import { applicationServiceMock } from '@kbn/core-application-browser-mocks';
import type { HttpSetup } from '@kbn/core-http-browser';
import { InferenceConnectorType, type ApiInferenceConnector } from '@kbn/inference-common';
import { toAIConnector } from '../load_connectors';
import { useLoadConnectors, type UseLoadConnectorsResult } from '../use_load_connectors';
import type { AIConnector } from '../types';
import { FeatureModelSelector, type FeatureModelSelectorProps } from './feature_model_selector';

jest.mock('../use_load_connectors');
const useLoadConnectorsMock = useLoadConnectors as jest.MockedFn<typeof useLoadConnectors>;

const http = {} as HttpSetup;

const createApplication = (canManage: boolean) => {
  const applicationMock = applicationServiceMock.createStartContract();
  applicationMock.capabilities = {
    ...applicationMock.capabilities,
    searchInferenceEndpoints: { manage: canManage },
  };
  applicationMock.getUrlForApp.mockReturnValue('/app/management/modelManagement/model_settings');
  return applicationMock;
};

const application = createApplication(false);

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

const selector = (props: Partial<FeatureModelSelectorProps> = {}) => (
  <FeatureModelSelector
    featureId="my_feature"
    http={http}
    application={application}
    onChange={jest.fn()}
    {...props}
  />
);

const renderSelector = (
  connectors: AIConnector[],
  props: Partial<FeatureModelSelectorProps> = {}
) => {
  mockLoadConnectors({ data: connectors, isLoading: false });
  return render(selector(props));
};

const openPopover = async () => {
  fireEvent.click(screen.getByTestId('inferenceModelSelectorButton'));
  await waitForEuiPopoverOpen();
};

describe('FeatureModelSelector', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('loading models', () => {
    it('loads connectors for the given feature', () => {
      renderSelector([first]);

      expect(useLoadConnectorsMock).toHaveBeenCalledWith(
        expect.objectContaining({ http, featureId: 'my_feature' })
      );
    });

    it('shows a spinner, disables the button, and selects nothing while loading', () => {
      mockLoadConnectors({ data: undefined, isLoading: true });
      const onChange = jest.fn();

      render(selector({ onChange }));

      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByTestId('inferenceModelSelectorLoading')).toBeInTheDocument();
      expect(screen.getByTestId('inferenceModelSelectorButton')).toBeDisabled();
    });

    it('does not show a spinner when not loading', () => {
      renderSelector([first]);

      expect(screen.queryByTestId('inferenceModelSelectorLoading')).not.toBeInTheDocument();
      expect(screen.getByTestId('inferenceModelSelectorButton')).toBeEnabled();
    });

    it('does not select from the previous feature while the new feature loads', () => {
      mockLoadConnectors({ data: [first, second], isLoading: false, isPreviousData: true });
      const onChange = jest.fn();

      render(selector({ featureId: 'other_feature', onChange }));

      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByTestId('inferenceModelSelectorLoading')).toBeInTheDocument();
    });
  });

  describe('default selection', () => {
    it('selects the first connector when nothing is selected', () => {
      const onChange = jest.fn();

      renderSelector([first, second], { onChange });

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith(first);
    });

    it('selects the first connector when the selected one is no longer listed', () => {
      const onChange = jest.fn();

      renderSelector([first, second], { selectedConnectorId: 'removed', onChange });

      expect(onChange).toHaveBeenCalledWith(first);
    });

    it('keeps a selection that is still listed', () => {
      const onChange = jest.fn();

      renderSelector([first, second], { selectedConnectorId: 'second', onChange });

      expect(onChange).not.toHaveBeenCalled();
    });

    it('selects the first connector again when a kept selection is removed from the list', () => {
      const onChange = jest.fn();
      const { rerender } = renderSelector([first, second], {
        selectedConnectorId: 'first',
        onChange,
      });

      mockLoadConnectors({ data: [second], isLoading: false });
      rerender(selector({ selectedConnectorId: 'first', onChange }));

      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith(second);
    });

    it('does not select anything when there are no connectors', () => {
      const onChange = jest.fn();

      renderSelector([], { onChange });

      expect(onChange).not.toHaveBeenCalled();
    });

    it('does not repeat the automatic selection when the parent re-renders with a new onChange', () => {
      const firstOnChange = jest.fn();
      const secondOnChange = jest.fn();

      const { rerender } = renderSelector([first, second], { onChange: firstOnChange });
      rerender(selector({ onChange: secondOnChange }));

      expect(firstOnChange).toHaveBeenCalledTimes(1);
      expect(secondOnChange).not.toHaveBeenCalled();
    });
  });

  describe('button', () => {
    it('shows the selected connector name on the button', () => {
      renderSelector([first, second], { selectedConnectorId: 'second' });

      expect(screen.getByTestId('inferenceModelSelectorButton')).toHaveTextContent('Second model');
    });

    it('names the button after the selected model for screen readers', () => {
      renderSelector([first, second], { selectedConnectorId: 'second' });

      expect(screen.getByTestId('inferenceModelSelectorButton')).toHaveAttribute(
        'aria-label',
        'Select a model, current model: Second model'
      );
    });

    it('shows a placeholder when nothing is selected', () => {
      renderSelector([first]);

      expect(screen.getByTestId('inferenceModelSelectorButton')).toHaveTextContent(
        'Select a model'
      );
    });

    it('disables the button when isDisabled is set', () => {
      renderSelector([first], { isDisabled: true });

      expect(screen.getByTestId('inferenceModelSelectorButton')).toBeDisabled();
    });
  });

  describe('list', () => {
    it('lists connectors in the order given', async () => {
      renderSelector([second, first]);
      await openPopover();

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
      renderSelector([first, second], { selectedConnectorId: 'first', onChange });
      await openPopover();

      fireEvent.click(screen.getByTestId('inferenceModelSelectorOption-second'));

      expect(onChange).toHaveBeenCalledWith(second);
      await waitFor(() =>
        expect(screen.queryByTestId('inferenceModelSelectorList')).not.toBeInTheDocument()
      );
    });

    it('does not call onChange when the selected connector is clicked again', async () => {
      const onChange = jest.fn();
      renderSelector([first, second], { selectedConnectorId: 'second', onChange });
      await openPopover();

      fireEvent.click(screen.getByTestId('inferenceModelSelectorOption-second'));

      expect(onChange).not.toHaveBeenCalled();
    });

    it('closes the list when the selector becomes disabled', async () => {
      const { rerender } = renderSelector([first], { selectedConnectorId: 'first' });
      await openPopover();
      expect(screen.getByTestId('inferenceModelSelectorList')).toBeInTheDocument();

      rerender(selector({ selectedConnectorId: 'first', isDisabled: true }));

      await waitFor(() =>
        expect(screen.queryByTestId('inferenceModelSelectorList')).not.toBeInTheDocument()
      );
    });

    it('keeps the list closed when the selector is enabled again', async () => {
      const { rerender } = renderSelector([first], { selectedConnectorId: 'first' });
      await openPopover();

      rerender(selector({ selectedConnectorId: 'first', isDisabled: true }));
      rerender(selector({ selectedConnectorId: 'first' }));

      await waitFor(() =>
        expect(screen.queryByTestId('inferenceModelSelectorList')).not.toBeInTheDocument()
      );
    });

    it('clears the search when the list is reopened', async () => {
      renderSelector([first, second], { selectedConnectorId: 'first' });
      await openPopover();
      fireEvent.change(screen.getByTestId('inferenceModelSelectorSearch'), {
        target: { value: 'second' },
      });

      fireEvent.click(screen.getByTestId('inferenceModelSelectorOption-second'));
      await waitFor(() =>
        expect(screen.queryByTestId('inferenceModelSelectorList')).not.toBeInTheDocument()
      );
      await openPopover();

      expect(screen.getByTestId('inferenceModelSelectorSearch')).toHaveValue('');
      expect(screen.getByTestId('inferenceModelSelectorOption-first')).toBeInTheDocument();
    });

    it('shows an empty message when there are no connectors', async () => {
      renderSelector([]);
      await openPopover();

      expect(screen.getByTestId('euiSelectableMessage')).toHaveTextContent('No models available');
    });
  });

  describe('header', () => {
    it('shows the Manage button linking to model settings when the user can manage models', async () => {
      const manageApplication = createApplication(true);
      renderSelector([first], { application: manageApplication, selectedConnectorId: 'first' });
      await openPopover();

      expect(manageApplication.getUrlForApp).toHaveBeenCalledWith('management', {
        path: '/modelManagement/model_settings',
      });
      expect(screen.getByTestId('inferenceModelSelectorManageButton')).toHaveAttribute(
        'href',
        '/app/management/modelManagement/model_settings'
      );
    });

    it('hides the Manage button when the user cannot manage models', async () => {
      renderSelector([first], { selectedConnectorId: 'first' });
      await openPopover();

      expect(screen.queryByTestId('inferenceModelSelectorManageButton')).not.toBeInTheDocument();
    });
  });

  describe('notice', () => {
    it('shows the feature compatibility notice', async () => {
      renderSelector([first], { selectedConnectorId: 'first' });
      await openPopover();

      expect(screen.getByTestId('inferenceModelSelectorNotice')).toHaveTextContent(
        'Models shown based on feature compatibility.'
      );
    });

    it('hides the notice once it is dismissed', async () => {
      renderSelector([first], { selectedConnectorId: 'first' });
      await openPopover();

      fireEvent.click(screen.getByTestId('inferenceModelSelectorNoticeDismissButton'));

      expect(screen.queryByTestId('inferenceModelSelectorNotice')).not.toBeInTheDocument();
    });
  });

  describe('sections', () => {
    const sonnet = createConnector({
      connectorId: 'sonnet',
      name: 'Claude Sonnet',
      isRecommended: true,
    });
    const gemini = createConnector({ connectorId: 'gemini', name: 'Gemini Flash' });
    const opus = createConnector({ connectorId: 'opus', name: 'Claude Opus', isRecommended: true });
    const custom = createConnector({ connectorId: 'custom', name: 'Custom endpoint' });
    const connectors = [sonnet, gemini, opus, custom];

    const getRowIds = () =>
      screen
        .getAllByTestId(/^inferenceModelSelector(Option|Section)-/)
        .map((row) => row.getAttribute('data-test-subj'));

    it('lists recommended models first and other models after, each in the order given', async () => {
      renderSelector(connectors, { selectedConnectorId: 'sonnet' });
      await openPopover();

      expect(getRowIds()).toEqual([
        'inferenceModelSelectorSection-recommended',
        'inferenceModelSelectorOption-sonnet',
        'inferenceModelSelectorOption-opus',
        'inferenceModelSelectorSection-other',
        'inferenceModelSelectorOption-gemini',
        'inferenceModelSelectorOption-custom',
      ]);
    });

    it('lists models without headings when no model is recommended', async () => {
      renderSelector([gemini, custom], { selectedConnectorId: 'gemini' });
      await openPopover();

      expect(getRowIds()).toEqual([
        'inferenceModelSelectorOption-gemini',
        'inferenceModelSelectorOption-custom',
      ]);
    });

    it('keeps the Other heading when the search only matches other models', async () => {
      renderSelector(connectors, { selectedConnectorId: 'sonnet' });
      await openPopover();

      fireEvent.change(screen.getByTestId('inferenceModelSelectorSearch'), {
        target: { value: 'gemini' },
      });

      expect(getRowIds()).toEqual([
        'inferenceModelSelectorSection-other',
        'inferenceModelSelectorOption-gemini',
      ]);
    });

    it('leaves out the Other section when every model is recommended', async () => {
      renderSelector([sonnet, opus], { selectedConnectorId: 'sonnet' });
      await openPopover();

      expect(getRowIds()).toEqual([
        'inferenceModelSelectorSection-recommended',
        'inferenceModelSelectorOption-sonnet',
        'inferenceModelSelectorOption-opus',
      ]);
    });

    it('lists models without headings when an admin set the models for the feature', async () => {
      mockLoadConnectors({ data: [sonnet, gemini], isLoading: false, soEntryFound: true });
      render(selector({ selectedConnectorId: 'sonnet' }));
      await openPopover();

      expect(getRowIds()).toEqual([
        'inferenceModelSelectorOption-sonnet',
        'inferenceModelSelectorOption-gemini',
      ]);
    });

    it('calls onChange with a model picked from the Other section', async () => {
      const onChange = jest.fn();
      renderSelector(connectors, { selectedConnectorId: 'sonnet', onChange });
      await openPopover();

      fireEvent.click(screen.getByTestId('inferenceModelSelectorOption-custom'));

      expect(onChange).toHaveBeenCalledWith(custom);
    });

    it('filters models by name and keeps the matching sections', async () => {
      renderSelector(connectors, { selectedConnectorId: 'sonnet' });
      await openPopover();

      fireEvent.change(screen.getByTestId('inferenceModelSelectorSearch'), {
        target: { value: 'claude' },
      });

      expect(getRowIds()).toEqual([
        'inferenceModelSelectorSection-recommended',
        'inferenceModelSelectorOption-sonnet',
        'inferenceModelSelectorOption-opus',
      ]);
    });

    it('shows a no matches message when the search matches nothing', async () => {
      renderSelector(connectors, { selectedConnectorId: 'sonnet' });
      await openPopover();

      fireEvent.change(screen.getByTestId('inferenceModelSelectorSearch'), {
        target: { value: 'missing' },
      });

      expect(screen.getByTestId('euiSelectableMessage')).toHaveTextContent(
        'No models match your search'
      );
    });
  });
});
