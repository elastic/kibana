/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { useSetInvestigationTeam } from '../../../../investigations/hooks/use_investigations_api';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import { refreshTeams, registerTeamProvider } from '../../../../investigations/team_provider';
import { InvestigationTeamField } from './team_field';

jest.mock('../../../../investigations/hooks/use_investigation');
jest.mock('../../../../investigations/hooks/use_investigations_api');
jest.mock('../../../../investigations/hooks/use_can_manage_investigations');
jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({ services: { notifications: { toasts: { addDanger: jest.fn() } } } }),
}));

const mockUseInvestigation = useInvestigation as jest.Mock;
const mockUseSetTeam = useSetInvestigationTeam as jest.Mock;
const mockCanManage = useCanManageInvestigations as jest.Mock;

const renderField = () =>
  render(
    <EuiProvider>
      <I18nProvider>
        <QueryClientProvider client={new QueryClient()}>
          <InvestigationTeamField conversationId="c1" />
        </QueryClientProvider>
      </I18nProvider>
    </EuiProvider>
  );

describe('InvestigationTeamField', () => {
  const mutateAsync = jest.fn().mockResolvedValue({});
  const provider = {
    listTeams: jest.fn().mockResolvedValue([
      { slug: 'opex-team', name: 'Opex Team', services: ['autoops', 'analyzer'] },
      { slug: 'platform', name: 'Platform', services: [] },
    ]),
    setServiceOwner: jest.fn().mockResolvedValue(undefined),
    applyOwnership: jest.fn().mockResolvedValue(undefined),
  };

  const withMetadata = (metadata: Record<string, unknown>) =>
    mockUseInvestigation.mockReturnValue({ data: { metadata } });

  beforeEach(() => {
    jest.clearAllMocks();
    refreshTeams();
    registerTeamProvider(provider);
    mutateAsync.mockResolvedValue({});
    mockCanManage.mockReturnValue(true);
    mockUseSetTeam.mockReturnValue({ mutateAsync, isLoading: false });
    withMetadata({
      team: 'opex-team',
      team_status: 'suggested',
      team_source: 'autoops is owned by Opex Team (suggested from PagerDuty)',
      services: ['autoops'],
    });
  });

  it('shows the team by name with its status, and accepts a suggestion', async () => {
    renderField();

    expect(await screen.findByText('Opex Team')).toBeInTheDocument();
    expect(screen.getByText('Suggested')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('investigationTeamAccept'));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        investigationId: 'c1',
        body: { team: 'opex-team' },
      })
    );
  });

  it('changes the team for just this investigation', async () => {
    renderField();
    await screen.findByText('Opex Team');

    fireEvent.click(screen.getByTestId('investigationTeamChange'));
    fireEvent.change(await screen.findByTestId('investigationTeamSelect'), {
      target: { value: 'platform' },
    });
    fireEvent.click(screen.getByTestId('investigationTeamSave'));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        investigationId: 'c1',
        body: { team: 'platform' },
      })
    );
    expect(provider.setServiceOwner).not.toHaveBeenCalled();
  });

  it('changes the owner of the service when the choice is always', async () => {
    renderField();
    await screen.findByText('Opex Team');

    fireEvent.click(screen.getByTestId('investigationTeamChange'));
    fireEvent.change(await screen.findByTestId('investigationTeamSelect'), {
      target: { value: 'platform' },
    });
    fireEvent.click(screen.getByLabelText('Always: autoops is owned by Platform'));
    fireEvent.click(screen.getByTestId('investigationTeamSave'));

    await waitFor(() =>
      expect(provider.setServiceOwner).toHaveBeenCalledWith('autoops', 'platform')
    );
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('changes the owner of the service that gives the current team, not just the first one', async () => {
    withMetadata({
      team: 'opex-team',
      team_status: 'confirmed',
      services: ['checkout', 'autoops'],
    });
    renderField();
    await screen.findByText('Opex Team');

    fireEvent.click(screen.getByTestId('investigationTeamChange'));
    fireEvent.change(await screen.findByTestId('investigationTeamSelect'), {
      target: { value: 'platform' },
    });
    fireEvent.click(screen.getByLabelText('Always: autoops is owned by Platform'));
    fireEvent.click(screen.getByTestId('investigationTeamSave'));

    await waitFor(() =>
      expect(provider.setServiceOwner).toHaveBeenCalledWith('autoops', 'platform')
    );
  });

  it('lets a person pick another of the services', async () => {
    withMetadata({
      team: 'opex-team',
      team_status: 'confirmed',
      services: ['checkout', 'autoops'],
    });
    renderField();
    await screen.findByText('Opex Team');

    fireEvent.click(screen.getByTestId('investigationTeamChange'));
    fireEvent.change(await screen.findByTestId('investigationTeamSelect'), {
      target: { value: 'platform' },
    });
    fireEvent.click(screen.getByLabelText(/^Always:/));
    fireEvent.change(screen.getByTestId('investigationTeamServiceSelect'), {
      target: { value: 'checkout' },
    });
    fireEvent.click(screen.getByTestId('investigationTeamSave'));

    await waitFor(() =>
      expect(provider.setServiceOwner).toHaveBeenCalledWith('checkout', 'platform')
    );
  });

  it('offers a handover and hands over for this investigation only', async () => {
    withMetadata({
      team: 'opex-team',
      team_status: 'confirmed',
      handover_team: 'platform',
      services: ['autoops'],
    });
    renderField();

    expect(
      await screen.findByText(/The cause looks like it belongs to Platform/)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('investigationTeamHandoverAccept'));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        investigationId: 'c1',
        body: { team: 'platform' },
      })
    );
  });

  it('hands the team back to the ownership records after a person chose one', async () => {
    withMetadata({
      team: 'platform',
      team_status: 'confirmed',
      team_set_by_person: true,
      services: ['autoops'],
    });
    renderField();
    await screen.findByText('Platform');

    fireEvent.click(screen.getByTestId('investigationTeamReset'));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        investigationId: 'c1',
        body: { team: null, automatic: true },
      })
    );
    expect(provider.applyOwnership).toHaveBeenCalledWith(['autoops']);
  });

  it('is read-only without the manage privilege', async () => {
    mockCanManage.mockReturnValue(false);
    renderField();

    expect(await screen.findByText('Opex Team')).toBeInTheDocument();
    expect(screen.queryByTestId('investigationTeamChange')).not.toBeInTheDocument();
    expect(screen.queryByTestId('investigationTeamAccept')).not.toBeInTheDocument();
  });
});
