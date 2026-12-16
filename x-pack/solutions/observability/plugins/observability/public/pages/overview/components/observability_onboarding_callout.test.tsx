/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { AddIntegrationModalStart } from '@kbn/fleet-plugin/public';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { ObservabilityOnboardingCallout } from './observability_onboarding_callout';

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: jest.fn(),
}));

jest.mock('@kbn/observability-shared-plugin/public', () => ({
  useUiTracker: () => jest.fn(),
}));

const ONBOARDING_HREF = '/app/observabilityOnboarding?category=host';

describe('ObservabilityOnboardingCallout', () => {
  const navigateToUrl = jest.fn();

  const createModalStart = (isEnabled: boolean): AddIntegrationModalStart => ({
    useIsEnabled: () => isEnabled,
    Component: ({ onSelect, onClose }) => (
      <div data-test-subj="mockAddIntegrationModal">
        <button type="button" onClick={() => onSelect({ pkgName: 'nginx', pkgVersion: '1.0.0' })}>
          select
        </button>
        <button type="button" onClick={onClose}>
          close
        </button>
      </div>
    ),
    navigateToSelection: jest.fn().mockResolvedValue(undefined),
  });

  const renderCallout = ({
    modalStart,
    canAddIntegrations = true,
  }: {
    modalStart?: AddIntegrationModalStart;
    canAddIntegrations?: boolean;
  } = {}) => {
    jest.mocked(useKibana).mockReturnValue({
      services: {
        application: { navigateToUrl },
        share: { url: { locators: { get: () => ({ useUrl: () => ONBOARDING_HREF }) } } },
        fleet: modalStart
          ? {
              addIntegrationModal: modalStart,
              authz: { integrations: { all: canAddIntegrations } },
            }
          : undefined,
      },
    } as unknown as ReturnType<typeof useKibana>);

    return render(
      <I18nProvider>
        <ObservabilityOnboardingCallout />
      </I18nProvider>
    );
  };

  const clickAddData = () =>
    fireEvent.click(screen.getByTestId('o11yObservabilityOnboardingAddDataButton'));

  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
  });

  it('opens Observability onboarding without Fleet', () => {
    renderCallout();
    clickAddData();
    expect(navigateToUrl).toHaveBeenCalledWith(ONBOARDING_HREF);
  });

  it('opens Observability onboarding when the modal is disabled', () => {
    renderCallout({ modalStart: createModalStart(false) });
    clickAddData();
    expect(navigateToUrl).toHaveBeenCalledWith(ONBOARDING_HREF);
    expect(screen.queryByTestId('mockAddIntegrationModal')).not.toBeInTheDocument();
  });

  it('opens Observability onboarding without the privilege to add integrations', () => {
    renderCallout({ modalStart: createModalStart(true), canAddIntegrations: false });
    clickAddData();
    expect(navigateToUrl).toHaveBeenCalledWith(ONBOARDING_HREF);
    expect(screen.queryByTestId('mockAddIntegrationModal')).not.toBeInTheDocument();
  });

  it('opens and closes the modal when it is enabled', () => {
    renderCallout({ modalStart: createModalStart(true) });
    clickAddData();

    expect(navigateToUrl).not.toHaveBeenCalled();
    expect(screen.getByTestId('mockAddIntegrationModal')).toBeInTheDocument();

    fireEvent.click(screen.getByText('close'));
    expect(screen.queryByTestId('mockAddIntegrationModal')).not.toBeInTheDocument();
  });

  it('closes the modal and opens the selected integration, with Cancel going back to the overview', () => {
    const modalStart = createModalStart(true);
    renderCallout({ modalStart });
    clickAddData();

    fireEvent.click(screen.getByText('select'));

    expect(screen.queryByTestId('mockAddIntegrationModal')).not.toBeInTheDocument();
    expect(modalStart.navigateToSelection).toHaveBeenCalledWith(
      { pkgName: 'nginx', pkgVersion: '1.0.0' },
      { appId: 'observability-overview', path: '/overview' }
    );
  });

  it('shows progress and blocks the button while the picked integration opens', async () => {
    const modalStart = createModalStart(true);
    let resolveNavigation: () => void = () => {};
    jest.mocked(modalStart.navigateToSelection).mockReturnValue(
      new Promise<void>((resolve) => {
        resolveNavigation = resolve;
      })
    );
    renderCallout({ modalStart });
    clickAddData();
    fireEvent.click(screen.getByText('select'));

    expect(screen.getByTestId('o11yObservabilityOnboardingAddDataButton')).toBeDisabled();

    resolveNavigation();
    await waitFor(() =>
      expect(screen.getByTestId('o11yObservabilityOnboardingAddDataButton')).toBeEnabled()
    );
  });
});
