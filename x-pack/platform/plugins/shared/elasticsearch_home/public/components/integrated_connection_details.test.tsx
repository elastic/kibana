/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { waitForEuiPopoverOpen } from '@elastic/eui/es/test/rtl';
import { applicationServiceMock } from '@kbn/core-application-browser-mocks';
import { chromeServiceMock } from '@kbn/core-chrome-browser-mocks';
import { openWiredConnectionDetails } from '@kbn/cloud/connection_details';
import { renderWithHomeContext } from '../test_utils';
import { useElasticsearchUrl } from '../hooks/use_elasticsearch_url';
import { IntegratedConnectionDetails } from './integrated_connection_details';

jest.mock('@kbn/cloud/connection_details', () => ({
  openWiredConnectionDetails: jest.fn(),
}));
jest.mock('../hooks/use_elasticsearch_url', () => ({ useElasticsearchUrl: jest.fn() }));

const mockUseElasticsearchUrl = useElasticsearchUrl as jest.Mock;
const mockOpenConnectionDetails = openWiredConnectionDetails as jest.Mock;
const application = applicationServiceMock.createStartContract();
const chrome = chromeServiceMock.createStartContract();

const API_KEYS_NAV_LINK_ID = 'management:api_keys';
const ES_URL = 'https://my-project.es.example.com';

const renderDetails = ({ canManageApiKeys = true }: { canManageApiKeys?: boolean } = {}) => {
  chrome.navLinks.has.mockImplementation(
    (id: string) => canManageApiKeys && id === API_KEYS_NAV_LINK_ID
  );

  return renderWithHomeContext(<IntegratedConnectionDetails />, {
    services: { application, chrome },
  });
};

const openApiKeyOptions = async () => {
  await userEvent.click(screen.getByTestId('elasticsearchHomeGenerateApiKeyOptionsButton'));
  await waitForEuiPopoverOpen();
};

describe('IntegratedConnectionDetails', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseElasticsearchUrl.mockReturnValue({ url: ES_URL, isLoading: false });
  });

  it('shows the endpoint url with a copy action and a generate API key button', () => {
    renderDetails();

    expect(screen.getByText(ES_URL)).toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeEndpointUrlCopyButton')).toBeEnabled();
    expect(
      screen.getByTestId('elasticsearchHomeEndpointUrlGenerateApiKeyButton')
    ).toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeGenerateApiKeyOptionsButton')).toBeInTheDocument();
  });

  it('shows a loading indicator until the endpoint url is available', () => {
    mockUseElasticsearchUrl.mockReturnValue({ url: null, isLoading: true });

    renderDetails();

    expect(screen.getByTestId('endpointUrlLoading')).toBeInTheDocument();
    expect(screen.queryByTestId('elasticsearchHomeEndpointUrlCopyButton')).not.toBeInTheDocument();
  });

  it('keeps the API key button when cloud reports no endpoint', () => {
    mockUseElasticsearchUrl.mockReturnValue({ url: null, isLoading: false });

    renderDetails();

    expect(screen.queryByTestId('elasticsearchHomeEndpointUrlCopyButton')).not.toBeInTheDocument();
    expect(
      screen.getByTestId('elasticsearchHomeEndpointUrlGenerateApiKeyButton')
    ).toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeGenerateApiKeyOptionsButton')).toBeInTheDocument();
  });

  it('opens the connection details flyout on the API keys tab', async () => {
    renderDetails();

    await userEvent.click(screen.getByTestId('elasticsearchHomeEndpointUrlGenerateApiKeyButton'));

    expect(mockOpenConnectionDetails).toHaveBeenCalledWith({
      props: { options: { defaultTabId: 'apiKeys' } },
    });
  });

  it('offers manage API keys and connection details from the split button', async () => {
    renderDetails();

    expect(screen.queryByText('Manage API keys')).not.toBeInTheDocument();

    await openApiKeyOptions();

    await userEvent.click(screen.getByTestId('elasticsearchHomeManageApiKeysMenuItem'));

    expect(application.navigateToApp).toHaveBeenCalledWith('management', {
      path: '/security/api_keys',
    });

    await openApiKeyOptions();
    await userEvent.click(screen.getByTestId('elasticsearchHomeConnectionDetailsMenuItem'));

    expect(mockOpenConnectionDetails).toHaveBeenCalledWith({
      props: { options: { defaultTabId: 'endpoints' } },
    });
  });

  it('hides manage API keys when the API key app is not available', async () => {
    renderDetails({ canManageApiKeys: false });

    await openApiKeyOptions();

    expect(screen.queryByTestId('elasticsearchHomeManageApiKeysMenuItem')).not.toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeConnectionDetailsMenuItem')).toBeInTheDocument();
    expect(application.navigateToApp).not.toHaveBeenCalled();
  });

  it('namespaces its telemetry ids under the host prefix', async () => {
    renderDetails();

    expect(screen.getByTestId('elasticsearchHomeEndpointUrlCopyButton')).toHaveAttribute(
      'data-telemetry-id',
      'testHost-home-copyEndpointUrl'
    );
    expect(screen.getByTestId('elasticsearchHomeEndpointUrlGenerateApiKeyButton')).toHaveAttribute(
      'data-telemetry-id',
      'testHost-home-connectionDetails-apiKeys'
    );
    expect(screen.getByTestId('elasticsearchHomeGenerateApiKeyOptionsButton')).toHaveAttribute(
      'data-telemetry-id',
      'testHost-home-connectionDetails-apiKeysOptions'
    );

    await openApiKeyOptions();

    expect(screen.getByTestId('elasticsearchHomeManageApiKeysMenuItem')).toHaveAttribute(
      'data-telemetry-id',
      'testHost-home-connectionDetails-manageApiKeys'
    );
    expect(screen.getByTestId('elasticsearchHomeConnectionDetailsMenuItem')).toHaveAttribute(
      'data-telemetry-id',
      'testHost-home-connectionDetails-endpoints'
    );
  });
});
