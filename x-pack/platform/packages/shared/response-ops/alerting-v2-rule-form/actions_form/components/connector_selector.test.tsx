/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import React from 'react';
import { ConnectorSelector } from './connector_selector';

const mockGetAddConnectorFlyout = jest.fn(
  (_props: { onConnectorCreated: (connector: Record<string, unknown>) => void }) => (
    <div data-test-subj="addConnectorFlyout" />
  )
);
const mockAddWarning = jest.fn();
const mockInvalidateQueries = jest.fn();
const mockSetQueryData = jest.fn();

jest.mock('@kbn/core-di-browser', () => ({
  useService: (token: unknown) => {
    if (token === 'application') return {};
    if (token === 'notifications') return { toasts: { addWarning: mockAddWarning } };
    if (token === 'plugin.start.triggersActionsUi') {
      return { getAddConnectorFlyout: mockGetAddConnectorFlyout };
    }
    return {};
  },
  CoreStart: (key: string) => key,
}));

jest.mock('@kbn/core-di', () => ({
  PluginStart: (key: string) => `plugin.start.${key}`,
}));

jest.mock('../hooks/use_fetch_connectors_by_type', () => ({
  ALL_CONNECTORS_KEY: ['alertingV2', 'actionForm', 'connectors'],
  useFetchConnectorsByType: () => ({ data: [], isLoading: false }),
}));

jest.mock('@kbn/react-query', () => ({
  useQueryClient: () => ({
    invalidateQueries: mockInvalidateQueries,
    setQueryData: mockSetQueryData,
  }),
}));

const renderSelector = (props: Partial<React.ComponentProps<typeof ConnectorSelector>> = {}) =>
  render(
    <I18nProvider>
      <ConnectorSelector connectorTypeId=".email" value={null} onChange={jest.fn()} {...props} />
    </I18nProvider>
  );

describe('ConnectorSelector', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('opens connector management in a new tab when configured', () => {
    renderSelector({
      connectorCreationConfig: {
        mode: 'new-tab',
        href: '/app/management/insightsAndAlerting/triggersActionsConnectors/connectors',
      },
    });

    expect(screen.getByTestId('singleStepWorkflowCreateConnectorLink')).toHaveAttribute(
      'href',
      '/app/management/insightsAndAlerting/triggersActionsConnectors/connectors'
    );
    expect(screen.getByTestId('singleStepWorkflowCreateConnectorLink')).toHaveAttribute(
      'target',
      '_blank'
    );
    expect(screen.getByTestId('singleStepWorkflowCreateConnectorLink')).toHaveAttribute(
      'rel',
      'noopener noreferrer'
    );
  });

  it('refreshes connectors whenever the selector is opened', () => {
    renderSelector();

    const selector = screen.getByTestId('singleStepWorkflowConnectorSelect');
    fireEvent.focus(selector);
    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ['alertingV2', 'actionForm', 'connectors'],
    });

    fireEvent.blur(selector);
    fireEvent.focus(selector);
    expect(mockInvalidateQueries).toHaveBeenCalledTimes(2);
  });

  it('opens the connector flyout by default', async () => {
    const user = userEvent.setup();
    renderSelector();

    await user.click(screen.getByTestId('singleStepWorkflowCreateConnectorLink'));

    expect(mockGetAddConnectorFlyout).toHaveBeenCalledWith(
      expect.objectContaining({ initialConnector: { actionTypeId: '.email' } })
    );
    expect(screen.getByTestId('addConnectorFlyout')).toBeInTheDocument();
  });

  describe('when a Slack connector is created in the flyout', () => {
    const createConnector = async (authType: string) => {
      const user = userEvent.setup();
      const onChange = jest.fn();
      renderSelector({ connectorTypeId: '.slack2', onChange });

      await user.click(screen.getByTestId('singleStepWorkflowCreateConnectorLink'));
      const [{ onConnectorCreated }] = mockGetAddConnectorFlyout.mock.calls[0];
      act(() => onConnectorCreated({ id: 'slack-1', name: 'My Slack', config: { authType } }));

      expect(screen.queryByTestId('addConnectorFlyout')).not.toBeInTheDocument();
      return onChange;
    };

    it('selects a connector that can list channels', async () => {
      const onChange = await createConnector('bearer');

      expect(onChange).toHaveBeenCalledWith('slack-1');
      expect(mockSetQueryData).toHaveBeenCalledTimes(1);
      expect(mockAddWarning).not.toHaveBeenCalled();
    });

    it('does not select an incoming webhook and explains why', async () => {
      const onChange = await createConnector('webhook');

      expect(onChange).not.toHaveBeenCalled();
      expect(mockSetQueryData).not.toHaveBeenCalled();
      expect(mockAddWarning).toHaveBeenCalledWith(
        expect.objectContaining({ text: expect.stringContaining('"My Slack" was created') })
      );
    });
  });

  it('renders the error and marks the selector invalid', () => {
    renderSelector({ error: 'Select a connector.' });

    expect(screen.getByText('Select a connector.')).toBeInTheDocument();
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-invalid', 'true');
  });

  it('forwards blur events', () => {
    const onBlur = jest.fn();
    renderSelector({ onBlur });

    fireEvent.blur(screen.getByTestId('singleStepWorkflowConnectorSelect'));

    expect(onBlur).toHaveBeenCalledTimes(1);
  });
});
