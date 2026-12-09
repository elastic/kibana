/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { useSetInvestigationTeam } from '../../../../investigations/hooks/use_investigations_api';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import { registerTeamProvider, refreshTeams } from '../../../../investigations/team_provider';
import {
  InvestigationOwnershipMeta,
  InvestigationServicesBlock,
  InvestigationTeamsBlock,
} from './header_blocks';

jest.mock('../../../../investigations/hooks/use_investigation');
jest.mock('../../../../investigations/hooks/use_investigations_api');
jest.mock('../../../../investigations/hooks/use_can_manage_investigations');
const mockNavigateToUrl = jest.fn();
jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({
    services: {
      notifications: { toasts: { addDanger: jest.fn() } },
      application: { navigateToUrl: (url: string) => mockNavigateToUrl(url) },
    },
  }),
}));

const mockUseInvestigation = useInvestigation as jest.Mock;
const mockUseSetTeam = useSetInvestigationTeam as jest.Mock;
const mockCanManage = useCanManageInvestigations as jest.Mock;

const wrap = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
      </I18nProvider>
    </EuiProvider>
  );

describe('InvestigationTeamsBlock', () => {
  const mutateAsync = jest.fn().mockResolvedValue({});

  beforeEach(() => {
    jest.clearAllMocks();
    refreshTeams();
    registerTeamProvider({
      listTeams: async () => [
        { slug: 'cloud', name: 'Cloud' },
        { slug: 'sre', name: 'SRE' },
      ],
      setServiceOwner: jest.fn(),
      applyOwnership: jest.fn(),
      getTeamUrl: (team) => `/wiki?team=${team}`,
    });
    mockCanManage.mockReturnValue(true);
    mockUseSetTeam.mockReturnValue({ mutateAsync });
    mockUseInvestigation.mockReturnValue({
      data: {
        metadata: {
          team: 'cloud',
          teams: ['cloud', 'sre'],
          team_status: 'confirmed',
          services: ['shipping'],
        },
      },
    });
  });

  it('shows each team as a plain button chip, with a remove cross and no link', async () => {
    wrap(<InvestigationTeamsBlock conversationId="c1" />);
    await screen.findByText('Cloud');

    expect(screen.getByRole('button', { name: 'Open team Cloud' })).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Remove team SRE')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Accept|Add team Cloud|Dismiss/)).not.toBeInTheDocument();
  });

  it('opens the team through the provider without leaving the page', async () => {
    const openObject = jest.fn();
    registerTeamProvider({
      listTeams: async () => [{ slug: 'cloud', name: 'Cloud' }],
      setServiceOwner: jest.fn(),
      applyOwnership: jest.fn(),
      openObject,
      getTeamUrl: (team) => `/wiki?team=${team}`,
    });
    wrap(<InvestigationTeamsBlock conversationId="c1" />);
    await screen.findByText('Cloud');

    fireEvent.click(screen.getByRole('button', { name: 'Open team Cloud' }));

    expect(openObject).toHaveBeenCalledWith({ kind: 'team', id: 'cloud' });
    expect(mockNavigateToUrl).not.toHaveBeenCalled();
  });

  it('falls back to the team page when no flyout opener is registered', async () => {
    wrap(<InvestigationTeamsBlock conversationId="c1" />);
    await screen.findByText('Cloud');

    fireEvent.click(screen.getByRole('button', { name: 'Open team Cloud' }));

    expect(mockNavigateToUrl).toHaveBeenCalledWith('/wiki?team=cloud');
  });

  it('folds teams after the first three behind a count', async () => {
    mockUseInvestigation.mockReturnValue({
      data: { metadata: { teams: ['a', 'b', 'c', 'd', 'e'] } },
    });
    wrap(<InvestigationTeamsBlock conversationId="c1" />);

    expect(await screen.findByTestId('investigationTeam-c')).toBeInTheDocument();
    expect(screen.queryByTestId('investigationTeam-d')).not.toBeInTheDocument();
    expect(screen.getByTestId('investigationTeamsMore')).toHaveTextContent('+2');
  });

  it('removes a team and remembers it so it is not added back', async () => {
    wrap(<InvestigationTeamsBlock conversationId="c1" />);
    await screen.findByText('SRE');

    fireEvent.click(screen.getByLabelText('Remove team SRE'));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        investigationId: 'c1',
        body: { team: 'cloud', teams: ['cloud'], removed_teams: ['sre'] },
      })
    );
  });

  it('does not show a team a person removed', async () => {
    mockUseInvestigation.mockReturnValue({
      data: { metadata: { team: 'cloud', teams: ['cloud', 'sre'], removed_teams: ['sre'] } },
    });
    wrap(<InvestigationTeamsBlock conversationId="c1" />);
    await screen.findByText('Cloud');

    expect(screen.queryByText('SRE')).not.toBeInTheDocument();
  });

  it('shows a long team name in the chip, with the full name as its accessible label', async () => {
    const long = 'Obs - Streams - Managed Inputs';
    registerTeamProvider({
      listTeams: async () => [{ slug: 'long', name: long }],
      setServiceOwner: jest.fn(),
      applyOwnership: jest.fn(),
    });
    mockUseInvestigation.mockReturnValue({
      data: { metadata: { team: 'long' } },
    });
    wrap(<InvestigationTeamsBlock conversationId="c1" />);
    const chip = await screen.findByTestId('investigationTeam-long');

    expect(within(chip).getByTestId('investigationChipName')).toHaveTextContent(long);
    expect(within(chip).getByRole('button', { name: `Open team ${long}` })).toBeInTheDocument();
    expect(chip.lastElementChild).toBe(screen.getByLabelText(`Remove team ${long}`));
  });

  it('puts the add button inline after the chips', async () => {
    wrap(<InvestigationTeamsBlock conversationId="c1" />);
    await screen.findByText('SRE');

    const row = screen.getByTestId('investigationTeamsBlock');
    expect(row.lastElementChild).toContainElement(screen.getByTestId('investigationTeamsAdd'));
  });

  it('says there is no team yet, beside the add button', async () => {
    mockUseInvestigation.mockReturnValue({ data: { metadata: {} } });
    wrap(<InvestigationTeamsBlock conversationId="c1" />);

    expect(await screen.findByText('No team yet')).toBeInTheDocument();
    expect(screen.getByTestId('investigationTeamsAdd')).toBeInTheDocument();
  });
});

