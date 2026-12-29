/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';

import { GCP_CLOUD_CONNECTOR_SUPER_SELECT_TEST_SUBJ } from '../../../../common/services/cloud_connectors/test_subjects';

import type { GcpCloudConnectorCredentials } from '../types';

import { GCPReusableConnectorForm } from './gcp_reusable_connector_form';

// Mock the useGetCloudConnectors hook
jest.mock('../hooks/use_get_cloud_connectors');
// A selected identity the list leaves out is read by id; these tests select listed ones.
jest.mock('../hooks/use_get_cloud_connector', () => ({
  useGetCloudConnector: () => ({ data: undefined }),
}));

interface UseGetCloudConnectorsReturn {
  data:
    | Array<{
        id: string;
        name: string;
        vars: Record<string, { value: string }>;
      }>
    | undefined;
  isLoading: boolean;
}

const mockUseGetCloudConnectors = jest.requireMock('../hooks/use_get_cloud_connectors')
  .useGetCloudConnectors as jest.MockedFunction<
  (options?: { cloudProvider?: string; accountType?: string }) => UseGetCloudConnectorsReturn
>;

// Helper to render with I18n provider
const renderWithIntl = (component: React.ReactElement) => {
  return render(<I18nProvider>{component}</I18nProvider>);
};

// Mock cloud connector data
const mockCloudConnectors = [
  {
    id: 'connector-1',
    name: 'GCP Connector 1',
    vars: {
      service_account: {
        value: 'service-account-1@project-123.iam.gserviceaccount.com',
      },
      audience: {
        value:
          '//iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/pool-1/providers/provider-1',
      },
      gcp_credentials_cloud_connector_id: { value: 'gcp-cc-789' },
    },
  },
  {
    id: 'connector-2',
    name: 'GCP Connector 2',
    vars: {
      service_account: {
        value: 'service-account-2@project-456.iam.gserviceaccount.com',
      },
      audience: {
        value:
          '//iam.googleapis.com/projects/456/locations/global/workloadIdentityPools/pool-2/providers/provider-2',
      },
      gcp_credentials_cloud_connector_id: { value: 'gcp-cc-abc' },
    },
  },
];

