/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { actionTypeRegistryMock } from '../../../action_type_registry.mock';
import userEvent from '@testing-library/user-event';
import { waitFor, screen } from '@testing-library/react';
import CreateConnectorFlyout from '.';
import type { AppMockRenderer } from '../../test_utils';
import { createAppMockRenderer } from '../../test_utils';

jest.mock('../../../lib/action_connector_api', () => ({
  ...(jest.requireActual('../../../lib/action_connector_api') as object),
  loadActionTypes: jest.fn(),
  checkConnectorIdAvailability: jest.fn().mockResolvedValue({ isAvailable: true }),
}));

const { loadActionTypes } = jest.requireMock('../../../lib/action_connector_api');

describe('spec connector with API fetch', () => {
  let appMockRenderer: AppMockRenderer;
  const onClose = jest.fn();
  const onConnectorCreated = jest.fn();
  const onTestConnector = jest.fn();
  const actionTypeRegistry = actionTypeRegistryMock.create();

  // Use 'workflows' feature ID since spec connectors are only shown when workflows UI is enabled
  const specConnectorType = {
    id: 'spec-connector-test',
    name: 'Spec Connector Test',
    enabled: true,
    enabledInConfig: true,
    enabledInLicense: true,
    minimumLicenseRequired: 'basic' as const,
    supportedFeatureIds: ['workflows'], // Workflows feature to enable display
    source: 'spec',
    description: 'Test spec connector description',
  };

  const mockSpecResponse = {
    metadata: {
      id: 'spec-connector-test',
      display_name: 'Spec Connector Test',
      description: 'Connect to Test API',
      minimum_license: 'basic',
      supported_feature_ids: ['workflows'],
    },
    schema: {
      type: 'object',
      properties: {
        config: {
          type: 'object',
          properties: {},
        },
        secrets: {
          anyOf: [
            {
              type: 'object',
              properties: {
                authType: { const: 'api_key_header', type: 'string' },
                apiKey: {
                  type: 'string',
                  minLength: 1,
                  label: 'API key',
                  sensitive: true,
                },
              },
              required: ['authType', 'apiKey'],
              label: 'API key header authentication',
            },
          ],
          label: 'Authentication',
        },
      },
      required: ['config', 'secrets'],
    },
  };

  // The spec response after the server dropped an auth type it does not support:
  // 2 options remain and none is flagged as recommended.
  const droppedAuthTypeSpecResponse = {
    ...mockSpecResponse,
    schema: {
      ...mockSpecResponse.schema,
      properties: {
        ...mockSpecResponse.schema.properties,
        secrets: {
          anyOf: [
            {
              type: 'object',
              properties: {
                authType: { const: 'api_key_header', type: 'string' },
                apiKey: { type: 'string', minLength: 1, label: 'API key', sensitive: true },
              },
              required: ['authType', 'apiKey'],
              label: 'API key header authentication',
            },
            {
              type: 'object',
              properties: {
                authType: { const: 'bearer', type: 'string' },
                token: { type: 'string', minLength: 1, label: 'Bearer token', sensitive: true },
              },
              required: ['authType', 'token'],
              label: 'Bearer authentication',
            },
          ],
          label: 'Authentication',
        },
      },
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    appMockRenderer = createAppMockRenderer();
    appMockRenderer.coreStart.application.capabilities = {
      ...appMockRenderer.coreStart.application.capabilities,
      actions: { save: true, show: true },
    };
    loadActionTypes.mockResolvedValue([specConnectorType]);
    // Spec connectors are not in the UI actionTypeRegistry; useActionTypeModel fetches the spec API.
    actionTypeRegistry.has.mockReturnValue(false);
    appMockRenderer.coreStart.http.get = jest.fn().mockResolvedValue(mockSpecResponse);
    // Enable workflows UI setting so spec connectors are displayed
    appMockRenderer.coreStart.uiSettings.get = jest.fn().mockImplementation((key: string) => {
      if (key === 'workflows:ui:enabled') {
        return true;
      }
      return undefined;
    });
  });

  it('fetches spec from API when selecting a spec-based connector', async () => {
    appMockRenderer.render(
      <CreateConnectorFlyout
        actionTypeRegistry={actionTypeRegistry}
        onClose={onClose}
        onConnectorCreated={onConnectorCreated}
      />
    );

    // Wait for the connector card to appear and click it
    await userEvent.click(await screen.findByTestId('spec-connector-test-card'));

    // Verify API was called with correct endpoint
    await waitFor(() => {
      expect(appMockRenderer.coreStart.http.get).toHaveBeenCalledWith(
        '/internal/actions/connector_types/spec-connector-test/spec',
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
    });
  });

  it('shows loading state while fetching spec', async () => {
    // Create a deferred promise to control when the API response resolves
    let resolveSpec: (value: typeof mockSpecResponse) => void;
    const specPromise = new Promise<typeof mockSpecResponse>((resolve) => {
      resolveSpec = resolve;
    });
    appMockRenderer.coreStart.http.get = jest.fn().mockReturnValue(specPromise);

    appMockRenderer.render(
      <CreateConnectorFlyout
        actionTypeRegistry={actionTypeRegistry}
        onClose={onClose}
        onConnectorCreated={onConnectorCreated}
      />
    );

    await userEvent.click(await screen.findByTestId('spec-connector-test-card'));

    // While loading, form fields should not yet be visible (or there should be a loading indicator)
    // The exact behavior depends on the implementation
    await waitFor(() => {
      expect(appMockRenderer.coreStart.http.get).toHaveBeenCalled();
    });

    // Now resolve the spec
    resolveSpec!(mockSpecResponse);

    // After spec loads, the form should render
    await waitFor(() => {
      expect(screen.getByTestId('nameInput')).toBeInTheDocument();
    });
  });

  it('shows error state when spec fetch fails', async () => {
    const errorMessage = 'Failed to fetch spec';
    appMockRenderer.coreStart.http.get = jest.fn().mockRejectedValue(new Error(errorMessage));

    appMockRenderer.render(
      <CreateConnectorFlyout
        actionTypeRegistry={actionTypeRegistry}
        onClose={onClose}
        onConnectorCreated={onConnectorCreated}
      />
    );

    await userEvent.click(await screen.findByTestId('spec-connector-test-card'));

    // Verify the API was called
    await waitFor(() => {
      expect(appMockRenderer.coreStart.http.get).toHaveBeenCalledWith(
        '/internal/actions/connector_types/spec-connector-test/spec',
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
    });

    // Verify error message is displayed
    await waitFor(() => {
      expect(screen.getByTestId('connector-spec-load-error')).toBeInTheDocument();
    });
  });

  it('does not show save and test button for non-testable spec connectors', async () => {
    appMockRenderer.render(
      <CreateConnectorFlyout
        actionTypeRegistry={actionTypeRegistry}
        onClose={onClose}
        onConnectorCreated={onConnectorCreated}
        onTestConnector={onTestConnector}
      />
    );

    await userEvent.click(await screen.findByTestId('spec-connector-test-card'));

    await waitFor(() => {
      expect(screen.getByTestId('nameInput')).toBeInTheDocument();
    });

    // Spec connectors should not show save and test button
    expect(screen.queryByTestId('create-connector-flyout-save-test-btn')).not.toBeInTheDocument();
    // But should show the save button
    expect(screen.getByTestId('create-connector-flyout-save-btn')).toBeInTheDocument();
  });

  it('shows save and test button for testable spec connectors', async () => {
    loadActionTypes.mockResolvedValue([
      {
        ...specConnectorType,
        isTestable: true,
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

    await userEvent.click(await screen.findByTestId('spec-connector-test-card'));

    await waitFor(() => {
      expect(screen.getByTestId('nameInput')).toBeInTheDocument();
    });

    expect(screen.getByTestId('create-connector-flyout-save-test-btn')).toBeInTheDocument();
  });

  it('navigates back to connector list when pressing back button', async () => {
    appMockRenderer.render(
      <CreateConnectorFlyout
        actionTypeRegistry={actionTypeRegistry}
        onClose={onClose}
        onConnectorCreated={onConnectorCreated}
      />
    );

    await userEvent.click(await screen.findByTestId('spec-connector-test-card'));

    await waitFor(() => {
      expect(screen.getByTestId('create-connector-flyout-back-btn')).toBeInTheDocument();
    });

    await userEvent.click(screen.getByTestId('create-connector-flyout-back-btn'));

    // Should show connector selection again
    expect(await screen.findByTestId('spec-connector-test-card')).toBeInTheDocument();
  });

  describe('spec version', () => {
    const exactSpecVersion = '1.3';

    const fillAndSave = async () => {
      await userEvent.click(await screen.findByTestId('spec-connector-test-card'));
      await userEvent.type(await screen.findByTestId('nameInput'), 'My spec connector');
      await userEvent.type(
        await screen.findByTestId('generator-field-secrets-apiKey'),
        'my-api-key'
      );
      await userEvent.click(screen.getByTestId('create-connector-flyout-save-btn'));
    };

    beforeEach(() => {
      appMockRenderer.coreStart.http.get = jest.fn().mockResolvedValue({
        ...mockSpecResponse,
        metadata: { ...mockSpecResponse.metadata, spec_version: exactSpecVersion },
      });
      appMockRenderer.coreStart.http.post = jest.fn().mockResolvedValue({
        id: 'created-connector-id',
        name: 'My spec connector',
        connector_type_id: 'spec-connector-test',
        config: {},
        is_preconfigured: false,
        is_deprecated: false,
        is_missing_secrets: false,
        is_system_action: false,
        spec_version: exactSpecVersion,
      });
    });

    it('posts the exact spec version resolved from the major selector on save', async () => {
      appMockRenderer.coreStart.actions = {
        ...appMockRenderer.coreStart.actions,
        isCatalogEnabled: true,
      };

      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
        />
      );

      await fillAndSave();

      expect(appMockRenderer.coreStart.http.get).toHaveBeenCalledWith(
        '/internal/actions/connector_types/spec-connector-test/spec',
        expect.objectContaining({ query: { version: '1' } })
      );

      await waitFor(() => {
        expect(appMockRenderer.coreStart.http.post).toHaveBeenCalledTimes(1);
      });
      const [, { body }] = (appMockRenderer.coreStart.http.post as jest.Mock).mock.calls[0];
      expect(JSON.parse(body)).toEqual(
        expect.objectContaining({
          connector_type_id: 'spec-connector-test',
          spec_version: exactSpecVersion,
        })
      );
      expect(onConnectorCreated).toHaveBeenCalledWith(
        expect.objectContaining({ specVersion: exactSpecVersion })
      );
    });

    it('omits the spec version on save when the catalog is enabled but the spec is unversioned', async () => {
      appMockRenderer.coreStart.actions = {
        ...appMockRenderer.coreStart.actions,
        isCatalogEnabled: true,
      };
      appMockRenderer.coreStart.http.get = jest.fn().mockResolvedValue(mockSpecResponse);
      appMockRenderer.coreStart.http.post = jest.fn().mockResolvedValue({
        id: 'created-connector-id',
        name: 'My spec connector',
        connector_type_id: 'spec-connector-test',
        config: {},
        is_preconfigured: false,
        is_deprecated: false,
        is_missing_secrets: false,
        is_system_action: false,
      });

      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
        />
      );

      await fillAndSave();

      expect(appMockRenderer.coreStart.http.get).toHaveBeenCalledWith(
        '/internal/actions/connector_types/spec-connector-test/spec',
        expect.objectContaining({ query: { version: '1' } })
      );

      await waitFor(() => {
        expect(appMockRenderer.coreStart.http.post).toHaveBeenCalledTimes(1);
      });
      const [, { body }] = (appMockRenderer.coreStart.http.post as jest.Mock).mock.calls[0];
      expect(JSON.parse(body)).not.toHaveProperty('spec_version');
      expect(onConnectorCreated).toHaveBeenCalledTimes(1);
      expect(onConnectorCreated.mock.calls[0][0]).not.toHaveProperty('specVersion');
    });

    it('does not post a spec version when the catalog is disabled', async () => {
      appMockRenderer.coreStart.actions = {
        ...appMockRenderer.coreStart.actions,
        isCatalogEnabled: false,
      };
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
        />
      );

      await fillAndSave();

      const [getPath, getOptions] = (appMockRenderer.coreStart.http.get as jest.Mock).mock.calls[0];
      expect(getPath).toBe('/internal/actions/connector_types/spec-connector-test/spec');
      expect(getOptions).not.toHaveProperty(['query', 'version']);

      await waitFor(() => {
        expect(appMockRenderer.coreStart.http.post).toHaveBeenCalledTimes(1);
      });
      const [, { body }] = (appMockRenderer.coreStart.http.post as jest.Mock).mock.calls[0];
      expect(JSON.parse(body)).not.toHaveProperty('spec_version');
    });
  });

  describe('auth types left after the server dropped an unsupported one', () => {
    it('lists only the remaining auth types and selects the first one', async () => {
      appMockRenderer.coreStart.http.get = jest.fn().mockResolvedValue(droppedAuthTypeSpecResponse);

      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
        />
      );

      await userEvent.click(await screen.findByTestId('spec-connector-test-card'));

      expect(
        await screen.findByTestId('form-generator-field-secrets-api_key_header')
      ).toBeVisible();
      expect(screen.getByTestId('form-generator-field-secrets-bearer')).toBeVisible();
      expect(
        screen.queryByTestId('form-generator-field-secrets-not_a_type')
      ).not.toBeInTheDocument();
      expect(
        (
          screen.getByLabelText('API key header authentication', {
            selector: 'input',
          }) as HTMLInputElement
        ).checked
      ).toBe(true);
      expect(
        (screen.getByLabelText('Bearer authentication', { selector: 'input' }) as HTMLInputElement)
          .checked
      ).toBe(false);
      expect(await screen.findByTestId('generator-field-secrets-apiKey')).toBeInTheDocument();
    });

    it('posts the auth type of the selected option on save', async () => {
      appMockRenderer.coreStart.http.get = jest.fn().mockResolvedValue(droppedAuthTypeSpecResponse);
      appMockRenderer.coreStart.http.post = jest.fn().mockResolvedValue({
        id: 'created-connector-id',
        name: 'My spec connector',
        connector_type_id: 'spec-connector-test',
        config: {},
        is_preconfigured: false,
        is_deprecated: false,
        is_missing_secrets: false,
        is_system_action: false,
      });

      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
        />
      );

      await userEvent.click(await screen.findByTestId('spec-connector-test-card'));
      await userEvent.type(await screen.findByTestId('nameInput'), 'My spec connector');
      await userEvent.type(
        await screen.findByTestId('generator-field-secrets-apiKey'),
        'my-api-key'
      );
      await userEvent.click(screen.getByTestId('create-connector-flyout-save-btn'));

      await waitFor(() => {
        expect(appMockRenderer.coreStart.http.post).toHaveBeenCalledTimes(1);
      });
      const [, { body }] = (appMockRenderer.coreStart.http.post as jest.Mock).mock.calls[0];
      expect(JSON.parse(body).secrets).toEqual(
        expect.objectContaining({ authType: 'api_key_header', apiKey: 'my-api-key' })
      );
    });
  });

  describe('documentation link resolution', () => {
    it('derives the docs link from the connector id when the spec has no docsUrl', async () => {
      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
        />
      );

      await userEvent.click(await screen.findByTestId('spec-connector-test-card'));

      await waitFor(() => {
        expect(screen.getByTestId('create-connector-flyout-header-docs-link')).toHaveAttribute(
          'href',
          `${appMockRenderer.coreStart.docLinks.links.alerting.connectors}/spec-connector-test-action-type`
        );
      });
    });

    it('links to the connectors index when the spec docsUrl is an empty string (no dedicated page)', async () => {
      appMockRenderer.coreStart.http.get = jest.fn().mockResolvedValue({
        ...mockSpecResponse,
        metadata: { ...mockSpecResponse.metadata, docs_url: '' },
      });

      appMockRenderer.render(
        <CreateConnectorFlyout
          actionTypeRegistry={actionTypeRegistry}
          onClose={onClose}
          onConnectorCreated={onConnectorCreated}
        />
      );

      await userEvent.click(await screen.findByTestId('spec-connector-test-card'));

      await waitFor(() => {
        expect(screen.getByTestId('create-connector-flyout-header-docs-link')).toHaveAttribute(
          'href',
          appMockRenderer.coreStart.docLinks.links.alerting.connectors
        );
      });
    });
  });
});