describe('InvestigationOwnershipMeta', () => {
  it('shows Teams and Services as one compact row of chips', () => {
    mockUseInvestigation.mockReturnValue({ data: { metadata: { services: ['agentless'] } } });
    wrap(<InvestigationOwnershipMeta conversationId="c1" />);

    const row = screen.getByTestId('investigationOwnershipMeta');
    expect(row.children).toHaveLength(2);
    expect(screen.getByTestId('investigationOwnershipTeams')).toHaveTextContent('Teams');
    expect(screen.getByTestId('investigationOwnershipServices')).toHaveTextContent('Services');
    expect(screen.getByTestId('investigationService-agentless')).toBeInTheDocument();
    expect(screen.queryByText('Impacted services')).not.toBeInTheDocument();
  });
});

describe('InvestigationServicesBlock', () => {
  it('opens a service through the provider, or falls back to its page', () => {
    const openObject = jest.fn();
    registerTeamProvider({
      listTeams: async () => [],
      setServiceOwner: jest.fn(),
      applyOwnership: jest.fn(),
      openObject,
      getServiceUrl: (service) => `/wiki?service=${service}`,
    });
    mockUseInvestigation.mockReturnValue({
      data: { metadata: { services: ['agentless', 'cloudbeat'] } },
    });
    const { unmount } = wrap(<InvestigationServicesBlock conversationId="c1" />);

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open service agentless' }));
    expect(openObject).toHaveBeenCalledWith({ kind: 'service', id: 'agentless' });
    unmount();

    registerTeamProvider({
      listTeams: async () => [],
      setServiceOwner: jest.fn(),
      applyOwnership: jest.fn(),
      getServiceUrl: (service) => `/wiki?service=${service}`,
    });
    wrap(<InvestigationServicesBlock conversationId="c1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open service cloudbeat' }));
    expect(mockNavigateToUrl).toHaveBeenCalledWith('/wiki?service=cloudbeat');
  });

  it('uses the same chip as teams, and the empty state', () => {
    mockUseInvestigation.mockReturnValue({ data: { metadata: { services: ['agentless'] } } });
    const { unmount } = wrap(<InvestigationServicesBlock conversationId="c1" />);
    const chip = screen.getByTestId('investigationService-agentless');
    expect(within(chip).getByTestId('investigationChipName')).toHaveTextContent('agentless');
    unmount();

    mockUseInvestigation.mockReturnValue({ data: { metadata: { services: [] } } });
    wrap(<InvestigationServicesBlock conversationId="c1" />);
    expect(screen.getByText('No services found')).toBeInTheDocument();
  });

  it('shows the first services and folds the rest behind a count', () => {
    mockUseInvestigation.mockReturnValue({
      data: { metadata: { services: ['checkout', 'shipping', 'cart', 'email', 'ad'] } },
    });

    wrap(<InvestigationServicesBlock conversationId="c1" />);

    expect(screen.getByTestId('investigationService-checkout')).toBeInTheDocument();
    expect(screen.queryByTestId('investigationService-email')).not.toBeInTheDocument();
    expect(screen.getByTestId('investigationServicesMore')).toHaveTextContent('+2');
  });
});
