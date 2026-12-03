/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

const ES_URL = 'https://my-project.es.example.com';

describe('IntegratedConnectionDetails', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseElasticsearchUrl.mockReturnValue({ url: ES_URL, isLoading: false });
  });

  it('shows the endpoint url in a field with a copy action and a connection details button', async () => {
    renderWithHomeContext(<IntegratedConnectionDetails />);

    expect(screen.getByTestId('elasticsearchHomeEndpointUrlField')).toHaveValue(ES_URL);
    expect(screen.getByTestId('elasticsearchHomeEndpointUrlCopyButton')).toBeEnabled();
    expect(
      screen.getByTestId('elasticsearchHomeEndpointUrlGenerateApiKeyButton')
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByTestId('elasticsearchHomeEndpointUrlConnectionDetailsButton')
    );

    expect(mockOpenConnectionDetails).toHaveBeenCalledWith();
  });

  it('disables copy until the endpoint url is available', () => {
    mockUseElasticsearchUrl.mockReturnValue({ url: null, isLoading: true });

    renderWithHomeContext(<IntegratedConnectionDetails />);

    expect(screen.getByTestId('elasticsearchHomeEndpointUrlCopyButton')).toBeDisabled();
  });

  it('keeps the API key and connection details buttons when cloud reports no endpoint', async () => {
    mockUseElasticsearchUrl.mockReturnValue({ url: null, isLoading: false });

    renderWithHomeContext(<IntegratedConnectionDetails />);

    expect(screen.queryByTestId('elasticsearchHomeEndpointUrlField')).not.toBeInTheDocument();
    expect(
      screen.getByTestId('elasticsearchHomeEndpointUrlGenerateApiKeyButton')
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByTestId('elasticsearchHomeEndpointUrlConnectionDetailsButton')
    );

    expect(mockOpenConnectionDetails).toHaveBeenCalledWith();
  });

  it('opens the connection details flyout on the API keys tab', async () => {
    renderWithHomeContext(<IntegratedConnectionDetails />);

    await userEvent.click(screen.getByTestId('elasticsearchHomeEndpointUrlGenerateApiKeyButton'));

    expect(mockOpenConnectionDetails).toHaveBeenCalledWith({
      props: { options: { defaultTabId: 'apiKeys' } },
    });
  });

  it('namespaces its telemetry ids under the host prefix', () => {
    renderWithHomeContext(<IntegratedConnectionDetails />);

    expect(
      screen.getByTestId('elasticsearchHomeEndpointUrlConnectionDetailsButton')
    ).toHaveAttribute('data-telemetry-id', 'testHost-home-connectionDetails');
    expect(screen.getByTestId('elasticsearchHomeEndpointUrlCopyButton')).toHaveAttribute(
      'data-telemetry-id',
      'testHost-home-copyEndpointUrl'
    );
    expect(screen.getByTestId('elasticsearchHomeEndpointUrlGenerateApiKeyButton')).toHaveAttribute(
      'data-telemetry-id',
      'testHost-home-connectionDetails-apiKeys'
    );
  });
});
