/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { ServiceOwnerPanel, TeamOwnershipPanel } from './ownership_panel';
import { useOwnershipActions, useTeams } from '../../../data/ownership/use_ownership';

jest.mock('../../../data/ownership/use_ownership');
jest.mock('../../../components/ui/ownership_evidence', () => ({
  SuggestedBadge: () => <span>Suggested</span>,
}));
jest.mock('../../../components/ui/team_link', () => ({
  TeamLink: ({ name, slug }: { name?: string; slug: string }) => <span>{name ?? slug}</span>,
}));
jest.mock('../../../components/ui/service_link', () => ({
  ServiceLink: ({ service }: { service: string }) => <span>{service}</span>,
}));

const mutate = (name: string) => {
  const fn = jest.fn();
  (mutate as unknown as Record<string, jest.Mock>)[name] = fn;
  return { mutate: fn, mutateAsync: fn, isLoading: false };
};

const team: Team = {
  slug: 'opex-team',
  name: 'Opex Team',
  status: 'suggested',
  source: 'PagerDuty',
  aliases: ['PagerDuty: Opex Team'],
  reached_via: 'Opex escalation',
  services: [
    { name: 'autoops', status: 'suggested', source: 'PagerDuty' },
    { name: 'analyzer', status: 'confirmed', source: 'person' },
  ],
  history: [{ at: '2026-12-07T10:00:00Z', by: 'Ana', change: 'created the team' }],
};

const render_ = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <I18nProvider>{ui}</I18nProvider>
    </EuiProvider>
  );

beforeEach(() => {
  (useTeams as jest.Mock).mockReturnValue({ data: { teams: [team] } });
  (useOwnershipActions as jest.Mock).mockReturnValue({
    updateTeam: mutate('updateTeam'),
    setServiceOwner: mutate('setServiceOwner'),
    confirmService: mutate('confirmService'),
    removeService: mutate('removeService'),
  });
});

describe('TeamOwnershipPanel', () => {
  it('shows the status, the services with their own status, and where the team is reached', () => {
    render_(<TeamOwnershipPanel team={team} canManage />);

    expect(screen.getByTestId('nightshiftTeamOwnershipPanel')).toHaveTextContent('Suggested');
    expect(screen.getByText('from PagerDuty')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftTeamService-autoops')).toHaveTextContent('Suggested');
    expect(screen.getByTestId('nightshiftTeamService-analyzer')).toHaveTextContent('Confirmed');
    expect(screen.getByText(/Opex escalation/)).toBeInTheDocument();
  });

  it('confirms the team, and confirms and removes a service', () => {
    render_(<TeamOwnershipPanel team={team} canManage />);

    fireEvent.click(screen.getByTestId('nightshiftTeamConfirm'));
    fireEvent.click(screen.getByLabelText('Confirm autoops'));
    fireEvent.click(screen.getByLabelText('Remove analyzer'));

    const actions = mutate as unknown as Record<string, jest.Mock>;
    expect(actions.updateTeam).toHaveBeenCalledWith({
      slug: 'opex-team',
      body: { status: 'confirmed' },
    });
    expect(actions.confirmService).toHaveBeenCalledWith({ team: 'opex-team', service: 'autoops' });
    expect(actions.removeService).toHaveBeenCalledWith({ team: 'opex-team', service: 'analyzer' });
  });

  it('is read-only without the manage privilege', () => {
    render_(<TeamOwnershipPanel team={team} canManage={false} />);

    expect(screen.queryByTestId('nightshiftTeamConfirm')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftTeamAddService')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Remove analyzer')).not.toBeInTheDocument();
  });
});

describe('ServiceOwnerPanel', () => {
  it('shows the owner and confirms it', () => {
    render_(<ServiceOwnerPanel service="AutoOps" canManage />);

    expect(screen.getByTestId('nightshiftServiceOwnerPanel')).toHaveTextContent('Opex Team');
    fireEvent.click(screen.getByTestId('nightshiftServiceOwnerConfirm'));
    expect((mutate as unknown as Record<string, jest.Mock>).confirmService).toHaveBeenCalledWith({
      team: 'opex-team',
      service: 'AutoOps',
    });
  });

  it('says there is no owner for a service nobody owns', () => {
    render_(<ServiceOwnerPanel service="mystery" canManage />);

    expect(screen.getByText('No owner yet')).toBeInTheDocument();
  });
});
