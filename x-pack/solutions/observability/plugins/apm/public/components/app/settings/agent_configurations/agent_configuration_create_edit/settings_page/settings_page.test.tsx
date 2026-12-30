/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { saveConfig } from './save_config';
import { SettingsPage } from './settings_page';
import { FETCH_STATUS } from '../../../../../../hooks/use_fetcher';
import type { AgentConfigurationIntake } from '../../../../../../../common/agent_configuration/configuration_types';
import { isRumOrMobileAgentName } from '@kbn/elastic-agent-utils';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';

// Mock the dependencies
jest.mock('../../../../../../context/apm_plugin/use_apm_plugin_context', () => ({
  useApmPluginContext: () => ({
    core: {
      notifications: {
        toasts: {
          addSuccess: jest.fn(),
          addError: jest.fn(),
        },
      },
    },
  }),
}));

jest.mock('@kbn/observability-shared-plugin/public', () => ({
  BottomBarActions: ({ onSave, saveLabel }: { onSave: () => void; saveLabel: string }) => (
    <button onClick={onSave}>{saveLabel}</button>
  ),
  useUiTracker: () => jest.fn(),
}));

jest.mock('./save_config', () => ({
  saveConfig: jest.fn(),
}));

jest.mock('../../../../../../../common/agent_configuration/setting_definitions', () => {
  const definitions = jest.requireActual<typeof import('@kbn/apm-common')>('@kbn/apm-common');
  return {
    ...definitions,
    settingDefinitions: definitions.settingDefinitions.filter(({ key }) =>
      ['logging_level', 'declarative_instrumentation'].includes(key)
    ),
  };
});

jest.mock('@kbn/elastic-agent-utils', () => ({
  ...jest.requireActual('@kbn/elastic-agent-utils'),
  isRumOrMobileAgentName: jest.fn(),
}));

const mockedIsRumOrMobileAgentName = isRumOrMobileAgentName as jest.MockedFunction<
  typeof isRumOrMobileAgentName
>;

