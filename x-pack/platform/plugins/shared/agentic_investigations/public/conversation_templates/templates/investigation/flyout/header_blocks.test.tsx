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
  InvestigationOwnershipRow,
  InvestigationServicesBlock,
  InvestigationTeamsBlock,
} from './header_blocks';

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

  it('shows each team as a plain chip with a link and a remove cross, no state marks', async () => {
    wrap(<InvestigationTeamsBlock conversationId="c1" />);
    await screen.findByText('Cloud');

    expect(screen.getByRole('link', { name: 'Cloud' })).toHaveAttribute('href', '/wiki?team=cloud');
    expect(screen.getByLabelText('Remove team SRE')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Accept|Add team Cloud|Dismiss/)).not.toBeInTheDocument();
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

  it('truncates a long team name with the full name as its title, cross at the end', async () => {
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

    expect(within(chip).getByTitle(long)).toHaveTextContent(long);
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

describe('InvestigationOwnershipRow', () => {
  it('lays Teams and Impacted services out as two equal columns that stack when narrow', () => {
    mockUseInvestigation.mockReturnValue({ data: { metadata: { services: ['agentless'] } } });
    wrap(<InvestigationOwnershipRow conversationId="c1" />);

    const grid = screen.getByTestId('investigationOwnershipGrid');
    expect(grid.children).toHaveLength(2);
    expect(screen.getByTestId('investigationOwnershipTeams')).toHaveTextContent('Teams');
    expect(screen.getByTestId('investigationOwnershipServices')).toHaveTextContent(
      'Impacted services'
    );
    const rules = Array.from(document.styleSheets)
      .flatMap((sheet) => Array.from(sheet.cssRules))
      .map((rule) => rule.cssText)
      .concat(
        Array.from(document.querySelectorAll('style')).map((style) => style.textContent ?? '')
      )
      .filter((text) => text.includes(grid.className))
      .join('\n');
    expect(rules).toContain('repeat(2,minmax(0,1fr))');
    expect(rules).toMatch(
      /@container investigationOwnership \(width ?< ?480px\)\{[^}]*grid-template-columns:minmax\(0,1fr\)/
    );
  });
});

describe('InvestigationServicesBlock', () => {
  it('shows each service as a plain link with no state mark', () => {
    registerTeamProvider({
      listTeams: async () => [],
      setServiceOwner: jest.fn(),
      applyOwnership: jest.fn(),
      getServiceUrl: (service) => `/wiki?service=${service}`,
    });
    mockUseInvestigation.mockReturnValue({
      data: { metadata: { services: ['agentless', 'cloudbeat'] } },
    });
    wrap(<InvestigationServicesBlock conversationId="c1" />);

    expect(screen.getByRole('link', { name: 'agentless' })).toHaveAttribute(
      'href',
      '/wiki?service=agentless'
    );
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('uses the same chip as teams, and the empty state', () => {
    mockUseInvestigation.mockReturnValue({ data: { metadata: { services: ['agentless'] } } });
    const { unmount } = wrap(<InvestigationServicesBlock conversationId="c1" />);
    const chip = screen.getByTestId('investigationService-agentless');
    expect(within(chip).getByTitle('agentless')).toBeInTheDocument();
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
