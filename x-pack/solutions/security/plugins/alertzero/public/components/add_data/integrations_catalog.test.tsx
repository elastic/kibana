/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { IntegrationsCatalog } from './integrations_catalog';
import { httpError, renderWithServices } from './add_data.mock';

describe('IntegrationsCatalog', () => {
  it('fetches the Fleet package catalog once with the public API version', async () => {
    const { get } = renderWithServices(<IntegrationsCatalog />);

    await screen.findByTestId('alertZeroAddDataCard-aws');
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('/api/fleet/epm/packages', {
      version: '2023-10-31',
      query: { prerelease: false },
    });
  });

  it('shows a skeleton while loading', () => {
    renderWithServices(<IntegrationsCatalog />, { get: jest.fn(() => new Promise(() => {})) });

    expect(screen.getByTestId('alertZeroAddDataLoading')).toBeInTheDocument();
    expect(screen.getByTestId('alertZeroAddDataSearch')).toBeDisabled();
  });

  it('groups packages into sections with their Fleet icons', async () => {
    renderWithServices(<IntegrationsCatalog />);

    const awsCard = await screen.findByTestId('alertZeroAddDataCard-aws');
    expect(screen.getByTestId('alertZeroAddDataSection-cloud')).toContainElement(awsCard);
    expect(screen.getByTestId('alertZeroAddDataSection-endpoint')).toHaveTextContent('CrowdStrike');
    expect(screen.getByTestId('alertZeroAddDataSection-identity')).toHaveTextContent('Okta');
    expect(screen.queryByTestId('alertZeroAddDataSection-network')).not.toBeInTheDocument();
    expect(awsCard.querySelector('img')?.getAttribute('src')).toMatch(
      /\/api\/fleet\/epm\/packages\/aws\/6\.0\.0\/img\/logo_aws\.svg$/
    );
    // Okta has no icon, so it falls back to its initials.
    expect(screen.getByTestId('alertZeroAddDataCard-okta').querySelector('img')).toBeNull();
  });

  it('filters sections by search and shows an empty message when nothing matches', async () => {
    renderWithServices(<IntegrationsCatalog />);
    await screen.findByTestId('alertZeroAddDataCard-aws');

    fireEvent.change(screen.getByTestId('alertZeroAddDataSearch'), {
      target: { value: 'falcon' },
    });

    expect(screen.getByTestId('alertZeroAddDataCard-crowdstrike')).toBeInTheDocument();
    expect(screen.queryByTestId('alertZeroAddDataCard-aws')).not.toBeInTheDocument();
    expect(screen.queryByTestId('alertZeroAddDataSection-cloud')).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId('alertZeroAddDataSearch'), {
      target: { value: 'no such integration' },
    });

    expect(screen.getByTestId('alertZeroAddDataEmpty')).toBeInTheDocument();
  });

  it('opens the integration page in Fleet when a card is clicked', async () => {
    const onNavigate = jest.fn();
    const { core } = renderWithServices(<IntegrationsCatalog onNavigate={onNavigate} />);

    const card = await screen.findByTestId('alertZeroAddDataCard-okta');
    fireEvent.click(card.querySelector('a') ?? card);

    expect(onNavigate).toHaveBeenCalled();
    expect(core.application.navigateToUrl).toHaveBeenCalledWith(
      '/app/integrations/detail/okta/overview'
    );
  });

  it('offers more integrations as tiles and a Browse all tile', async () => {
    const { core } = renderWithServices(<IntegrationsCatalog />);

    fireEvent.click(await screen.findByTestId('alertZeroAddDataMoreTile-1password'));
    expect(core.application.navigateToUrl).toHaveBeenCalledWith(
      '/app/integrations/detail/1password/overview'
    );

    fireEvent.click(screen.getByTestId('alertZeroAddDataBrowseAll'));
    expect(core.application.navigateToUrl).toHaveBeenCalledWith(
      '/app/integrations/browse/security'
    );
  });

  it('shows an error with a working Retry', async () => {
    const get = jest.fn().mockRejectedValueOnce(httpError(400)).mockResolvedValue({ items: [] });
    renderWithServices(<IntegrationsCatalog />, { get });

    expect(await screen.findByTestId('alertZeroAddDataError')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('alertZeroAddDataRetry'));

    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId('alertZeroAddDataEmpty')).toBeInTheDocument();
  });

  it('explains missing access without calling Fleet, and still offers Browse all', () => {
    const { get } = renderWithServices(<IntegrationsCatalog />, { canReadFleet: false });

    expect(screen.getByTestId('alertZeroAddDataNoAccess')).toBeInTheDocument();
    expect(screen.getByTestId('alertZeroAddDataBrowseAll')).toBeInTheDocument();
    expect(screen.queryByTestId('alertZeroAddDataSearch')).not.toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
  });

  it('treats a 403 from Fleet as missing access and hides Browse all without the app', async () => {
    renderWithServices(<IntegrationsCatalog />, {
      get: jest.fn().mockRejectedValue(httpError(403)),
      canBrowseIntegrations: false,
    });

    expect(await screen.findByTestId('alertZeroAddDataNoAccess')).toBeInTheDocument();
    expect(screen.queryByTestId('alertZeroAddDataBrowseAll')).not.toBeInTheDocument();
  });

  it('shows the endpoint panel under the catalog', async () => {
    renderWithServices(<IntegrationsCatalog />);

    expect(await screen.findByTestId('alertZeroAddDataConnect')).toBeInTheDocument();
  });
});
