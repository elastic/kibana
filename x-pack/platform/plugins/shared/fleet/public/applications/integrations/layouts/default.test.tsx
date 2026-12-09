/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent } from '@testing-library/react';

import { createIntegrationsTestRendererMock } from '../../../mock';
import { AddIntegrationModalContext } from '../../../hooks';
import type { AddIntegrationModalStart } from '../add_integration_modal/types';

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

  it('closes the modal and opens the add integration page on selection', () => {
    const { renderer, result } = renderWithModal(createModalStart(true));

    fireEvent.click(result.getByTestId('integrationsHeaderAddIntegrationButton'));
    fireEvent.click(result.getByText('select'));

    expect(result.queryByTestId('mockAddIntegrationModal')).not.toBeInTheDocument();
    expect(renderer.startServices.application.navigateToApp).toHaveBeenCalledWith(
      'integrations',
      expect.objectContaining({
        path: '/detail/apache-1.0.0/add-integration/logs',
        state: expect.objectContaining({
          onCancelUrl: '/mock/installed',
          onCancelNavigateTo: ['integrations', { path: '/installed' }],
        }),
      })
    );
  });
});
