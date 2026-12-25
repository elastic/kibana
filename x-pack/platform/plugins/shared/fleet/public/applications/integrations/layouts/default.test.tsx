/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, waitFor } from '@testing-library/react';

import { createIntegrationsTestRendererMock } from '../../../mock';
import { AddIntegrationModalContext } from '../../../hooks';
import { sendGetPackageInfoByKey } from '../../../hooks/use_request/epm';
import type { PackageInfo } from '../../../types';
import type { AddIntegrationModalStart } from '../add_integration_modal/types';

jest.mock('../../../hooks/use_request/epm', () => ({
  ...jest.requireActual('../../../hooks/use_request/epm'),
  sendGetPackageInfoByKey: jest.fn(),
}));
const mockSendGetPackageInfoByKey = sendGetPackageInfoByKey as jest.MockedFunction<
  typeof sendGetPackageInfoByKey
>;
const packageInfoResponse = (
  item: Partial<PackageInfo>
): Awaited<ReturnType<typeof sendGetPackageInfoByKey>> => ({
  data: { item: item as PackageInfo },
  error: null,
});

import { DefaultLayout } from './default';

function renderLayout(search: string) {
  const renderer = createIntegrationsTestRendererMock();
  renderer.mountHistory.push(`/browse${search}`);
  return renderer.render(
    <DefaultLayout section="browse">
      <div>child</div>
    </DefaultLayout>
  );
}

describe('DefaultLayout return params', () => {
  it('does not render Back to selection without return params', () => {
    const { queryByText } = renderLayout('');
    expect(queryByText('Back to selection')).not.toBeInTheDocument();
  });

  it('renders Back to selection when both return params are present', () => {
    const { getByText } = renderLayout('?returnAppId=observabilityOnboarding&returnPath=%3F');
    expect(getByText('Back to selection')).toBeInTheDocument();
  });

  it('still renders Back to selection on view=manage', () => {
    const { getByText } = renderLayout(
      '?view=manage&returnAppId=observabilityOnboarding&returnPath=%3F'
    );
    expect(getByText('Back to selection')).toBeInTheDocument();
  });

  it('keeps return params on Browse and Installed tab hrefs', () => {
    const { getByRole } = renderLayout('?returnAppId=observabilityOnboarding&returnPath=%3F');
    expect(getByRole('tab', { name: 'Browse integrations' })).toHaveAttribute(
      'href',
      expect.stringContaining('returnAppId=observabilityOnboarding')
    );
    expect(getByRole('tab', { name: 'Installed integrations' })).toHaveAttribute(
      'href',
      expect.stringContaining('returnAppId=observabilityOnboarding')
    );
  });
});

