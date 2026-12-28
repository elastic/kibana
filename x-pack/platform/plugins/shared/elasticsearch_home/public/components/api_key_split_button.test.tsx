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
import { applicationServiceMock } from '@kbn/core-application-browser-internal/mocks';
import { renderWithHomeContext } from '../test_utils';
import { ApiKeySplitButton } from './api_key_split_button';

const mockOpenWiredConnectionDetails = jest.fn();
jest.mock('@kbn/cloud/connection_details', () => ({
  openWiredConnectionDetails: (...args: unknown[]) => mockOpenWiredConnectionDetails(...args),
}));

const mockCopy = jest.fn();
jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  EuiCopy: jest.fn(({ children }) => children(mockCopy)),
}));

const application = applicationServiceMock.createStartContract();

const renderButton = (props: React.ComponentProps<typeof ApiKeySplitButton> = {}) =>
  renderWithHomeContext(<ApiKeySplitButton {...props} />, {
    services: { application },
  });

describe('ApiKeySplitButton', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('copies the API key when there is one', async () => {
    renderButton({ apiKey: 'test-api-key' });

    expect(screen.queryByTestId('elasticsearchHomeGenerateApiKey')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('elasticsearchHomeCopyApiKey'));

    expect(mockCopy).toHaveBeenCalled();
  });

  it('opens the connection details on the API keys tab when there is no API key', async () => {
    renderButton();

    expect(screen.queryByTestId('elasticsearchHomeCopyApiKey')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('elasticsearchHomeGenerateApiKey'));

    expect(mockOpenWiredConnectionDetails).toHaveBeenCalledWith({
      props: { options: { defaultTabId: 'apiKeys' } },
    });
  });

  it('renders the thin button when the size is small', () => {
    const { container } = renderButton({ size: 's' });

    expect(container.querySelector('[data-size="s"]')).toBeInTheDocument();
  });

  it('navigates to API key management from the options menu', async () => {
    renderButton();

    expect(screen.queryByText('Manage API keys')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('elasticsearchHomeApiKeyDropdown'));
    await waitForEuiPopoverOpen();
    await userEvent.click(screen.getByTestId('elasticsearchHomeManageApiKeys'));

    expect(application.navigateToApp).toHaveBeenCalledWith('management', {
      path: 'security/api_keys',
    });
  });

  it('opens the connection details on the endpoints tab from the options menu', async () => {
    renderButton();

    await userEvent.click(screen.getByTestId('elasticsearchHomeApiKeyDropdown'));
    await waitForEuiPopoverOpen();
    await userEvent.click(screen.getByTestId('elasticsearchHomeApiKeyConnectionDetails'));

    expect(mockOpenWiredConnectionDetails).toHaveBeenCalledWith({
      props: { options: { defaultTabId: 'endpoints' } },
    });
  });
});