describe('SettingsPage - Advanced Configuration', () => {
  const mockSetNewConfig = jest.fn();
  const mockResetSettings = jest.fn();
  const mockOnClickEdit = jest.fn();

  const defaultProps = {
    initialConfig: {
      status: FETCH_STATUS.SUCCESS,
      data: {
        service: { name: 'test-service', environment: 'production' },
        settings: {},
        agent_name: 'java',
        '@timestamp': Date.now(),
        etag: 'test-etag',
      },
    },
    unsavedChanges: {},
    newConfig: {
      service: { name: 'test-service', environment: 'production' },
      settings: {},
      agent_name: 'java',
    } as AgentConfigurationIntake,
    setNewConfig: mockSetNewConfig,
    resetSettings: mockResetSettings,
    isEditMode: false,
    onClickEdit: mockOnClickEdit,
  };

  const renderSettingsPage = (props = {}) => {
    return render(
      <MemoryRouter>
        <IntlProvider locale="en">
          <SettingsPage {...defaultProps} {...props} />
        </IntlProvider>
      </MemoryRouter>
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockedIsRumOrMobileAgentName.mockReturnValue(false);
  });

  it('edits declarative instrumentation targets outside Advanced Configuration and omits the key when restoring local settings', async () => {
    const initialSettings = {
      declarative_instrumentation: '{"app:checkout":{"events":["CALL"]}}',
      logging_level: 'info',
    };
    function EditPage() {
      const [newConfig, setNewConfig] = React.useState<AgentConfigurationIntake>({
        ...defaultProps.newConfig,
        agent_name: 'opentelemetry/python/elastic',
        settings: initialSettings,
      });
      return (
        <SettingsPage
          {...defaultProps}
          isEditMode
          newConfig={newConfig}
          setNewConfig={setNewConfig}
          unsavedChanges={newConfig.settings}
        />
      );
    }
    render(
      <MemoryRouter>
        <IntlProvider locale="en">
          <EditPage />
        </IntlProvider>
      </MemoryRouter>
    );
    expect(
      screen.queryByTestId('apmSettingsAdvancedConfigurationKeyField')
    ).not.toBeInTheDocument();
    expect(screen.getByText('Declarative instrumentation')).toBeInTheDocument();
    expect(screen.getByText('app:OrderService.checkout_*')).toBeInTheDocument();
    expect(
      screen.getByText(/Saving targets here replaces the entire local target list/)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit app:checkout' }));
    fireEvent.keyPress(screen.getByLabelText('Target reference'), { key: 'Enter', charCode: 13 });
    expect(saveConfig).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use local settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save configuration' }));
    await waitFor(() =>
      expect(saveConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          config: expect.objectContaining({ settings: { logging_level: 'info' } }),
        })
      )
    );
  });

  describe('when agent is EDOT agent', () => {
    it('should show advanced configuration section', () => {
      renderSettingsPage({
        newConfig: {
          ...defaultProps.newConfig,
          agent_name: 'opentelemetry/java/elastic', // Real EDOT agent name
        },
      });

      expect(screen.queryByText('Declarative instrumentation')).not.toBeInTheDocument();
      // Advanced Configuration section should be visible
      expect(screen.getByText('Advanced Configuration')).toBeInTheDocument();
      expect(
        screen.getByText(/Advanced configuration allows you to define custom settings/)
      ).toBeInTheDocument();
      expect(screen.getByTestId('apmSettingsAddAdvancedConfigurationButton')).toBeInTheDocument();
      expect(screen.getByTestId('apmAdvancedConfigurationDocumentationLink')).toBeInTheDocument();
    });

    it('should render advanced configuration fields when custom settings exist', () => {
      renderSettingsPage({
        newConfig: {
          ...defaultProps.newConfig,
          agent_name: 'opentelemetry/dotnet/elastic', // Real EDOT agent name
          settings: {
            // These are custom settings
            'custom.otel.setting': 'custom-value',
            'my.custom.config': 'another-value',
            // This is a predefined setting (should not show in advanced config)
            logging_level: 'info',
          },
        },
      });

      // Only custom settings should show as advanced config fields (2 custom settings)
      const keyFields = screen.getAllByTestId('apmSettingsAdvancedConfigurationKeyField');
      const valueFields = screen.getAllByTestId('apmSettingsAdvancedConfigurationValueField');
      const removeButtons = screen.getAllByTestId('apmSettingsRemoveAdvancedConfigurationButton');

      expect(keyFields).toHaveLength(2);
      expect(valueFields).toHaveLength(2);
      expect(removeButtons).toHaveLength(2);
    });

    it('should show add configuration button', () => {
      renderSettingsPage({
        newConfig: {
          ...defaultProps.newConfig,
          agent_name: 'opentelemetry/nodejs/elastic', // Real EDOT agent name
        },
      });

      // Add configuration button should be clickable
      const addButton = screen.getByTestId('apmSettingsAddAdvancedConfigurationButton');
      expect(addButton).toBeInTheDocument();
      expect(addButton).toHaveTextContent('Add custom setting');
    });
  });

  describe('when agent is OTel central-config-supported agent', () => {
    it('should show advanced configuration section', () => {
      renderSettingsPage({
        newConfig: {
          ...defaultProps.newConfig,
          agent_name: 'opentelemetry/java/opentelemetry-java-instrumentation',
        },
      });

      expect(screen.getByText('Advanced Configuration')).toBeInTheDocument();
      expect(screen.getByTestId('apmSettingsAddAdvancedConfigurationButton')).toBeInTheDocument();
    });

    it('should show the OTel documentation message in create mode', () => {
      renderSettingsPage({
        newConfig: {
          ...defaultProps.newConfig,
          agent_name: 'opentelemetry/java/opentelemetry-java-instrumentation',
        },
      });

      expect(screen.getByTestId('apmOtelCentralConfigDocumentationCallout')).toBeInTheDocument();
      expect(
        screen.getByText('OpenTelemetry central configuration documentation')
      ).toBeInTheDocument();
    });

    it('should hide the OTel documentation message in edit mode', () => {
      renderSettingsPage({
        isEditMode: true,
        newConfig: {
          ...defaultProps.newConfig,
          agent_name: 'opentelemetry/java/opentelemetry-java-instrumentation',
        },
      });

      expect(
        screen.queryByTestId('apmOtelCentralConfigDocumentationCallout')
      ).not.toBeInTheDocument();
    });
  });

  describe('when agent is not EDOT agent', () => {
    it('should not show advanced configuration section', () => {
      renderSettingsPage({
        newConfig: {
          ...defaultProps.newConfig,
          agent_name: 'nodejs', // Real non-EDOT agent name
        },
      });

      // Advanced Configuration section should not be visible
      expect(screen.queryByText('Advanced Configuration')).not.toBeInTheDocument();
      expect(
        screen.queryByText('Advanced configuration allows you to define custom settings')
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('apmSettingsAddAdvancedConfigurationButton')
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('apmAdvancedConfigurationDocumentationLink')
      ).not.toBeInTheDocument();
    });

    it('should not show advanced configuration fields even with custom settings', () => {
      renderSettingsPage({
        newConfig: {
          ...defaultProps.newConfig,
          agent_name: 'java', // Real non-EDOT agent name
          settings: {
            // These custom settings should not appear as advanced config for non-EDOT agents
            'custom.otel.setting': 'custom-value',
            'my.custom.config': 'another-value',
          },
        },
      });

      // Advanced configuration fields should not be present (entire section is hidden for non-EDOT agents)
      expect(
        screen.queryByTestId('apmSettingsAdvancedConfigurationKeyField')
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('apmSettingsAdvancedConfigurationValueField')
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('apmSettingsRemoveAdvancedConfigurationButton')
      ).not.toBeInTheDocument();
    });
  });

  describe('when agent_name is not set', () => {
    it('should not show advanced configuration section', () => {
      renderSettingsPage({
        newConfig: {
          ...defaultProps.newConfig,
          agent_name: undefined, // No agent name
        },
      });

      // Advanced Configuration section should not be visible
      expect(screen.queryByText('Advanced Configuration')).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('apmSettingsAddAdvancedConfigurationButton')
      ).not.toBeInTheDocument();
    });
  });

  describe('basic functionality', () => {
    it('should render service information correctly', () => {
      renderSettingsPage();

      // Service name and environment should be displayed
      expect(screen.getByTestId('settingsPage_serviceName')).toBeInTheDocument();
      expect(screen.getByTestId('settingsPage_environmentName')).toBeInTheDocument();
    });

    it('should show edit button when not in edit mode', () => {
      renderSettingsPage({ isEditMode: false });

      expect(screen.getByTestId('apmSettingsPageEditButton')).toBeInTheDocument();
    });

    it('should not show edit button when in edit mode', () => {
      renderSettingsPage({ isEditMode: true });

      expect(screen.queryByTestId('apmSettingsPageEditButton')).not.toBeInTheDocument();
    });
  });
});
