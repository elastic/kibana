/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { coreMock } from '@kbn/core/public/mocks';
import { OBLT_DEFAULT_CATEGORIES } from '@kbn/fleet-plugin/common';
import type { AddIntegrationModalStart, FleetStart } from '@kbn/fleet-plugin/public';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { MemoryRouter } from '@kbn/shared-ux-router';
import React from 'react';
import { OBSERVABILITY_ONBOARDING_ADD_DATA_TILE_CLICK_TELEMETRY_EVENT } from '../../../common/telemetry_events';
import { BrowseAllIntegrationsTile } from './browse_all_integrations_tile';

const catalogueQuery = OBLT_DEFAULT_CATEGORIES.map((category) => `category=${category}`).join('&');

const createModalStart = (isEnabled: boolean): AddIntegrationModalStart => ({
  useIsEnabled: () => isEnabled,
  Component: ({ presetFilters, onSelect, onClose }) => (
    <div
      data-test-subj="mockAddIntegrationModal"
      data-categories={presetFilters?.categories?.join(',')}
    >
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

const renderTile = ({
  modalStart,
  canAddIntegrations = true,
}: { modalStart?: AddIntegrationModalStart; canAddIntegrations?: boolean } = {}) => {
  const core = coreMock.createStart();
  const fleet = modalStart
    ? ({
        addIntegrationModal: modalStart,
        authz: { integrations: { all: canAddIntegrations } },
      } as unknown as FleetStart)
    : undefined;
  render(
    <I18nProvider>
      <KibanaContextProvider services={{ ...core, fleet }}>
        <MemoryRouter initialEntries={['/?category=logs']}>
          <BrowseAllIntegrationsTile />
        </MemoryRouter>
      </KibanaContextProvider>
    </I18nProvider>
  );
  return core;
};

describe('BrowseAllIntegrationsTile', () => {
  // A path category would drop Fleet's OpenTelemetry default, so the tile sends both filters as query params.
  it('opens the catalogue filtered by Observability and OpenTelemetry with a way back', async () => {
    const user = userEvent.setup();
    const core = renderTile();

    await user.click(screen.getByTestId('observabilityOnboardingBrowseAllIntegrationsTile'));

    expect(core.application.navigateToApp).toHaveBeenCalledTimes(1);
    expect(core.application.navigateToApp).toHaveBeenCalledWith('integrations', {
      path: `/browse?${catalogueQuery}&returnAppId=observabilityOnboarding&returnPath=${encodeURIComponent(
        '?'
      )}`,
    });
  });

  it('reports the click as the browse_all mini tile', async () => {
    const user = userEvent.setup();
    const core = renderTile();

    await user.click(screen.getByTestId('observabilityOnboardingBrowseAllIntegrationsTile'));

    expect(core.analytics.reportEvent).toHaveBeenCalledWith(
      OBSERVABILITY_ONBOARDING_ADD_DATA_TILE_CLICK_TELEMETRY_EVENT.eventType,
      { tile_id: 'browse_all', surface: 'mini_tile', has_search_term: false }
    );
  });

  it.each([
    ['the modal is disabled', { modalStart: createModalStart(false) }],
    [
      'the user cannot add integrations',
      { modalStart: createModalStart(true), canAddIntegrations: false },
    ],
  ])('opens the catalogue when %s', async (_, options) => {
    const user = userEvent.setup();
    const core = renderTile(options);

    await user.click(screen.getByTestId('observabilityOnboardingBrowseAllIntegrationsTile'));

    expect(core.application.navigateToApp).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('mockAddIntegrationModal')).not.toBeInTheDocument();
  });

  it('opens and closes the modal filtered by Observability and OpenTelemetry when it is enabled', async () => {
    const user = userEvent.setup();
    const core = renderTile({ modalStart: createModalStart(true) });

    await user.click(screen.getByTestId('observabilityOnboardingBrowseAllIntegrationsTile'));

    expect(core.application.navigateToApp).not.toHaveBeenCalled();
    expect(screen.getByTestId('mockAddIntegrationModal')).toHaveAttribute(
      'data-categories',
      OBLT_DEFAULT_CATEGORIES.join(',')
    );
    expect(core.analytics.reportEvent).toHaveBeenCalledWith(
      OBSERVABILITY_ONBOARDING_ADD_DATA_TILE_CLICK_TELEMETRY_EVENT.eventType,
      { tile_id: 'browse_all', surface: 'mini_tile', has_search_term: false }
    );

    await user.click(screen.getByText('close'));
    expect(screen.queryByTestId('mockAddIntegrationModal')).not.toBeInTheDocument();
  });

  it('closes the modal and opens the selected integration, with Cancel going back to the Add data page', async () => {
    const user = userEvent.setup();
    const modalStart = createModalStart(true);
    renderTile({ modalStart });

    await user.click(screen.getByTestId('observabilityOnboardingBrowseAllIntegrationsTile'));
    await user.click(screen.getByText('select'));

    expect(screen.queryByTestId('mockAddIntegrationModal')).not.toBeInTheDocument();
    expect(modalStart.navigateToSelection).toHaveBeenCalledWith(
      { pkgName: 'nginx', pkgVersion: '1.0.0' },
      { appId: 'observabilityOnboarding', path: '/?category=logs' }
    );
  });

  it('blocks the tile while the picked integration opens', async () => {
    const user = userEvent.setup();
    const modalStart = createModalStart(true);
    let resolveNavigation: () => void = () => {};
    jest.mocked(modalStart.navigateToSelection).mockReturnValue(
      new Promise<void>((resolve) => {
        resolveNavigation = resolve;
      })
    );
    renderTile({ modalStart });

    await user.click(screen.getByTestId('observabilityOnboardingBrowseAllIntegrationsTile'));
    await user.click(screen.getByText('select'));

    const tileButton = () =>
      within(screen.getByTestId('observabilityOnboardingBrowseAllIntegrationsTile')).getByRole(
        'button'
      );
    expect(tileButton()).toBeDisabled();

    resolveNavigation();
    await waitFor(() => expect(tileButton()).toBeEnabled());
  });
});
