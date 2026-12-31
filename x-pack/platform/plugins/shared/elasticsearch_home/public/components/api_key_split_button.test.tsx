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
const chrome = chromeServiceMock.createStartContract();

const API_KEYS_NAV_LINK_ID = 'management:api_keys';

type RenderButtonOptions = Partial<React.ComponentProps<typeof ApiKeySplitButton>> & {
  canManageApiKeys?: boolean;
};

const renderButton = ({ canManageApiKeys = true, ...props }: RenderButtonOptions = {}) => {
  chrome.navLinks.has.mockImplementation(
    (id: string) => canManageApiKeys && id === API_KEYS_NAV_LINK_ID
  );

  return renderWithHomeContext(<ApiKeySplitButton telemetryPrefix="testSurface" {...props} />, {
    services: { application, chrome },
  });
};

const openOptions = async () => {
  await userEvent.click(screen.getByTestId('elasticsearchHomeApiKeyDropdown'));
  await waitForEuiPopoverOpen();
};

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

  it('navigates to API key management from the options menu', async () => {
    renderButton();

    expect(screen.queryByText('Manage API keys')).not.toBeInTheDocument();
    await openOptions();
    await userEvent.click(screen.getByTestId('elasticsearchHomeManageApiKeys'));

    expect(application.navigateToApp).toHaveBeenCalledWith('management', {
      path: 'security/api_keys',
    });
  });

  it('hides manage API keys when the API key app is not available', async () => {
    renderButton({ canManageApiKeys: false });

    await openOptions();

    expect(screen.queryByTestId('elasticsearchHomeManageApiKeys')).not.toBeInTheDocument();
    expect(screen.getByTestId('elasticsearchHomeApiKeyConnectionDetails')).toBeInTheDocument();
  });

  it('opens the connection details on the endpoints tab from the options menu', async () => {
    renderButton();

    await openOptions();
    await userEvent.click(screen.getByTestId('elasticsearchHomeApiKeyConnectionDetails'));

    expect(mockOpenWiredConnectionDetails).toHaveBeenCalledWith({
      props: { options: { defaultTabId: 'endpoints' } },
    });
  });
});
