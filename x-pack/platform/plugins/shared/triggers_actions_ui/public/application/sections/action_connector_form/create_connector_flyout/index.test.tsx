/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { lazy } from 'react';

import { actionTypeRegistryMock } from '../../../action_type_registry.mock';
import userEvent from '@testing-library/user-event';
import { waitFor, screen, within } from '@testing-library/react';
import CreateConnectorFlyout from '.';
import type { AppMockRenderer } from '../../test_utils';
import { createAppMockRenderer } from '../../test_utils';
import { TECH_PREVIEW_LABEL } from '../../translations';
import { AgentBuilderConnectorFeatureId } from '@kbn/actions-plugin/common';
import { parseRequestBody } from '../../../lib/request_body_test_utils';

jest.mock('../../../lib/action_connector_api', () => ({
  ...(jest.requireActual('../../../lib/action_connector_api') as any),
  loadActionTypes: jest.fn(),
  checkConnectorIdAvailability: jest.fn().mockResolvedValue({ isAvailable: true }),
}));

jest.mock('@kbn/connector-specs', () => {
  const actual = jest.requireActual('@kbn/connector-specs');
  return {
    ...actual,
    connectorTypeIsDual: jest.fn((id: string) => id === '.dual'),
    connectorTypeIsInboundOnly: jest.fn((id: string) => id === '.inboundWebhook'),
    connectorTypeHasInboundEvents: jest.fn(
      (id: string) =>
        id === '.dual' || id === '.inboundWebhook' || actual.connectorTypeHasInboundEvents(id)
    ),
  };
});

const { loadActionTypes } = jest.requireMock('../../../lib/action_connector_api');

const createConnectorResponse = {
  connector_type_id: 'test',
  is_preconfigured: false,
  is_deprecated: false,
  name: 'My test',
  config: { testTextField: 'My text field' },
  secrets: {},
  id: '123',
};

