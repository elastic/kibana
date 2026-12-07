/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { useSetInvestigationTeam } from '../../../../investigations/hooks/use_investigations_api';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import { registerTeamProvider, refreshTeams } from '../../../../investigations/team_provider';
import { InvestigationServicesBlock, InvestigationTeamsBlock, splitTeams } from './header_blocks';

jest.mock('../../../../investigations/hooks/use_investigation');
jest.mock('../../../../investigations/hooks/use_investigations_api');
jest.mock('../../../../investigations/hooks/use_can_manage_investigations');
jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({ services: { notifications: { toasts: { addDanger: jest.fn() } } } }),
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

describe('splitTeams', () => {
  it('treats an automatic suggested main team as a suggestion', () => {
    expect(
      splitTeams({
        status: 'open',
        team: 'cloud',
        team_status: 'suggested',
        team_suggestions: ['sre', 'ops'],
        removed_teams: ['ops'],
      })
    ).toEqual({ added: [], suggested: ['cloud', 'sre'] });
  });

  it('lists the main team and the other added teams as added', () => {
    expect(
      splitTeams({
        status: 'open',
        team: 'cloud',
        team_status: 'confirmed',
        team_set_by_person: true,
        teams: ['cloud', 'sre'],
        team_suggestions: ['sre', 'ops'],
      })
    ).toEqual({ added: ['cloud', 'sre'], suggested: ['ops'] });
  });
});

describe('InvestigationTeamsBlock', () => {
  const mutateAsync = jest.fn().mockResolvedValue({});

  beforeEach(() => {
    jest.clearAllMocks();
    refreshTeams();
    registerTeamProvider({
      listTeams: async () => [
        {
          slug: 'cloud',
          name: 'Cloud',
          owned: [{ name: 'shipping', status: 'suggested', source: 'PagerDuty' }],
        },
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
          team_status: 'suggested',
          services: ['shipping'],
          team_suggestions: ['sre'],
        },
      },
    });
  });

  it('adds a suggested team with a click, keeping the others suggested', async () => {
    wrap(<InvestigationTeamsBlock conversationId="c1" />);
    await screen.findByText('Cloud');

    fireEvent.click(screen.getByLabelText('Add team Cloud'));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        investigationId: 'c1',
        body: { team: 'cloud', teams: ['cloud'], removed_teams: [] },
      })
    );
  });

  it('dismisses a suggested team so it is not suggested again', async () => {
    wrap(<InvestigationTeamsBlock conversationId="c1" />);
    await screen.findByText('SRE');

    fireEvent.click(screen.getByLabelText('Dismiss suggested team SRE'));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        investigationId: 'c1',
        body: { team: null, teams: [], removed_teams: ['sre'] },
      })
    );
  });

  it('shows the evidence for a suggestion on hover', async () => {
    jest.useFakeTimers();
    wrap(<InvestigationTeamsBlock conversationId="c1" />);
    await act(async () => {
      await jest.runOnlyPendingTimersAsync();
    });

    fireEvent.mouseEnter(screen.getByTestId('investigationSuggestedTeam-cloud').parentElement!);

    expect(screen.getByText('Why Cloud?')).toBeInTheDocument();
    expect(screen.getByText('Owns shipping, suggested from PagerDuty')).toBeInTheDocument();
    jest.useRealTimers();
  });
});

describe('InvestigationServicesBlock', () => {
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