describe('DefaultLayout Add integration button', () => {
  const createModalStart = (isEnabled: boolean): AddIntegrationModalStart => ({
    useIsEnabled: () => isEnabled,
    navigateToSelection: jest.fn(),
    Component: ({ onSelect, onClose }) => (
      <div data-test-subj="mockAddIntegrationModal">
        <button
          type="button"
          onClick={() =>
            onSelect({
              pkgName: 'apache',
              pkgVersion: '1.0.0',
              integration: 'logs',
            })
          }
        >
          select
        </button>
        <button type="button" onClick={onClose}>
          close
        </button>
      </div>
    ),
  });

  function renderWithModal(modalStart?: AddIntegrationModalStart) {
    const renderer = createIntegrationsTestRendererMock();
    renderer.mountHistory.push('/installed');
    const result = renderer.render(
      <AddIntegrationModalContext.Provider value={modalStart}>
        <DefaultLayout section="manage">
          <div>child</div>
        </DefaultLayout>
      </AddIntegrationModalContext.Provider>
    );
    return { renderer, result };
  }

  it('does not render the button without the modal', () => {
    const { result } = renderWithModal();
    expect(result.queryByTestId('integrationsHeaderAddIntegrationButton')).not.toBeInTheDocument();
  });

  it('does not render the button when the feature flag is off', () => {
    const { result } = renderWithModal(createModalStart(false));
    expect(result.queryByTestId('integrationsHeaderAddIntegrationButton')).not.toBeInTheDocument();
  });

  it('opens and closes the modal', () => {
    const { result } = renderWithModal(createModalStart(true));
    expect(result.queryByTestId('mockAddIntegrationModal')).not.toBeInTheDocument();

    fireEvent.click(result.getByTestId('integrationsHeaderAddIntegrationButton'));
    expect(result.getByTestId('mockAddIntegrationModal')).toBeInTheDocument();

    fireEvent.click(result.getByText('close'));
    expect(result.queryByTestId('mockAddIntegrationModal')).not.toBeInTheDocument();
  });

  it('does not render the button without the privilege to add integrations', () => {
    const renderer = createIntegrationsTestRendererMock();
    const { authz } = renderer.startServices;
    renderer.startServices.authz = {
      ...authz,
      integrations: { ...authz.integrations, all: false },
    };
    renderer.mountHistory.push('/installed');
    const result = renderer.render(
      <AddIntegrationModalContext.Provider value={createModalStart(true)}>
        <DefaultLayout section="manage">
          <div>child</div>
        </DefaultLayout>
      </AddIntegrationModalContext.Provider>
    );
    expect(result.queryByTestId('integrationsHeaderAddIntegrationButton')).not.toBeInTheDocument();
  });

  it('closes the modal and opens the add integration page on selection', async () => {
    mockSendGetPackageInfoByKey.mockResolvedValue(
      packageInfoResponse({
        name: 'apache',
        type: 'integration',
        policy_templates: [{ name: 'logs', title: 'Apache logs', description: '' }],
      })
    );
    const { renderer, result } = renderWithModal(createModalStart(true));
    jest
      .mocked(renderer.startServices.application.getUrlForApp)
      .mockImplementation((appId, options) => `/mock/app/${appId}${options?.path ?? ''}`);

    fireEvent.click(result.getByTestId('integrationsHeaderAddIntegrationButton'));
    fireEvent.click(result.getByText('select'));

    expect(result.queryByTestId('mockAddIntegrationModal')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(renderer.startServices.application.navigateToApp).toHaveBeenCalledWith(
        'integrations',
        {
          path: '/detail/apache-1.0.0/add-integration/logs',
          // Only Cancel is routed, so Save follows the deployment mode picked on the page.
          state: {
            onCancelUrl: '/mock/app/integrations/installed',
            onCancelNavigateTo: ['integrations', { path: '/installed' }],
          },
        }
      )
    );
  });

  it('opens the overview page of a package without an add integration flow', async () => {
    mockSendGetPackageInfoByKey.mockResolvedValue(
      packageInfoResponse({ name: 'apache', type: 'content' })
    );
    const { renderer, result } = renderWithModal(createModalStart(true));

    fireEvent.click(result.getByTestId('integrationsHeaderAddIntegrationButton'));
    fireEvent.click(result.getByText('select'));

    expect(result.queryByTestId('mockAddIntegrationModal')).not.toBeInTheDocument();

    await waitFor(() =>
      expect(renderer.startServices.application.navigateToApp).toHaveBeenCalledWith(
        'integrations',
        { path: '/detail/apache-1.0.0/overview?integration=logs' }
      )
    );
  });

  it('shows progress and blocks the button until the selection navigates', async () => {
    let resolvePackageInfo: (
      response: Awaited<ReturnType<typeof sendGetPackageInfoByKey>>
    ) => void = () => {};
    mockSendGetPackageInfoByKey.mockReturnValue(
      new Promise((resolve) => {
        resolvePackageInfo = resolve;
      })
    );
    const { renderer, result } = renderWithModal(createModalStart(true));

    fireEvent.click(result.getByTestId('integrationsHeaderAddIntegrationButton'));
    fireEvent.click(result.getByText('select'));

    expect(result.getByTestId('integrationsHeaderAddIntegrationButton')).toBeDisabled();
    expect(renderer.startServices.application.navigateToApp).not.toHaveBeenCalled();

    resolvePackageInfo(packageInfoResponse({ name: 'apache', type: 'content' }));

    await waitFor(() =>
      expect(result.getByTestId('integrationsHeaderAddIntegrationButton')).toBeEnabled()
    );
    expect(renderer.startServices.application.navigateToApp).toHaveBeenCalledTimes(1);
  });
});