describe('CreateConnectorFlyout', () => {
  let appMockRenderer: AppMockRenderer;
  const onClose = jest.fn();
  const onConnectorCreated = jest.fn();
  const onConnectorUpdated = jest.fn();
  const onTestConnector = jest.fn();

  const actionTypeModel = actionTypeRegistryMock.createMockActionTypeModel({
    actionConnectorFields: lazy(() => import('../connector_mock')),
    // The in-place transition mounts TestConnectorForm, which validates action params on mount.
    validateParams: jest.fn().mockResolvedValue({ errors: {} }),
  });

  const actionTypeRegistry = actionTypeRegistryMock.create();

  beforeEach(() => {
    jest.clearAllMocks();
    loadActionTypes.mockResolvedValue([
      {
        id: actionTypeModel.id,
        enabled: true,
        name: 'Test',
        enabledInConfig: true,
        enabledInLicense: true,
        minimumLicenseRequired: 'basic' as const,
        supportedFeatureIds: ['alerting', 'siem'],
      },
    ]);
    actionTypeRegistry.has.mockReturnValue(true);
    actionTypeRegistry.get.mockReturnValue(actionTypeModel);
    appMockRenderer = createAppMockRenderer();
    appMockRenderer.coreStart.application.capabilities = {
      ...appMockRenderer.coreStart.application.capabilities,
      actions: { save: true, show: true },
    };
    appMockRenderer.coreStart.http.post = jest.fn().mockResolvedValue(createConnectorResponse);
    appMockRenderer.coreStart.http.head = jest.fn().mockResolvedValue({});
  });

  it('renders', async () => {
    appMockRenderer.render(
      <CreateConnectorFlyout
        actionTypeRegistry={actionTypeRegistry}
        onClose={onClose}
        onConnectorCreated={onConnectorCreated}
        onTestConnector={onTestConnector}
      />
    );

    expect(await screen.findByTestId('create-connector-flyout')).toBeInTheDocument();
    expect(screen.getByTestId('create-connector-flyout-header')).toBeInTheDocument();
    expect(screen.getByTestId('create-connector-flyout-footer')).toBeInTheDocument();
  });

  it('renders action type menu on flyout open', async () => {
    appMockRenderer.render(
      <CreateConnectorFlyout
        actionTypeRegistry={actionTypeRegistry}
        onClose={onClose}
        onConnectorCreated={onConnectorCreated}
        onTestConnector={onTestConnector}
      />
    );

    expect(await screen.findByTestId(`${actionTypeModel.id}-card`)).toBeInTheDocument();
  });

  it('renders the feature filter with options derived from loaded action types', async () => {
    appMockRenderer.render(
      <CreateConnectorFlyout
        actionTypeRegistry={actionTypeRegistry}
        onClose={onClose}
        onConnectorCreated={onConnectorCreated}
        onTestConnector={onTestConnector}
      />
    );

    const comboBox = await screen.findByTestId('createConnectorsModalFeatureFilter');
    await userEvent.click(within(comboBox).getByRole('combobox'));

    expect(await screen.findByText('Alerting')).toBeInTheDocument();
    expect(screen.getByText('Security Solution')).toBeInTheDocument();
  });

  it('pre-selects and disables the feature filter when featureId prop is provided', async () => {
    appMockRenderer.render(
      <CreateConnectorFlyout
        actionTypeRegistry={actionTypeRegistry}
        onClose={onClose}
        onConnectorCreated={onConnectorCreated}
        onTestConnector={onTestConnector}
        featureId="alerting"
      />
    );

    const comboBox = await screen.findByTestId('createConnectorsModalFeatureFilter');
    expect(within(comboBox).getByTitle('Alerting')).toBeInTheDocument();
    expect(within(comboBox).getByRole('combobox')).toBeDisabled();
  });

  it('shows the correct buttons without an action type selected', async () => {
    appMockRenderer.render(
      <CreateConnectorFlyout
        actionTypeRegistry={actionTypeRegistry}
        onClose={onClose}
        onConnectorCreated={onConnectorCreated}
        onTestConnector={onTestConnector}
      />
    );

    expect(await screen.findByTestId('create-connector-flyout-close-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('create-connector-flyout-save-test-btn')).toBe(null);
    expect(screen.queryByTestId('create-connector-flyout-save-btn')).toBe(null);
  });

  it('shows the correct buttons when selecting an action type', async () => {
    appMockRenderer.render(
      <CreateConnectorFlyout
        actionTypeRegistry={actionTypeRegistry}
        onClose={onClose}
        onConnectorCreated={onConnectorCreated}
        onTestConnector={onTestConnector}
      />
    );

    await userEvent.click(await screen.findByTestId(`${actionTypeModel.id}-card`));

    await waitFor(() => {
      expect(screen.getByTestId('create-connector-flyout-back-btn')).toBeInTheDocument();
      expect(screen.getByTestId('create-connector-flyout-save-test-btn')).toBeInTheDocument();
      expect(screen.getByTestId('create-connector-flyout-save-btn')).toBeInTheDocument();
    });
  });

  it('does not show the save and test button if the onTestConnector is not provided', async () => {
    appMockRenderer.render(
      <CreateConnectorFlyout
        actionTypeRegistry={actionTypeRegistry}
        onClose={onClose}
        onConnectorCreated={onConnectorCreated}
      />
    );

    await userEvent.click(await screen.findByTestId(`${actionTypeModel.id}-card`));

    await waitFor(() => {
      expect(screen.getByTestId('create-connector-flyout-save-btn')).toBeInTheDocument();
    });

    expect(screen.queryByTestId('create-connector-flyout-save-test-btn')).not.toBeInTheDocument();
  });

  it('disables the buttons when the user does not have permissions to create a connector', async () => {
    appMockRenderer.coreStart.application.capabilities = {
      ...appMockRenderer.coreStart.application.capabilities,
      actions: { save: false, show: true },
    };

    appMockRenderer.render(
      <CreateConnectorFlyout
        actionTypeRegistry={actionTypeRegistry}
        onClose={onClose}
        onConnectorCreated={onConnectorCreated}
        onTestConnector={onTestConnector}
      />
    );

    expect(await screen.findByTestId('create-connector-flyout-close-btn')).not.toBeDisabled();
  });

  it('disables the buttons when there are error on the form', async () => {
    appMockRenderer.render(
      <CreateConnectorFlyout
        actionTypeRegistry={actionTypeRegistry}
        onClose={onClose}
        onConnectorCreated={onConnectorCreated}
        onTestConnector={onTestConnector}
      />
    );

    await userEvent.click(await screen.findByTestId(`${actionTypeModel.id}-card`));

    await waitFor(() => {
      expect(screen.getByTestId('test-connector-text-field')).toBeInTheDocument();
    });

    await userEvent.click(await screen.findByTestId('create-connector-flyout-save-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('create-connector-flyout-back-btn')).not.toBeDisabled();
      expect(screen.getByTestId('create-connector-flyout-save-test-btn')).toBeDisabled();
      expect(screen.getByTestId('create-connector-flyout-save-btn')).toBeDisabled();
    });
  });

  it('shows the correct buttons when selecting an action type with subtype', async () => {
    actionTypeRegistry.get.mockReturnValue({
      ...actionTypeModel,
      subtype: [
        { id: 'my-action-type', name: 'My Action Type' },
        { id: 'my-action-type-1', name: 'My Action Type 1' },
      ],
    });

    loadActionTypes.mockResolvedValueOnce([
      {
        id: actionTypeModel.id,
        enabled: true,
        name: 'Test',
        enabledInConfig: true,
        enabledInLicense: true,
        minimumLicenseRequired: 'basic' as const,
        supportedFeatureIds: ['alerting', 'siem'],
      },
      {
        id: 'my-action-type',
        name: 'Test 1',
        enabled: false,
        enabledInConfig: false,
        enabledInLicense: true,
        minimumLicenseRequired: 'basic' as const,
        supportedFeatureIds: ['alerting', 'siem'],
      },
      {
        id: 'my-action-type-1',
        name: 'My Action Type 1',
        enabled: true,
        enabledInConfig: true,
        minimumLicenseRequired: 'basic' as const,
        supportedFeatureIds: ['alerting', 'siem'],
        enabledInLicense: true,
      },
    ]);

    appMockRenderer.render(
      <CreateConnectorFlyout
        actionTypeRegistry={actionTypeRegistry}
        onClose={onClose}
        onConnectorCreated={onConnectorCreated}
        onTestConnector={onTestConnector}
      />
    );

    await userEvent.click(await screen.findByTestId(`${actionTypeModel.id}-card`));

    await waitFor(() => {
      expect(screen.getByText('Test connector')).toBeInTheDocument();
      expect(screen.queryByText('Test 1 connector')).not.toBeInTheDocument();
      expect(screen.queryByText('My Action Type 1 connector')).not.toBeInTheDocument();

      expect(screen.queryByTestId('my-action-type-1Button')).not.toBeInTheDocument();
      expect(screen.queryByTestId('my-action-typeButton')).not.toBeInTheDocument();
    });
  });

  describe('Licensing', () => {
    it('renders banner with subscription links when gold features are disabled due to licensing', async () => {
      const disabledActionType = actionTypeRegistryMock.createMockActionTypeModel();

      loadActionTypes.mockResolvedValueOnce([
        {
          id: actionTypeModel.id,
          enabled: true,
          name: 'Test',
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic' as const,
          supportedFeatureIds: ['alerting', 'siem'],
        },
        {
          id: disabledActionType.id,
          enabled: true,
          name: 'Test',
          enabledInConfig: true,
          enabledInLicense: false,
          minimumLicenseRequired: 'gold',
          supportedFeatureIds: ['alerting'],
        },
      ]);
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      expect(await screen.findByTestId('upgrade-your-license-callout')).toBeInTheDocument();
    });

    it('does not render banner with subscription links when only platinum features are disabled due to licensing', async () => {
      const disabledActionType = actionTypeRegistryMock.createMockActionTypeModel();

      loadActionTypes.mockResolvedValueOnce([
        {
          id: actionTypeModel.id,
          enabled: true,
          name: 'Test',
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic' as const,
          supportedFeatureIds: ['alerting', 'siem'],
        },
        {
          id: disabledActionType.id,
          enabled: true,
          name: 'Test',
          enabledInConfig: true,
          enabledInLicense: false,
          supportedFeatureIds: ['alerting'],
          minimumLicenseRequired: 'platinum',
        },
      ]);
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      expect(screen.queryByTestId('upgrade-your-license-callout')).not.toBeInTheDocument();
    });

    it('does not render banner with subscription links when only enterprise features are disabled due to licensing', async () => {
      const disabledActionType = actionTypeRegistryMock.createMockActionTypeModel();

      loadActionTypes.mockResolvedValueOnce([
        {
          id: actionTypeModel.id,
          enabled: true,
          name: 'Test',
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic' as const,
          supportedFeatureIds: ['alerting', 'siem'],
        },
        {
          id: disabledActionType.id,
          enabled: true,
          name: 'Test',
          enabledInConfig: true,
          enabledInLicense: false,
          minimumLicenseRequired: 'enterprise',
          supportedFeatureIds: ['alerting'],
        },
      ]);
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      expect(screen.queryByTestId('upgrade-your-license-callout')).not.toBeInTheDocument();
    });
  });

  describe('Header', () => {
    it('does not shows the icon when selection connector type', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      expect(screen.queryByTestId('create-connector-flyout-header-icon')).not.toBeInTheDocument();
    });

    it('shows the correct title when selecting connector type', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      expect(await screen.findByText('Select a connector')).toBeInTheDocument();
    });

    it('shows the compatibility badges when the connector type is selected', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      await userEvent.click(await screen.findByTestId(`${actionTypeModel.id}-card`));

      await waitFor(() => {
        expect(screen.getByTestId('test-connector-text-field')).toBeInTheDocument();
      });

      expect(
        screen.getByTestId('create-connector-flyout-header-compatibility')
      ).toBeInTheDocument();
      expect(screen.getByText('Alerting Rules')).toBeInTheDocument();
    });

    it('shows the icon when the connector type is selected', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      await userEvent.click(await screen.findByTestId(`${actionTypeModel.id}-card`));

      await waitFor(() => {
        expect(screen.getByTestId('test-connector-text-field')).toBeInTheDocument();
      });

      expect(screen.queryByText('Select a connector')).not.toBeInTheDocument();
      expect(screen.getByTestId('create-connector-flyout-header-icon')).toBeInTheDocument();
      expect(screen.getByText('Test connector')).toBeInTheDocument();
      expect(screen.getByText(`selectMessage-${actionTypeModel.id}`)).toBeInTheDocument();
    });

    it('does not show beta badge when isExperimental is undefined', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      expect(screen.queryByText(TECH_PREVIEW_LABEL)).not.toBeInTheDocument();
    });

    it('does not show beta badge when isExperimental is false', async () => {
      actionTypeRegistry.get.mockReturnValue({ ...actionTypeModel, isExperimental: false });
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      expect(screen.queryByText(TECH_PREVIEW_LABEL)).not.toBeInTheDocument();
    });

    it('shows beta badge when isExperimental is true', async () => {
      actionTypeRegistry.get.mockReturnValue({ ...actionTypeModel, isExperimental: true });
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      expect(await screen.findByText(TECH_PREVIEW_LABEL)).toBeInTheDocument();
    });
  });

  describe('Filters', () => {
    it('displays search field', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      expect(await screen.findByTestId('createConnectorsModalSearch')).toBeInTheDocument();
    });

    it('does not show the search field after an action type is selected', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );
      expect(await screen.findByTestId('createConnectorsModalSearch')).toBeInTheDocument();

      await userEvent.click(await screen.findByTestId(`${actionTypeModel.id}-card`));
      expect(screen.queryByTestId('createConnectorsModalSearch')).not.toBeInTheDocument();
    });
  });

  describe('Submitting', () => {
    it('creates a connector correctly', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      await userEvent.click(await screen.findByTestId(`${actionTypeModel.id}-card`));

      await waitFor(() => {
        expect(screen.getByTestId('test-connector-text-field')).toBeInTheDocument();
      });

      await userEvent.click(await screen.findByTestId('nameInput'));
      await userEvent.paste('My test');

      await userEvent.click(screen.getByTestId('test-connector-text-field'));
      await userEvent.paste('My text field');

      await userEvent.click(screen.getByTestId('create-connector-flyout-save-btn'));

      await waitFor(() => {
        expect(appMockRenderer.coreStart.http.post).toHaveBeenCalledWith(
          '/api/actions/connector/my-test',
          {
            body: `{"name":"My test","config":{"testTextField":"My text field"},"secrets":{},"connector_type_id":"${actionTypeModel.id}"}`,
          }
        );
      });

      expect(onClose).toHaveBeenCalled();
      expect(onTestConnector).not.toHaveBeenCalled();
      expect(onConnectorCreated).toHaveBeenCalledWith({
        actionTypeId: 'test',
        config: { testTextField: 'My text field' },
        id: '123',
        isDeprecated: false,
        isMissingSecrets: undefined,
        isPreconfigured: false,
        name: 'My test',
        secrets: {},
      });
      expect(screen.queryByTestId('connector-form-header-error-label')).not.toBeInTheDocument();
    });

    it('show error message in the form header', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      await userEvent.click(await screen.findByTestId(`${actionTypeModel.id}-card`));
      const testConnectorTextField = await screen.findByTestId('test-connector-text-field');
      expect(testConnectorTextField).toBeInTheDocument();

      await userEvent.click(testConnectorTextField);
      await userEvent.paste('My text field');

      await userEvent.click(await screen.findByTestId('create-connector-flyout-save-btn'));
      expect(onClose).not.toHaveBeenCalled();
      expect(onConnectorCreated).not.toHaveBeenCalled();
      expect(await screen.findByTestId('connector-form-header-error-label')).toBeInTheDocument();
    });

    it('removes error message from the form header', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      await userEvent.click(await screen.findByTestId(`${actionTypeModel.id}-card`));
      const testConnectorTextField = await screen.findByTestId('test-connector-text-field');
      expect(testConnectorTextField).toBeInTheDocument();

      await userEvent.click(testConnectorTextField);
      await userEvent.paste('test-connector-text-field');

      await userEvent.click(await screen.findByTestId('create-connector-flyout-save-btn'));
      expect(onClose).not.toHaveBeenCalled();
      expect(onConnectorCreated).not.toHaveBeenCalled();

      expect(await screen.findByTestId('connector-form-header-error-label')).toBeInTheDocument();

      await userEvent.click(await screen.findByTestId('nameInput'));
      await userEvent.paste('My test');

      // Wait for the connector ID field to be auto-populated and validated
      await waitFor(() => {
        expect(screen.getByTestId('connectorIdInput')).toHaveValue('my-test');
      });

      await userEvent.click(await screen.findByTestId('create-connector-flyout-save-btn'));

      await waitFor(() => {
        expect(onClose).toHaveBeenCalled();
        expect(onConnectorCreated).toHaveBeenCalled();
        expect(screen.queryByTestId('connector-form-header-error-label')).not.toBeInTheDocument();
      });
    });

    it('runs pre submit validator correctly', async () => {
      const errorActionTypeModel = actionTypeRegistryMock.createMockActionTypeModel({
        actionConnectorFields: lazy(() => import('../connector_error_mock')),
      });
      actionTypeRegistry.get.mockReturnValue(errorActionTypeModel);

      loadActionTypes.mockResolvedValueOnce([
        {
          id: errorActionTypeModel.id,
          enabled: true,
          name: 'Test',
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic' as const,
        },
      ]);

      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      await userEvent.click(await screen.findByTestId(`${errorActionTypeModel.id}-card`));

      await waitFor(() => {
        expect(screen.getByTestId('test-connector-error-text-field')).toBeInTheDocument();
      });

      await userEvent.click(await screen.findByTestId('nameInput'));
      await userEvent.paste('My test');

      await userEvent.click(screen.getByTestId('test-connector-error-text-field'));
      await userEvent.paste('My text field');

      await userEvent.click(screen.getByTestId('create-connector-flyout-save-btn'));

      await waitFor(() => {
        expect(screen.getByText('Error on pre submit validator')).toBeInTheDocument();
      });
    });

    it('keeps the flyout open and shows webhook URL and ingest token after inbound create', async () => {
      appMockRenderer.coreStart.actions.isInboundEventsEnabled = true;
      appMockRenderer.coreStart.http.post = jest.fn().mockImplementation((path: string) => {
        if (String(path).includes('_rotate_event_token')) {
          return Promise.resolve({ ingest_token: 'once-token' });
        }
        return Promise.resolve({
          ...createConnectorResponse,
          connector_type_id: '.inboundWebhook',
          config: {},
        });
      });

      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      await userEvent.click(await screen.findByTestId(`${actionTypeModel.id}-card`));

      await waitFor(() => {
        expect(screen.getByTestId('test-connector-text-field')).toBeInTheDocument();
      });

      await userEvent.click(await screen.findByTestId('nameInput'));
      await userEvent.paste('My test');

      await userEvent.click(screen.getByTestId('test-connector-text-field'));
      await userEvent.paste('My text field');

      await userEvent.click(screen.getByTestId('create-connector-flyout-save-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('edit-connector-flyout')).toBeInTheDocument();
      });

      expect(onClose).not.toHaveBeenCalled();
      expect(onConnectorCreated).toHaveBeenCalled();
      expect(appMockRenderer.coreStart.http.post).toHaveBeenCalledWith(
        expect.stringContaining('_rotate_event_token')
      );
      expect(screen.getByTestId('inbound-ingress-ingest-token')).toHaveValue('once-token');
      expect(screen.getByTestId('connector-settings-label')).toBeInTheDocument();
      expect(screen.getByTestId('edit-connector-flyout-save-btn')).toBeInTheDocument();
      expect(screen.queryByTestId('create-connector-flyout-save-btn')).not.toBeInTheDocument();
    });

    it('edits the created connector when inbound rotate fails after create', async () => {
      appMockRenderer.coreStart.actions.isInboundEventsEnabled = true;
      appMockRenderer.coreStart.http.post = jest.fn().mockImplementation((path: string) => {
        if (String(path).includes('_rotate_event_token')) {
          return Promise.reject({ name: 'Error', body: { message: 'Cannot rotate' } });
        }
        return Promise.resolve({
          ...createConnectorResponse,
          connector_type_id: '.inboundWebhook',
          config: {},
        });
      });
      appMockRenderer.coreStart.http.put = jest.fn().mockResolvedValue({
        ...createConnectorResponse,
        connector_type_id: '.inboundWebhook',
        name: 'Renamed ingress',
      });

      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      await userEvent.click(await screen.findByTestId(`${actionTypeModel.id}-card`));

      await waitFor(() => {
        expect(screen.getByTestId('test-connector-text-field')).toBeInTheDocument();
      });

      await userEvent.click(await screen.findByTestId('nameInput'));
      await userEvent.paste('My test');

      await userEvent.click(screen.getByTestId('test-connector-text-field'));
      await userEvent.paste('My text field');

      await userEvent.click(screen.getByTestId('create-connector-flyout-save-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('edit-connector-flyout')).toBeInTheDocument();
      });

      expect(onClose).not.toHaveBeenCalled();
      expect(onConnectorCreated).toHaveBeenCalled();
      expect(screen.queryByTestId('inbound-ingress-ingest-token')).not.toBeInTheDocument();
      expect(screen.queryByTestId('create-connector-flyout-save-btn')).not.toBeInTheDocument();

      const createCalls = (appMockRenderer.coreStart.http.post as jest.Mock).mock.calls.filter(
        ([path]) => !String(path).includes('_rotate_event_token')
      );
      const nameInput = screen.getByTestId('nameInput');
      await userEvent.clear(nameInput);
      await userEvent.click(nameInput);
      await userEvent.paste('Renamed ingress');
      await waitFor(() => {
        expect(screen.getByTestId('edit-connector-flyout-save-btn')).toBeEnabled();
      });
      await userEvent.click(screen.getByTestId('edit-connector-flyout-save-btn'));

      await waitFor(() => {
        expect(appMockRenderer.coreStart.http.put).toHaveBeenCalled();
      });
      expect(
        (appMockRenderer.coreStart.http.post as jest.Mock).mock.calls.filter(
          ([path]) => !String(path).includes('_rotate_event_token')
        )
      ).toHaveLength(createCalls.length);
    });

    it('closes after creating an inbound webhook when the cluster flag is off', async () => {
      appMockRenderer.coreStart.actions.isInboundEventsEnabled = false;
      const inboundModel = actionTypeRegistryMock.createMockActionTypeModel({
        id: '.inboundWebhook',
        actionConnectorFields: lazy(() => import('../connector_mock')),
        validateParams: jest.fn().mockResolvedValue({ errors: {} }),
      });
      actionTypeRegistry.get.mockReturnValue(inboundModel);
      loadActionTypes.mockResolvedValue([
        {
          id: '.inboundWebhook',
          enabled: true,
          name: 'Inbound Webhook',
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic' as const,
          supportedFeatureIds: ['alerting'],
        },
      ]);
      appMockRenderer.coreStart.http.post = jest.fn().mockResolvedValue({
        ...createConnectorResponse,
        connector_type_id: '.inboundWebhook',
        config: {},
      });

      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      await userEvent.click(await screen.findByTestId('.inboundWebhook-card'));
      await waitFor(() => {
        expect(screen.getByTestId('test-connector-text-field')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('inbound-events-save-to-generate')).not.toBeInTheDocument();

      await userEvent.click(await screen.findByTestId('nameInput'));
      await userEvent.paste('My test');
      await userEvent.click(screen.getByTestId('test-connector-text-field'));
      await userEvent.paste('My text field');
      await userEvent.click(screen.getByTestId('create-connector-flyout-save-btn'));

      await waitFor(() => {
        expect(onClose).toHaveBeenCalled();
      });
      expect(onConnectorCreated).toHaveBeenCalled();
      expect(appMockRenderer.coreStart.http.post).not.toHaveBeenCalledWith(
        expect.stringContaining('_rotate_event_token')
      );
      expect(screen.queryByTestId('edit-connector-flyout')).not.toBeInTheDocument();
    });
  });

  describe('dual inbound events', () => {
    const dualActionTypeModel = actionTypeRegistryMock.createMockActionTypeModel({
      id: '.dual',
      actionConnectorFields: lazy(() => import('../connector_mock')),
      validateParams: jest.fn().mockResolvedValue({ errors: {} }),
    });

    beforeEach(() => {
      loadActionTypes.mockResolvedValue([
        {
          id: '.dual',
          enabled: true,
          name: 'Dual',
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic' as const,
          supportedFeatureIds: ['alerting'],
        },
      ]);
      actionTypeRegistry.get.mockReturnValue(dualActionTypeModel);
      appMockRenderer.coreStart.actions.isInboundEventsEnabled = true;
      appMockRenderer.coreStart.http.post = jest
        .fn()
        .mockImplementation((path: string, opts?: { body?: string }) => {
          if (String(path).includes('_rotate_event_token')) {
            return Promise.resolve({ ingest_token: 'once-token' });
          }
          const body = opts?.body ? JSON.parse(opts.body) : {};
          return Promise.resolve({
            ...createConnectorResponse,
            connector_type_id: '.dual',
            is_inbound_events_enabled: body.is_inbound_events_enabled === true,
          });
        });
    });

    const fillAndSave = async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      await userEvent.click(await screen.findByTestId('.dual-card'));
      await waitFor(() => {
        expect(screen.getByTestId('test-connector-text-field')).toBeInTheDocument();
      });
      await userEvent.click(await screen.findByTestId('nameInput'));
      await userEvent.paste('My dual');
      await userEvent.click(screen.getByTestId('test-connector-text-field'));
      await userEvent.paste('My text field');
    };

    it('does not rotate when inbound events stay off', async () => {
      await fillAndSave();

      expect(screen.getByTestId('inbound-events-enabled-switch')).not.toBeChecked();
      await userEvent.click(screen.getByTestId('create-connector-flyout-save-btn'));

      await waitFor(() => {
        expect(onClose).toHaveBeenCalled();
      });
      expect(onConnectorCreated).toHaveBeenCalled();
      expect(appMockRenderer.coreStart.http.post).not.toHaveBeenCalledWith(
        expect.stringContaining('_rotate_event_token')
      );
    });

    it('rotates and stays open when inbound events are turned on', async () => {
      await fillAndSave();

      await userEvent.click(screen.getByTestId('inbound-events-enabled-switch'));
      await userEvent.click(screen.getByTestId('create-connector-flyout-save-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('inbound-ingress-credentials')).toBeInTheDocument();
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(appMockRenderer.coreStart.http.post).toHaveBeenCalledWith(
        expect.stringContaining('_rotate_event_token')
      );
      expect(screen.getByTestId('inbound-ingress-ingest-token')).toHaveValue('once-token');
      expect(screen.getByTestId('edit-connector-flyout')).toBeInTheDocument();
      expect(screen.queryByTestId('create-connector-flyout-save-btn')).not.toBeInTheDocument();
    });

    it('updates the created connector when inbound events are turned off', async () => {
      appMockRenderer.coreStart.http.put = jest
        .fn()
        .mockImplementation((_path: string, opts?: { body?: string }) => {
          const body = opts?.body ? JSON.parse(opts.body) : {};
          return Promise.resolve({
            ...createConnectorResponse,
            connector_type_id: '.dual',
            name: body.name,
            is_inbound_events_enabled: body.is_inbound_events_enabled === true,
          });
        });
      await fillAndSave();

      await userEvent.click(screen.getByTestId('inbound-events-enabled-switch'));
      await userEvent.click(screen.getByTestId('create-connector-flyout-save-btn'));

      expect(await screen.findByTestId('inbound-ingress-ingest-token')).toHaveValue('once-token');
      const createCalls = (appMockRenderer.coreStart.http.post as jest.Mock).mock.calls.filter(
        ([path]) => !String(path).includes('_rotate_event_token')
      );

      await userEvent.click(screen.getByTestId('inbound-events-enabled-switch'));
      expect(screen.getByTestId('inbound-events-disable-warning')).toHaveTextContent('After save,');
      await waitFor(() => {
        expect(screen.getByTestId('edit-connector-flyout-save-btn')).toBeEnabled();
      });
      await userEvent.click(screen.getByTestId('edit-connector-flyout-save-btn'));

      await waitFor(() => {
        expect(appMockRenderer.coreStart.http.put).toHaveBeenCalledWith(
          expect.stringContaining('/connector/123'),
          expect.objectContaining({
            body: expect.stringContaining('"is_inbound_events_enabled":false'),
          })
        );
      });
      expect(
        (appMockRenderer.coreStart.http.post as jest.Mock).mock.calls.filter(
          ([path]) => !String(path).includes('_rotate_event_token')
        )
      ).toHaveLength(createCalls.length);
    });

    it('rotates before Save & test when inbound events are turned on', async () => {
      appMockRenderer.coreStart.application.capabilities = {
        ...appMockRenderer.coreStart.application.capabilities,
        actions: { save: true, show: true, execute: true },
      };
      await fillAndSave();

      await userEvent.click(screen.getByTestId('inbound-events-enabled-switch'));
      await userEvent.click(screen.getByTestId('create-connector-flyout-save-test-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('edit-connector-flyout')).toBeInTheDocument();
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(appMockRenderer.coreStart.http.post).toHaveBeenCalledWith(
        expect.stringContaining('_rotate_event_token')
      );
      expect(onTestConnector).toHaveBeenCalledWith(
        expect.objectContaining({
          isInboundEventsEnabled: true,
          secrets: { ingestToken: 'once-token' },
        })
      );

      await userEvent.click(screen.getByTestId('configureConnectorTab'));
      expect(await screen.findByTestId('inbound-ingress-ingest-token')).toHaveValue('once-token');
    });
  });

  describe('dual outbound actions', () => {
    const dualActionTypeModel = actionTypeRegistryMock.createMockActionTypeModel({
      id: '.dual',
      actionConnectorFields: lazy(() => import('../connector_mock')),
      validateParams: jest.fn().mockResolvedValue({ errors: {} }),
    });
    const noDirectionMessage = /Turn on Receive events or Run actions to save this connector/;

    beforeEach(() => {
      loadActionTypes.mockResolvedValue([
        {
          id: '.dual',
          enabled: true,
          name: 'Dual',
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic' as const,
          supportedFeatureIds: ['alerting'],
        },
      ]);
      actionTypeRegistry.get.mockReturnValue(dualActionTypeModel);
      appMockRenderer.coreStart.actions.isInboundEventsEnabled = true;
      appMockRenderer.coreStart.application.capabilities = {
        ...appMockRenderer.coreStart.application.capabilities,
        actions: { save: true, show: true, execute: true },
      };
      appMockRenderer.coreStart.http.post = jest
        .fn()
        .mockImplementation((path: string, opts?: { body?: string }) => {
          if (String(path).includes('_rotate_event_token')) {
            return Promise.resolve({ ingest_token: 'once-token' });
          }
          const body = opts?.body ? JSON.parse(opts.body) : {};
          return Promise.resolve({
            ...createConnectorResponse,
            connector_type_id: '.dual',
            is_inbound_events_enabled: body.is_inbound_events_enabled === true,
            is_outbound_actions_enabled: body.is_outbound_actions_enabled,
          });
        });
    });

    const openDual = async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      await userEvent.click(await screen.findByTestId('.dual-card'));
      await waitFor(() => {
        expect(screen.getByTestId('test-connector-text-field')).toBeInTheDocument();
      });
      await userEvent.click(await screen.findByTestId('nameInput'));
      await userEvent.paste('My dual');
    };

    const createCalls = () =>
      jest
        .mocked(appMockRenderer.coreStart.http.post)
        .mock.calls.filter(([path]) => !String(path).includes('_rotate_event_token'));

    const createBody = () => parseRequestBody(createCalls()[0]);

    it('shows both switches on a dual connector, with Run actions on by default', async () => {
      await openDual();

      expect(screen.getByTestId('inbound-events-enabled-switch')).not.toBeChecked();
      expect(screen.getByTestId('outbound-actions-enabled-switch')).toBeChecked();
    });

    it('does not lock either switch when the other turns off', async () => {
      await openDual();

      await userEvent.click(screen.getByTestId('outbound-actions-enabled-switch'));
      expect(screen.getByTestId('outbound-actions-enabled-switch')).not.toBeChecked();
      expect(screen.getByTestId('inbound-events-enabled-switch')).toBeEnabled();

      await userEvent.click(screen.getByTestId('inbound-events-enabled-switch'));
      expect(screen.getByTestId('inbound-events-enabled-switch')).toBeChecked();
      expect(screen.getByTestId('outbound-actions-enabled-switch')).toBeEnabled();

      await userEvent.click(screen.getByTestId('inbound-events-enabled-switch'));
      expect(screen.getByTestId('inbound-events-enabled-switch')).not.toBeChecked();
      expect(screen.getByTestId('outbound-actions-enabled-switch')).toBeEnabled();
      expect(screen.getByTestId('outbound-actions-enabled-switch')).not.toBeChecked();
    });

    it('sends is_outbound_actions_enabled true with the form values when Run actions is on', async () => {
      await openDual();
      await userEvent.click(screen.getByTestId('test-connector-text-field'));
      await userEvent.paste('My text field');

      await userEvent.click(screen.getByTestId('create-connector-flyout-save-btn'));

      await waitFor(() => expect(onConnectorCreated).toHaveBeenCalled());
      const body = createBody();
      expect(body.is_outbound_actions_enabled).toBe(true);
      expect(body.config).toEqual({ testTextField: 'My text field' });
    });

    it('blocks the save, with a message and no API call, when both directions are off', async () => {
      await openDual();
      await userEvent.click(screen.getByTestId('test-connector-text-field'));
      await userEvent.paste('My text field');

      await userEvent.click(screen.getByTestId('outbound-actions-enabled-switch'));
      await userEvent.click(screen.getByTestId('create-connector-flyout-save-btn'));

      expect(await screen.findByText(noDirectionMessage)).toBeInTheDocument();
      expect(createCalls()).toHaveLength(0);
      expect(onConnectorCreated).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('blocks Save & test too when both directions are off', async () => {
      await openDual();
      await userEvent.click(screen.getByTestId('test-connector-text-field'));
      await userEvent.paste('My text field');

      await userEvent.click(screen.getByTestId('outbound-actions-enabled-switch'));

      // Run actions is off, so Save & test is hidden. The save button is the only way to submit.
      expect(screen.queryByTestId('create-connector-flyout-save-test-btn')).not.toBeInTheDocument();
      await userEvent.click(screen.getByTestId('create-connector-flyout-save-btn'));

      expect(await screen.findByText(noDirectionMessage)).toBeInTheDocument();
      expect(createCalls()).toHaveLength(0);
    });

    it('saves with Run actions off when Receive events is on, sending no config or secrets', async () => {
      await openDual();
      await userEvent.click(screen.getByTestId('test-connector-text-field'));
      await userEvent.paste('My text field');

      await userEvent.click(screen.getByTestId('outbound-actions-enabled-switch'));
      await userEvent.click(screen.getByTestId('inbound-events-enabled-switch'));
      await userEvent.click(screen.getByTestId('create-connector-flyout-save-btn'));

      await waitFor(() => expect(createCalls()).toHaveLength(1));
      const body = createBody();
      expect(body.is_outbound_actions_enabled).toBe(false);
      expect(body.is_inbound_events_enabled).toBe(true);
      expect(body.config).toEqual({});
      expect(body.secrets).toEqual({});
      expect(screen.queryByText(noDirectionMessage)).not.toBeInTheDocument();
    });

    it('hides the outbound fields and Save & test while Run actions is off, and restores them', async () => {
      await openDual();
      expect(screen.getByTestId('create-connector-flyout-save-test-btn')).toBeInTheDocument();

      await userEvent.click(screen.getByTestId('outbound-actions-enabled-switch'));

      expect(screen.queryByTestId('test-connector-text-field')).not.toBeInTheDocument();
      expect(screen.queryByTestId('create-connector-flyout-save-test-btn')).not.toBeInTheDocument();

      await userEvent.click(screen.getByTestId('outbound-actions-enabled-switch'));

      expect(await screen.findByTestId('test-connector-text-field')).toBeInTheDocument();
      expect(screen.getByTestId('create-connector-flyout-save-test-btn')).toBeInTheDocument();
    });
  });

  describe('Save & Test transition', () => {
    const setupSaveAndTest = async () => {
      appMockRenderer.coreStart.application.capabilities = {
        ...appMockRenderer.coreStart.application.capabilities,
        actions: { save: true, show: true, execute: true },
      };

      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onConnectorUpdated={onConnectorUpdated}
          onTestConnector={onTestConnector}
        />
      );

      await userEvent.click(await screen.findByTestId(`${actionTypeModel.id}-card`));

      await waitFor(() => {
        expect(screen.getByTestId('test-connector-text-field')).toBeInTheDocument();
      });

      await userEvent.click(screen.getByTestId('nameInput'));
      await userEvent.paste('My test');
      await userEvent.click(screen.getByTestId('test-connector-text-field'));
      await userEvent.paste('My text field');

      await userEvent.click(screen.getByTestId('create-connector-flyout-save-test-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('edit-connector-flyout')).toBeInTheDocument();
      });
    };

    it('transitions in-place to the Test tab after Save & test without closing the flyout', async () => {
      await setupSaveAndTest();

      expect(await screen.findByTestId('edit-connector-flyout')).toBeInTheDocument();
      expect(screen.queryByTestId('create-connector-flyout')).not.toBeInTheDocument();
      expect(screen.getByTestId('testConnectorTab')).toHaveAttribute('aria-selected', 'true');
      expect(onClose).not.toHaveBeenCalled();
      expect(onTestConnector).toHaveBeenCalledWith({
        actionTypeId: 'test',
        config: { testTextField: 'My text field' },
        id: '123',
        isDeprecated: false,
        isMissingSecrets: undefined,
        isPreconfigured: false,
        name: 'My test',
        secrets: {},
      });
      expect(onConnectorCreated).toHaveBeenCalledWith(
        expect.objectContaining({ id: '123', name: 'My test' })
      );
    });

    it('closes via the built-in flyout close button after transition when form is clean', async () => {
      await setupSaveAndTest();

      await userEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

      expect(onClose).toHaveBeenCalled();
    });

    it('shows the discard modal from the built-in flyout close button when form is dirty', async () => {
      await setupSaveAndTest();

      await userEvent.click(screen.getByTestId('configureConnectorTab'));

      await waitFor(() => {
        expect(screen.getByTestId('nameInput')).toBeInTheDocument();
      });

      await userEvent.clear(screen.getByTestId('nameInput'));
      await userEvent.paste('Modified name');

      await userEvent.click(screen.getByTestId('euiFlyoutCloseButton'));

      expect(await screen.findByText('Discard unsaved changes to connector?')).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('keeps the saved connector in local state across tab remounts', async () => {
      appMockRenderer.coreStart.http.put = jest.fn().mockResolvedValue({
        ...createConnectorResponse,
        name: 'First edit',
      });

      await setupSaveAndTest();

      await userEvent.click(screen.getByTestId('configureConnectorTab'));
      await waitFor(() => {
        expect(screen.getByTestId('nameInput')).toBeInTheDocument();
      });

      await userEvent.clear(screen.getByTestId('nameInput'));
      await userEvent.paste('First edit');
      await userEvent.click(screen.getByTestId('edit-connector-flyout-save-btn'));

      await waitFor(() => {
        expect(appMockRenderer.coreStart.http.put).toHaveBeenCalledWith(
          '/api/actions/connector/123',
          {
            body: JSON.stringify({
              name: 'First edit',
              config: { testTextField: 'My text field' },
              secrets: {},
            }),
          }
        );
      });

      // Force a remount of the configuration form by leaving and returning to the tab.
      await userEvent.click(screen.getByTestId('testConnectorTab'));
      await userEvent.click(screen.getByTestId('configureConnectorTab'));

      expect(await screen.findByTestId('nameInput')).toHaveValue('First edit');
      expect(onConnectorUpdated).toHaveBeenCalledWith(
        expect.objectContaining({ id: '123', name: 'First edit' })
      );
      expect(onConnectorCreated).toHaveBeenCalledTimes(1);
    });
  });

  describe('Footer', () => {
    it('shows the action types when pressing the back button', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      await userEvent.click(await screen.findByTestId(`${actionTypeModel.id}-card`));

      await waitFor(() => {
        expect(screen.getByTestId('create-connector-flyout-back-btn')).toBeInTheDocument();
        expect(screen.getByTestId('nameInput')).toBeInTheDocument();
      });

      await userEvent.click(screen.getByTestId('create-connector-flyout-back-btn'));

      expect(screen.getByTestId(`${actionTypeModel.id}-card`)).toBeInTheDocument();
    });

    it('closes the flyout when pressing close', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
        />
      );

      await userEvent.click(await screen.findByTestId('create-connector-flyout-close-btn'));

      expect(onClose).toHaveBeenCalled();
    });
  });

  describe('initial connector', () => {
    const initialConnector = {
      actionTypeId: 'initial-connector',
      name: 'My test connector',
      isDeprecated: false,
      config: {
        testTextField: 'Prefilled initial value',
      },
      secrets: {},
      isMissingSecrets: false,
      isConnectorTypeDeprecated: false,
    };

    const initialActionTypeModel = actionTypeRegistryMock.createMockActionTypeModel({
      id: 'initial-connector',
      actionConnectorFields: lazy(() => import('../connector_mock')),
    });

    beforeEach(() => {
      actionTypeRegistry.get.mockReturnValue(initialActionTypeModel);
      actionTypeRegistry.has.mockReturnValue(true);

      loadActionTypes.mockResolvedValue([
        {
          id: initialActionTypeModel.id,
          name: 'Test initial connector',
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic' as const,
          supportedFeatureIds: ['alerting', 'siem'],
        },
      ]);
    });

    it('opens directly the connector form with prefilled fields', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
          initialConnector={initialConnector}
        />
      );

      expect(await screen.findByTestId('test-connector-text-field')).toBeInTheDocument();
      expect(await screen.findByTestId('nameInput')).toHaveValue('My test connector');

      expect(await screen.findByTestId('test-connector-text-field')).toHaveValue(
        'Prefilled initial value'
      );
      expect(await screen.findByTestId('create-connector-flyout-close-btn')).toBeInTheDocument();
    });

    it('saves the connector correctly with updated fields', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          onTestConnector={onTestConnector}
          initialConnector={initialConnector}
        />
      );

      const testConnectorTextField = await screen.findByTestId('test-connector-text-field');
      expect(testConnectorTextField).toBeInTheDocument();

      await userEvent.click(testConnectorTextField);
      await userEvent.clear(testConnectorTextField);
      await userEvent.paste('Updated value');

      await userEvent.click(await screen.findByTestId('create-connector-flyout-save-btn'));

      await waitFor(() => {
        expect(appMockRenderer.coreStart.http.post).toHaveBeenCalledWith(
          '/api/actions/connector/my-test-connector',
          {
            body: JSON.stringify({
              name: 'My test connector',
              config: { testTextField: 'Updated value' },
              secrets: {},
              connector_type_id: 'initial-connector',
            }),
          }
        );
      });

      expect(onConnectorCreated).toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });
  });

  describe('setup guide', () => {
    const initialConnector = {
      actionTypeId: 'initial-connector',
      name: 'My test connector',
      isDeprecated: false,
      config: { testTextField: 'Prefilled initial value' },
      secrets: {},
      isMissingSecrets: false,
      isConnectorTypeDeprecated: false,
    };

    const renderFlyout = (actionTypeId: string, { preselect = true } = {}) => {
      const model = actionTypeRegistryMock.createMockActionTypeModel({
        id: actionTypeId,
        actionConnectorFields: lazy(() => import('../connector_mock')),
      });
      actionTypeRegistry.get.mockReturnValue(model);
      loadActionTypes.mockResolvedValue([
        {
          id: actionTypeId,
          name: 'Test connector',
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic' as const,
          supportedFeatureIds: ['alerting'],
        },
      ]);
      return appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          initialConnector={preselect ? { ...initialConnector, actionTypeId } : undefined}
        />
      );
    };

    it('shows no button when the connector spec has no setup guide', async () => {
      renderFlyout('initial-connector');

      await screen.findByTestId('test-connector-text-field');
      expect(
        screen.queryByTestId('create-connector-flyout-setup-guide-button')
      ).not.toBeInTheDocument();
    });

    it('opens the setup guide of the connector spec next to the main flyout', async () => {
      renderFlyout('.elasticsearch');

      const button = await screen.findByTestId('create-connector-flyout-setup-guide-button');
      expect(button).toHaveTextContent('How to create an API key');
      expect(screen.queryByTestId('create-connector-setup-guide-flyout')).not.toBeInTheDocument();

      await userEvent.click(button);

      const guide = await screen.findByTestId('create-connector-setup-guide-flyout');
      expect(guide).toHaveTextContent('Create an Elasticsearch API key');
      expect(guide).toHaveTextContent('POST /_security/api_key');
      expect(screen.getByTestId('create-connector-flyout')).toBeInTheDocument();
    });

    it('keeps the main flyout and its values when the setup guide is closed', async () => {
      renderFlyout('.elasticsearch');
      const field = await screen.findByTestId('test-connector-text-field');
      await userEvent.clear(field);
      await userEvent.paste('Typed value');
      await userEvent.click(screen.getByTestId('create-connector-flyout-setup-guide-button'));

      const guide = await screen.findByTestId('create-connector-setup-guide-flyout');
      await userEvent.click(within(guide).getByTestId('euiFlyoutCloseButton'));

      await waitFor(() =>
        expect(screen.queryByTestId('create-connector-setup-guide-flyout')).not.toBeInTheDocument()
      );
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByTestId('test-connector-text-field')).toHaveValue('Typed value');
    });

    it('keeps the flyout open and offers the setup guide when the type is picked from the list', async () => {
      renderFlyout('.elasticsearch', { preselect: false });

      await userEvent.click(await screen.findByTestId('.elasticsearch-card'));

      await userEvent.click(
        await screen.findByTestId('create-connector-flyout-setup-guide-button')
      );
      expect(await screen.findByTestId('create-connector-setup-guide-flyout')).toBeInTheDocument();
      expect(screen.getByTestId('create-connector-flyout')).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  describe('Documentation button', () => {
    it('links to the generic connectors docs on the Select a connector step', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
        />
      );

      const docsBtn = await screen.findByTestId('create-connector-flyout-header-docs-link');
      expect(docsBtn).toBeInTheDocument();
      expect(docsBtn).toHaveAttribute(
        'href',
        appMockRenderer.coreStart.docLinks.links.alerting.connectors
      );
    });

    it('links to the agent builder connectors docs when featureId is agentBuilder', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
          featureId={AgentBuilderConnectorFeatureId}
        />
      );

      const docsBtn = await screen.findByTestId('create-connector-flyout-header-docs-link');
      expect(docsBtn).toBeInTheDocument();
      expect(docsBtn).toHaveAttribute(
        'href',
        appMockRenderer.coreStart.docLinks.links.alerting.agentBuilderConnectors
      );
    });

    it('links to the connector-type docs when an action type with a docsUrl is selected', async () => {
      const connectorDocsUrl =
        'https://www.elastic.co/docs/reference/kibana/connectors-kibana/test-action-type';
      const modelWithDocs = actionTypeRegistryMock.createMockActionTypeModel({
        id: actionTypeModel.id,
        actionConnectorFields: lazy(() => import('../connector_mock')),
        docsUrl: connectorDocsUrl,
      });
      actionTypeRegistry.get.mockReturnValue(modelWithDocs);
      loadActionTypes.mockResolvedValue([
        {
          id: actionTypeModel.id,
          enabled: true,
          name: 'Test',
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic' as const,
          supportedFeatureIds: ['alerting', 'siem'],
        },
      ]);

      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
        />
      );

      await userEvent.click(await screen.findByTestId(`${actionTypeModel.id}-card`));

      await waitFor(() => {
        const docsBtn = screen.getByTestId('create-connector-flyout-header-docs-link');
        expect(docsBtn).toHaveAttribute('href', connectorDocsUrl);
      });
    });

    it('falls back to generic connectors docs when a connector type with no docsUrl is selected', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
        />
      );

      await userEvent.click(await screen.findByTestId(`${actionTypeModel.id}-card`));

      await waitFor(() => {
        const docsBtn = screen.getByTestId('create-connector-flyout-header-docs-link');
        expect(docsBtn).toHaveAttribute(
          'href',
          appMockRenderer.coreStart.docLinks.links.alerting.connectors
        );
      });
    });
  });
});
