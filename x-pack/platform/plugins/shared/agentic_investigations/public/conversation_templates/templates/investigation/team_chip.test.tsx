/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import {
  refreshServices,
  refreshTeams,
  registerTeamProvider,
} from '../../../investigations/team_provider';
import { OwnershipBadges } from './team_chip';

const renderBadges = (metadata: object) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <OwnershipBadges metadata={metadata} />
      </I18nProvider>
    </EuiProvider>
  );

const role = (team_id: string, name: string, kind: 'responsible' | 'affected') => ({
  team_id,
  name,
  role: kind,
  reason: kind === 'affected' ? 'impact' : 'person',
  set_by: 'person',
  set_at: '2026-01-01T00:00:00.000Z',
});

describe('OwnershipBadges', () => {
  const openObject = jest.fn();

  beforeEach(() => {
    openObject.mockClear();
    refreshTeams();
    refreshServices();
    registerTeamProvider({
      openObject,
      listTeams: async () => [
        { slug: 'opex-team', name: 'Opex Team' },
        { slug: 'infra', name: 'Infra', status: 'suggested' },
      ],
      listServices: async () => [
        { name: 'checkout', state: 'confirmed' },
        { name: 'cart', state: 'suggested' },
      ],
      setServiceOwner: async () => undefined,
      applyOwnership: async () => undefined,
    });
  });

  it('draws nothing without teams or services', () => {
    const { container } = renderBadges({});
    expect(container).toBeEmptyDOMElement();
  });

  it('shows one content-width badge per team, responsible first, without duplicates', async () => {
    renderBadges({
      team: 'opex-team',
      teams: ['opex-team'],
      removed_teams: ['gone'],
      team_roles: [
        role('gone', 'Gone', 'affected'),
        role('infra', 'infra', 'affected'),
        role('opex-team', 'opex-team', 'responsible'),
        role('opex-team', 'opex-team', 'affected'),
      ],
    });

    const badges = await screen.findAllByTestId('investigationCardTeam');
    expect(await screen.findByText('Opex Team')).toBeInTheDocument();
    expect(badges.map((badge) => badge.textContent)).toEqual(['Opex Team', 'Infra']);
    badges.forEach((badge) => {
      expect(badge.className).not.toMatch(/grow/i);
      expect(badge).not.toHaveStyle({ width: '100%' });
    });
    expect(screen.getByTestId('investigationCardBadges').children).toHaveLength(2);
  });

  it('draws a team dotted while it is only suggested, solid once known', async () => {
    renderBadges({
      team: 'opex-team',
      team_roles: [role('infra', 'infra', 'affected')],
    });

    await screen.findByText('Infra');
    const [known, suggested] = screen.getAllByTestId('investigationCardTeam');
    expect(known).toHaveAttribute('data-suggested', 'false');
    expect(suggested).toHaveAttribute('data-suggested', 'true');
  });

  it('marks a discovered team or service, and leaves known and confirmed ones plain', async () => {
    renderBadges({
      team: 'opex-team',
      team_roles: [role('infra', 'infra', 'affected')],
      services: ['checkout', 'cart'],
    });

    await screen.findByText('Infra');
    const [known, discovered] = screen.getAllByTestId('investigationCardTeam');
    expect(within(known).queryByTestId('investigationDiscoveredMark')).not.toBeInTheDocument();
    expect(within(discovered).getByTestId('investigationDiscoveredMark')).toBeInTheDocument();
    const [checkout, cart] = await screen.findAllByTestId('investigationCardService');
    expect(within(checkout).queryByTestId('investigationDiscoveredMark')).not.toBeInTheDocument();
    expect(within(cart).getByTestId('investigationDiscoveredMark')).toBeInTheDocument();

    fireEvent.mouseOver(discovered);
    expect(await screen.findByText('Discovered · not confirmed yet')).toBeInTheDocument();
  });

  it('draws suggested owners as dotted responsible badges', async () => {
    renderBadges({ suggested_owners: ['opex-team'], services: ['checkout'] });

    const badge = await screen.findByTestId('investigationCardTeam');
    expect(badge).toHaveAttribute('data-suggested', 'true');
  });

  it('shows a badge per impacted service, dotted when the service is only suggested', async () => {
    renderBadges({ impacted_services: ['checkout', 'cart'], services_set_by_person: true });

    const badges = await screen.findAllByTestId('investigationCardService');
    expect(badges.map((badge) => badge.textContent)).toEqual(['checkout', 'cart']);
    await screen.findByText('cart');
    expect(badges[0]).toHaveAttribute('data-suggested', 'false');
    expect(badges[1]).toHaveAttribute('data-suggested', 'true');
  });

  it('keeps causal services out, falling back to the combined list for the rest', async () => {
    renderBadges({
      services: ['checkout', 'payments'],
      causal_services: ['payments'],
    });

    const badges = await screen.findAllByTestId('investigationCardService');
    expect(badges.map((badge) => badge.textContent)).toEqual(['checkout']);
  });

  it('caps each kind at four and lists the rest in a +N tooltip', async () => {
    renderBadges({
      services: ['a', 'b', 'c', 'd', 'e', 'f'],
    });

    expect(await screen.findAllByTestId('investigationCardService')).toHaveLength(4);
    const overflow = screen.getByTestId('investigationCardServiceOverflow');
    expect(overflow).toHaveTextContent('+2');
    fireEvent.mouseOver(overflow);
    expect(await screen.findByText('e, f')).toBeInTheDocument();
  });

  it('opens the team or service through the provider, with its role and state on hover', async () => {
    renderBadges({
      team: 'opex-team',
      impacted_services: ['checkout'],
      services_set_by_person: true,
    });

    const team = await screen.findByTestId('investigationCardTeam');
    fireEvent.click(team);
    expect(openObject).toHaveBeenCalledWith({ kind: 'team', id: 'opex-team' });
    fireEvent.click(screen.getByTestId('investigationCardService'));
    expect(openObject).toHaveBeenCalledWith({ kind: 'service', id: 'checkout' });

    fireEvent.mouseOver(team);
    expect(await screen.findByText('Responsible · Confirmed')).toBeInTheDocument();
  });
});