describe('GCPReusableConnectorForm', () => {
  const mockSetCredentials = jest.fn();

  const defaultProps = {
    cloudConnectorId: undefined,
    isEditPage: false,
    credentials: {
      serviceAccount: undefined,
      audience: undefined,
      gcp_credentials_cloud_connector_id: undefined,
      cloudConnectorId: undefined,
    } as GcpCloudConnectorCredentials,
    setCredentials: mockSetCredentials,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseGetCloudConnectors.mockReturnValue({
      data: mockCloudConnectors,
      isLoading: false,
    });
  });

  describe('Rendering', () => {
    it('renders the combo box with instructions', () => {
      renderWithIntl(<GCPReusableConnectorForm {...defaultProps} />);

      // Verify instructions text is present
      expect(screen.getByText(/To streamline your GCP integration process/i)).toBeInTheDocument();

      // Verify the combo box label is present
      expect(screen.getByText('Federated Identity Name')).toBeInTheDocument();

      // Verify combo box is rendered
      const comboBox = screen.getByTestId(GCP_CLOUD_CONNECTOR_SUPER_SELECT_TEST_SUBJ);
      expect(comboBox).toBeInTheDocument();
    });

    it('renders combo box with available connectors as options', async () => {
      renderWithIntl(<GCPReusableConnectorForm {...defaultProps} />);

      const comboBox = screen.getByTestId(GCP_CLOUD_CONNECTOR_SUPER_SELECT_TEST_SUBJ);

      // Click to open options
      await userEvent.click(comboBox);

      // Wait for options to appear
      await waitFor(() => {
        expect(screen.getByText('GCP Connector 1')).toBeInTheDocument();
        expect(screen.getByText('GCP Connector 2')).toBeInTheDocument();
      });
    });

    it('renders with no connectors available', () => {
      mockUseGetCloudConnectors.mockReturnValue({
        data: [],
        isLoading: false,
      });

      renderWithIntl(<GCPReusableConnectorForm {...defaultProps} />);

      // Combo box should still render
      expect(screen.getByTestId(GCP_CLOUD_CONNECTOR_SUPER_SELECT_TEST_SUBJ)).toBeInTheDocument();
    });

    it('renders with selected connector when cloudConnectorId is provided', async () => {
      const propsWithSelection = {
        ...defaultProps,
        cloudConnectorId: 'connector-1',
      };

      renderWithIntl(<GCPReusableConnectorForm {...propsWithSelection} />);

      // Wait for selected option to be displayed
      await waitFor(() => {
        expect(screen.getByText('GCP Connector 1')).toBeInTheDocument();
      });
    });

    it('renders with selected connector when credentials.cloudConnectorId is provided', async () => {
      const propsWithSelection = {
        ...defaultProps,
        credentials: {
          ...defaultProps.credentials,
          cloudConnectorId: 'connector-2',
        },
      };

      renderWithIntl(<GCPReusableConnectorForm {...propsWithSelection} />);

      // Wait for selected option to be displayed
      await waitFor(() => {
        expect(screen.getByText('GCP Connector 2')).toBeInTheDocument();
      });
    });
  });

  describe('User Interactions', () => {
    it('calls setCredentials with correct values when a connector is selected', async () => {
      renderWithIntl(<GCPReusableConnectorForm {...defaultProps} />);

      const comboBox = screen.getByTestId(GCP_CLOUD_CONNECTOR_SUPER_SELECT_TEST_SUBJ);
      await userEvent.click(comboBox);

      // Select first connector
      await waitFor(() => {
        expect(screen.getByText('GCP Connector 1')).toBeInTheDocument();
      });

      await userEvent.click(screen.getByText('GCP Connector 1'));

      // Verify setCredentials was called with correct values
      expect(mockSetCredentials).toHaveBeenCalledWith({
        name: 'GCP Connector 1',
        serviceAccount: 'service-account-1@project-123.iam.gserviceaccount.com',
        audience:
          '//iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/pool-1/providers/provider-1',
        gcp_credentials_cloud_connector_id: 'gcp-cc-789',
        cloudConnectorId: 'connector-1',
      });
    });

    it('calls setCredentials with second connector values when selected', async () => {
      renderWithIntl(<GCPReusableConnectorForm {...defaultProps} />);

      const comboBox = screen.getByTestId(GCP_CLOUD_CONNECTOR_SUPER_SELECT_TEST_SUBJ);
      await userEvent.click(comboBox);

      // Select second connector
      await waitFor(() => {
        expect(screen.getByText('GCP Connector 2')).toBeInTheDocument();
      });

      await userEvent.click(screen.getByText('GCP Connector 2'));

      // Verify setCredentials was called with correct values
      expect(mockSetCredentials).toHaveBeenCalledWith({
        name: 'GCP Connector 2',
        serviceAccount: 'service-account-2@project-456.iam.gserviceaccount.com',
        audience:
          '//iam.googleapis.com/projects/456/locations/global/workloadIdentityPools/pool-2/providers/provider-2',
        gcp_credentials_cloud_connector_id: 'gcp-cc-abc',
        cloudConnectorId: 'connector-2',
      });
    });
  });

  describe('Hook Integration', () => {
    it('calls useGetCloudConnectors with correct provider', () => {
      renderWithIntl(<GCPReusableConnectorForm {...defaultProps} />);

      // Verify hook was called with GCP_PROVIDER
      expect(mockUseGetCloudConnectors).toHaveBeenCalledWith({
        cloudProvider: 'gcp',
        accountType: undefined,
        packageName: undefined,
      });
    });

    it('calls useGetCloudConnectors with single-account filter', () => {
      renderWithIntl(<GCPReusableConnectorForm {...defaultProps} accountType="single-account" />);

      expect(mockUseGetCloudConnectors).toHaveBeenCalledWith({
        cloudProvider: 'gcp',
        accountType: 'single-account',
        packageName: undefined,
      });
    });

    it('calls useGetCloudConnectors with organization-account filter', () => {
      renderWithIntl(
        <GCPReusableConnectorForm {...defaultProps} accountType="organization-account" />
      );

      expect(mockUseGetCloudConnectors).toHaveBeenCalledWith({
        cloudProvider: 'gcp',
        accountType: 'organization-account',
        packageName: undefined,
      });
    });

    it('handles empty connector list', async () => {
      mockUseGetCloudConnectors.mockReturnValue({
        data: [],
        isLoading: false,
      });

      renderWithIntl(<GCPReusableConnectorForm {...defaultProps} />);

      const comboBox = screen.getByTestId(GCP_CLOUD_CONNECTOR_SUPER_SELECT_TEST_SUBJ);
      await userEvent.click(comboBox);

      // Should show "No options found" or similar empty state
      await waitFor(() => {
        // EuiComboBox typically shows this when no options are available
        expect(screen.queryByText('GCP Connector 1')).not.toBeInTheDocument();
        expect(screen.queryByText('GCP Connector 2')).not.toBeInTheDocument();
      });
    });
  });
});
