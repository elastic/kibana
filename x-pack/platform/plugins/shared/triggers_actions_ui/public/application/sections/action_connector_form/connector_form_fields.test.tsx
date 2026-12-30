/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { lazy } from 'react';
import { coreMock } from '@kbn/core/public/mocks';
import { FormTestProvider } from '../../components/test_utils';
import { ConnectorFormFields } from './connector_form_fields';
import { actionTypeRegistryMock } from '../../action_type_registry.mock';
import { waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AppMockRenderer } from '../test_utils';
import { createAppMockRenderer } from '../test_utils';

jest.mock('@kbn/connector-specs', () => {
  const actual = jest.requireActual('@kbn/connector-specs');
  return {
    ...actual,
    connectorTypeIsDual: jest.fn((id: string) => id === '.dual'),
    connectorTypeIsInboundOnly: jest.fn((id: string) => id === '.inboundWebhook'),
  };
});

describe('ConnectorFormFields', () => {
  let appMockRenderer: AppMockRenderer;
  const onSubmit = jest.fn();
  const defaultValue = {
    id: 'test-id',
    actionTypeId: '.test',
    isDeprecated: 'false',
    name: 'My test connector',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    coreMock.createSetup();
    appMockRenderer = createAppMockRenderer();
  });

  it('does not show the fields component if it is null', async () => {
    const actionTypeModel = actionTypeRegistryMock.createMockActionTypeModel({
      actionConnectorFields: null,
    });

    const result = appMockRenderer.render(
      <FormTestProvider onSubmit={onSubmit} defaultValue={defaultValue}>
        <ConnectorFormFields
          actionTypeModel={actionTypeModel}
          isEdit={false}
          registerPreSubmitValidator={() => {}}
        />
      </FormTestProvider>
    );

    expect(result.queryByTestId('connector-settings-label')).toBeFalsy();
  });

  it('shows the connector fields', async () => {
    const actionTypeModel = actionTypeRegistryMock.createMockActionTypeModel({
      actionConnectorFields: lazy(() => import('./connector_mock')),
    });

    const result = appMockRenderer.render(
      <FormTestProvider onSubmit={onSubmit} defaultValue={defaultValue}>
        <ConnectorFormFields
          actionTypeModel={actionTypeModel}
          isEdit={false}
          registerPreSubmitValidator={() => {}}
        />
      </FormTestProvider>
    );

    expect(result.getByTestId('connector-settings-label')).toBeInTheDocument();
    await waitFor(() => {
      expect(result.getByTestId('test-connector-text-field')).toBeInTheDocument();
    });
  });

  it('renders settingsContent under Connector settings', async () => {
    const actionTypeModel = actionTypeRegistryMock.createMockActionTypeModel({
      actionConnectorFields: null,
    });

    const result = appMockRenderer.render(
      <FormTestProvider onSubmit={onSubmit} defaultValue={defaultValue}>
        <ConnectorFormFields
          actionTypeModel={actionTypeModel}
          isEdit={false}
          registerPreSubmitValidator={() => {}}
          settingsContent={<div data-test-subj="custom-settings-content">Webhook URL</div>}
        />
      </FormTestProvider>
    );

    expect(result.getByTestId('connector-settings-label')).toBeInTheDocument();
    expect(result.getByTestId('custom-settings-content')).toBeInTheDocument();
  });

  it('renders settingsTitleAction in the Connector settings title row', () => {
    const actionTypeModel = actionTypeRegistryMock.createMockActionTypeModel({
      actionConnectorFields: lazy(() => import('./connector_mock')),
    });

    const result = appMockRenderer.render(
      <FormTestProvider onSubmit={onSubmit} defaultValue={defaultValue}>
        <ConnectorFormFields
          actionTypeModel={actionTypeModel}
          isEdit={false}
          registerPreSubmitValidator={() => {}}
          settingsTitleAction={<button data-test-subj="title-action">Help</button>}
        />
      </FormTestProvider>
    );

    expect(result.getByTestId('connector-settings-label')).toBeInTheDocument();
    expect(result.getByTestId('title-action')).toBeInTheDocument();
  });

  it('renders settingsTitleAction on its own when the settings title is hidden', () => {
    const actionTypeModel = actionTypeRegistryMock.createMockActionTypeModel({
      actionConnectorFields: lazy(() => import('./connector_mock')),
      connectorForm: { hideSettingsTitle: true },
    });

    const result = appMockRenderer.render(
      <FormTestProvider onSubmit={onSubmit} defaultValue={defaultValue}>
        <ConnectorFormFields
          actionTypeModel={actionTypeModel}
          isEdit={false}
          registerPreSubmitValidator={() => {}}
          settingsTitleAction={<button data-test-subj="title-action">Help</button>}
        />
      </FormTestProvider>
    );

    expect(result.queryByTestId('connector-settings-label')).not.toBeInTheDocument();
    expect(result.getByTestId('title-action')).toBeInTheDocument();
  });

  it('passes hiddenSections to the connector fields', async () => {
    const Fields = jest.fn(() => null);
    const actionTypeModel = actionTypeRegistryMock.createMockActionTypeModel({
      actionConnectorFields: lazy(async () => ({ default: Fields })),
    });

    appMockRenderer.render(
      <FormTestProvider onSubmit={onSubmit} defaultValue={defaultValue}>
        <ConnectorFormFields
          actionTypeModel={actionTypeModel}
          isEdit={false}
          registerPreSubmitValidator={() => {}}
          hiddenSections={['actions']}
        />
      </FormTestProvider>
    );

    await waitFor(() =>
      expect(Fields).toHaveBeenCalledWith(
        expect.objectContaining({ hiddenSections: ['actions'] }),
        expect.anything()
      )
    );
  });

  it('shows the settings heading when hideSettingsTitle is set if settingsContent is present', () => {
    const actionTypeModel = actionTypeRegistryMock.createMockActionTypeModel({
      actionConnectorFields: lazy(() => import('./connector_mock')),
      connectorForm: { hideSettingsTitle: true },
    });

    const result = appMockRenderer.render(
      <FormTestProvider onSubmit={onSubmit} defaultValue={defaultValue}>
        <ConnectorFormFields
          actionTypeModel={actionTypeModel}
          isEdit={false}
          registerPreSubmitValidator={() => {}}
          settingsContent={<div data-test-subj="custom-settings-content">Webhook URL</div>}
        />
      </FormTestProvider>
    );

    expect(result.getByTestId('connector-settings-label')).toBeInTheDocument();
    expect(result.getByTestId('custom-settings-content')).toBeInTheDocument();
  });

  it('does not show the receive-events switch for inbound-only connectors', () => {
    const inboundActionTypeModel = actionTypeRegistryMock.createMockActionTypeModel({
      id: '.inboundWebhook',
      actionConnectorFields: null,
      connectorForm: { hideSettingsTitle: true },
    });

    const result = appMockRenderer.render(
      <FormTestProvider
        onSubmit={onSubmit}
        defaultValue={{ ...defaultValue, actionTypeId: '.inboundWebhook' }}
      >
        <ConnectorFormFields
          actionTypeModel={inboundActionTypeModel}
          isEdit={false}
          registerPreSubmitValidator={() => {}}
          settingsContent={<div data-test-subj="custom-settings-content">Webhook URL</div>}
        />
      </FormTestProvider>
    );

    expect(result.queryByTestId('inbound-events-enabled-switch')).not.toBeInTheDocument();
    expect(result.queryByTestId('connector-outbound-label')).not.toBeInTheDocument();
    expect(result.getByTestId('custom-settings-content')).toBeInTheDocument();
  });

  describe('dual connectors', () => {
    const dualActionTypeModel = actionTypeRegistryMock.createMockActionTypeModel({
      id: '.dual',
      actionConnectorFields: lazy(() => import('./connector_mock')),
    });

    const dualDefaultValue = {
      id: 'test-id',
      actionTypeId: '.dual',
      isDeprecated: 'false',
      name: 'My dual connector',
      isInboundEventsEnabled: false,
    };

    beforeEach(() => {
      appMockRenderer.coreStart.actions.isInboundEventsEnabled = true;
      appMockRenderer.coreStart.application.capabilities = {
        ...appMockRenderer.coreStart.application.capabilities,
        actions: { save: true, show: true, execute: true },
      };
    });

    it('shows inbound then outbound with the receive-events switch off', async () => {
      const result = appMockRenderer.render(
        <FormTestProvider onSubmit={onSubmit} defaultValue={dualDefaultValue}>
          <ConnectorFormFields
            actionTypeModel={dualActionTypeModel}
            isEdit={false}
            registerPreSubmitValidator={() => {}}
            settingsContent={<div data-test-subj="custom-settings-content">Webhook URL</div>}
          />
        </FormTestProvider>
      );

      expect(result.getByTestId('connector-inbound-label')).toBeInTheDocument();
      expect(result.getByTestId('inbound-events-enabled-switch')).toBeInTheDocument();
      expect(result.getByTestId('inbound-events-enabled-switch')).not.toBeChecked();
      expect(result.queryByTestId('custom-settings-content')).not.toBeInTheDocument();
      expect(result.getByTestId('connector-outbound-label')).toBeInTheDocument();
      expect(result.queryByTestId('connector-settings-label')).not.toBeInTheDocument();
      await waitFor(() => {
        expect(result.getByTestId('test-connector-text-field')).toBeInTheDocument();
      });
    });

    it('shows inbound fields when the switch is on', async () => {
      const result = appMockRenderer.render(
        <FormTestProvider onSubmit={onSubmit} defaultValue={dualDefaultValue}>
          <ConnectorFormFields
            actionTypeModel={dualActionTypeModel}
            isEdit={false}
            registerPreSubmitValidator={() => {}}
            settingsContent={<div data-test-subj="custom-settings-content">Webhook URL</div>}
          />
        </FormTestProvider>
      );

      await userEvent.click(result.getByTestId('inbound-events-enabled-switch'));

      expect(result.getByTestId('inbound-events-enabled-switch')).toBeChecked();
      expect(result.getByTestId('custom-settings-content')).toBeInTheDocument();
    });

    it('warns when turning off a live inbound connector', async () => {
      const result = appMockRenderer.render(
        <FormTestProvider
          onSubmit={onSubmit}
          defaultValue={{ ...dualDefaultValue, isInboundEventsEnabled: true }}
        >
          <ConnectorFormFields
            actionTypeModel={dualActionTypeModel}
            isEdit
            registerPreSubmitValidator={() => {}}
            savedIsInboundEventsEnabled
            settingsContent={<div data-test-subj="custom-settings-content">Webhook URL</div>}
          />
        </FormTestProvider>
      );

      expect(result.queryByTestId('inbound-events-disable-warning')).not.toBeInTheDocument();
      await userEvent.click(result.getByTestId('inbound-events-enabled-switch'));
      expect(result.getByTestId('inbound-events-disable-warning')).toHaveTextContent('After save,');
    });

    it('hides inbound controls when the caller cannot reveal the ingest token', async () => {
      const result = appMockRenderer.render(
        <FormTestProvider onSubmit={onSubmit} defaultValue={dualDefaultValue}>
          <ConnectorFormFields
            actionTypeModel={dualActionTypeModel}
            isEdit={false}
            registerPreSubmitValidator={() => {}}
            showInboundEvents={false}
          />
        </FormTestProvider>
      );

      expect(result.queryByTestId('inbound-events-enabled-switch')).not.toBeInTheDocument();
      expect(result.queryByTestId('connector-inbound-label')).not.toBeInTheDocument();
      expect(result.queryByTestId('connector-outbound-label')).not.toBeInTheDocument();
      await waitFor(() => {
        expect(result.getByTestId('test-connector-text-field')).toBeInTheDocument();
      });
    });

    it('hides the inbound section when the cluster flag is off', async () => {
      appMockRenderer.coreStart.actions.isInboundEventsEnabled = false;

      const result = appMockRenderer.render(
        <FormTestProvider onSubmit={onSubmit} defaultValue={dualDefaultValue}>
          <ConnectorFormFields
            actionTypeModel={dualActionTypeModel}
            isEdit={false}
            registerPreSubmitValidator={() => {}}
            settingsContent={<div data-test-subj="custom-settings-content">Webhook URL</div>}
          />
        </FormTestProvider>
      );

      expect(result.queryByTestId('connector-inbound-label')).not.toBeInTheDocument();
      expect(result.queryByTestId('inbound-events-enabled-switch')).not.toBeInTheDocument();
      expect(result.queryByTestId('custom-settings-content')).not.toBeInTheDocument();
      expect(result.getByTestId('connector-outbound-label')).toBeInTheDocument();
      await waitFor(() => {
        expect(result.getByTestId('test-connector-text-field')).toBeInTheDocument();
      });
    });

    describe('Run actions switch', () => {
      const renderDual = ({
        defaultValue: value = dualDefaultValue,
        hiddenSections,
        savedIsOutboundActionsEnabled,
        isEdit = false,
      }: {
        defaultValue?: Record<string, unknown>;
        hiddenSections?: Array<'actions' | 'outbound'>;
        savedIsOutboundActionsEnabled?: boolean;
        isEdit?: boolean;
      } = {}) =>
        appMockRenderer.render(
          <FormTestProvider onSubmit={onSubmit} defaultValue={value}>
            <ConnectorFormFields
              actionTypeModel={dualActionTypeModel}
              isEdit={isEdit}
              registerPreSubmitValidator={() => {}}
              hiddenSections={hiddenSections}
              savedIsOutboundActionsEnabled={savedIsOutboundActionsEnabled}
            />
          </FormTestProvider>
        );

      it('shows the switch on, with the outbound fields', async () => {
        const result = renderDual();

        expect(result.getByTestId('outbound-actions-enabled-switch')).toBeChecked();
        await waitFor(() => {
          expect(result.getByTestId('test-connector-text-field')).toBeInTheDocument();
        });
      });

      it('hides the outbound fields when the switch turns off, and shows them when it turns on', async () => {
        const result = renderDual();
        await waitFor(() => {
          expect(result.getByTestId('test-connector-text-field')).toBeInTheDocument();
        });

        await userEvent.click(result.getByTestId('outbound-actions-enabled-switch'));

        expect(result.getByTestId('outbound-actions-enabled-switch')).not.toBeChecked();
        expect(result.queryByTestId('test-connector-text-field')).not.toBeInTheDocument();
        expect(result.queryByTestId('connector-settings-label')).not.toBeInTheDocument();

        await userEvent.click(result.getByTestId('outbound-actions-enabled-switch'));

        await waitFor(() => {
          expect(result.getByTestId('test-connector-text-field')).toBeInTheDocument();
        });
      });

      it('does not lock the inbound switch when Run actions is off', async () => {
        const result = renderDual();

        await userEvent.click(result.getByTestId('outbound-actions-enabled-switch'));

        expect(result.getByTestId('inbound-events-enabled-switch')).toBeEnabled();
        expect(result.getByTestId('inbound-events-enabled-switch')).not.toBeChecked();
        await userEvent.click(result.getByTestId('inbound-events-enabled-switch'));
        expect(result.getByTestId('inbound-events-enabled-switch')).toBeChecked();
        expect(result.getByTestId('outbound-actions-enabled-switch')).toBeEnabled();
        expect(result.getByTestId('outbound-actions-enabled-switch')).not.toBeChecked();

        await userEvent.click(result.getByTestId('inbound-events-enabled-switch'));
        expect(result.getByTestId('inbound-events-enabled-switch')).not.toBeChecked();
        expect(result.getByTestId('outbound-actions-enabled-switch')).toBeEnabled();
      });

      it('keeps typed values in form memory across the toggle', async () => {
        const result = renderDual();
        await waitFor(() => {
          expect(result.getByTestId('test-connector-text-field')).toBeInTheDocument();
        });
        await userEvent.click(result.getByTestId('test-connector-text-field'));
        await userEvent.paste('My text field');
        await userEvent.click(result.getByTestId('test-connector-secret-text-field'));
        await userEvent.paste('My secret');
        expect(result.getByTestId('test-connector-text-field')).toHaveValue('My text field');

        await userEvent.click(result.getByTestId('outbound-actions-enabled-switch'));
        await userEvent.click(result.getByTestId('outbound-actions-enabled-switch'));

        await waitFor(() => {
          expect(result.getByTestId('test-connector-text-field')).toHaveValue('My text field');
        });
        expect(result.getByTestId('test-connector-secret-text-field')).toHaveValue('My secret');
      });

      it('warns that credentials will be removed when a saved outbound connector turns off', async () => {
        const result = renderDual({ isEdit: true, savedIsOutboundActionsEnabled: true });

        expect(result.queryByTestId('outbound-actions-disable-warning')).not.toBeInTheDocument();
        await userEvent.click(result.getByTestId('outbound-actions-enabled-switch'));

        expect(result.getByTestId('outbound-actions-disable-warning')).toBeInTheDocument();
      });

      it('is hidden when hiddenSections includes outbound, and the fields stay', async () => {
        const result = renderDual({ hiddenSections: ['outbound'] });

        expect(result.queryByTestId('outbound-actions-enabled-switch')).not.toBeInTheDocument();
        expect(result.getByTestId('inbound-events-enabled-switch')).toBeInTheDocument();
        await waitFor(() => {
          expect(result.getByTestId('test-connector-text-field')).toBeInTheDocument();
        });
      });

      it('keeps the fields mounted when hidden, even if the form value is off', async () => {
        const result = renderDual({
          hiddenSections: ['outbound'],
          defaultValue: { ...dualDefaultValue, isOutboundActionsEnabled: false },
        });

        expect(result.queryByTestId('outbound-actions-enabled-switch')).not.toBeInTheDocument();
        await waitFor(() => {
          expect(result.getByTestId('test-connector-text-field')).toBeInTheDocument();
        });
      });

      it('is hidden when the cluster inbound flag is off', async () => {
        appMockRenderer.coreStart.actions.isInboundEventsEnabled = false;

        const result = renderDual();

        expect(result.queryByTestId('outbound-actions-enabled-switch')).not.toBeInTheDocument();
        await waitFor(() => {
          expect(result.getByTestId('test-connector-text-field')).toBeInTheDocument();
        });
      });

      it('is not shown for a connector that is not dual', async () => {
        const result = appMockRenderer.render(
          <FormTestProvider onSubmit={onSubmit} defaultValue={defaultValue}>
            <ConnectorFormFields
              actionTypeModel={actionTypeRegistryMock.createMockActionTypeModel({
                actionConnectorFields: lazy(() => import('./connector_mock')),
              })}
              isEdit={false}
              registerPreSubmitValidator={() => {}}
            />
          </FormTestProvider>
        );

        expect(result.queryByTestId('outbound-actions-enabled-switch')).not.toBeInTheDocument();
        await waitFor(() => {
          expect(result.getByTestId('test-connector-text-field')).toBeInTheDocument();
        });
      });
    });
  });
});
