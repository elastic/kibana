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
import type { InvestigationRoutingView } from '../../../../../common';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import {
  registerTeamProvider,
  refreshTeams,
  type TeamProvider,
} from '../../../../investigations/team_provider';
import { InvestigationOwnershipMeta } from './header_blocks';
import {
  InvestigationAffectedBlock,
  InvestigationResponsibleBlock,
  WhoIsInvolved,
} from './responsible_blocks';

jest.mock('../../../../investigations/hooks/use_investigation');
jest.mock('../../../../investigations/hooks/use_investigations_api', () => ({
  useSetInvestigationTeam: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock('../../../../investigations/hooks/use_can_manage_investigations');
jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({
    services: {
      notifications: { toasts: { addDanger: jest.fn() } },
      application: { navigateToUrl: jest.fn() },
    },
  }),
}));

const role = (overrides: Partial<InvestigationRoutingView['responsible'][number]>) => ({
  team_id: 'billing',
  name: 'Platform Billing',
  role: 'responsible' as const,
  reason: 'alerted_on' as const,
  set_by: 'rule' as const,
  set_at: '2026-12-09T10:00:00.000Z',
  service: 'frontend',
  ...overrides,
});

const view = (overrides: Partial<InvestigationRoutingView>): InvestigationRoutingView => ({
  state: 'routed',
  service: 'frontend',
  responsible: [],
  affected: [],
  suggested: [],
  ...overrides,
});

const provider = (extra: Partial<TeamProvider> = {}): TeamProvider => ({
  listTeams: async () => [
    { slug: 'billing', name: 'Platform Billing', status: 'accepted' },
    { slug: 'web', name: 'Web', status: 'suggested' },
  ],
  setServiceOwner: jest.fn(),
  applyOwnership: jest.fn(),
  setResponsible: jest.fn().mockResolvedValue(undefined),
  decideHandover: jest.fn().mockResolvedValue(undefined),
  addService: jest.fn().mockResolvedValue(undefined),
  askAgent: jest.fn(),
  openObject: jest.fn(),
  ...extra,
});

const wrap = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
      </I18nProvider>
    </EuiProvider>
  );

beforeEach(() => {
  jest.clearAllMocks();
  refreshTeams();
  (useCanManageInvestigations as jest.Mock).mockReturnValue(true);
  (useInvestigation as jest.Mock).mockReturnValue({ data: { metadata: {} } });
});

describe('Responsible row', () => {
  it('routed: a solid chip and the muted reason with who confirmed the owner', () => {
    registerTeamProvider(provider());
    wrap(
      <InvestigationResponsibleBlock
        conversationId="c1"
        routing={view({ responsible: [role({ confirmed_by: 'Roshan' })] })}
      />
    );

    expect(screen.getByTestId('investigationResponsible-billing')).toHaveTextContent(
      'Platform Billing'
    );
    expect(screen.getByTestId('investigationResponsibleReason')).toHaveTextContent(
      'owns frontend · alerted on · confirmed by Roshan'
    );
  });

  it('owner not confirmed: a dashed "Name?" chip, who says so, and Confirm owner accepts the link', async () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(
      <InvestigationResponsibleBlock
        conversationId="c1"
        routing={view({
          state: 'owner_not_confirmed',
          suggested: [{ team: 'billing', name: 'Platform Billing', source: 'PagerDuty' }],
        })}
      />
    );

    expect(screen.getByText('Platform Billing?')).toBeInTheDocument();
    expect(screen.getByTestId('investigationResponsibleSuggestedBy')).toHaveTextContent(
      'PagerDuty says it owns frontend'
    );
    expect(screen.getByTestId('investigationResponsibleChoose')).toHaveTextContent(
      'Choose another team'
    );
    fireEvent.click(screen.getByTestId('investigationResponsibleConfirm'));

    await waitFor(() =>
      expect(teams.setResponsible).toHaveBeenCalledWith('c1', {
        team: 'billing',
        service: 'frontend',
        confirmLink: true,
      })
    );
  });

  it('several suggested owners: one confirm per team', async () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(
      <InvestigationResponsibleBlock
        conversationId="c1"
        routing={view({
          state: 'several_suggested',
          suggested: [
            { team: 'billing', name: 'Platform Billing' },
            { team: 'web', name: 'Web' },
          ],
        })}
      />
    );

    fireEvent.click(screen.getByTestId('investigationResponsiblePick-web'));
    await waitFor(() =>
      expect(teams.setResponsible).toHaveBeenCalledWith('c1', {
        team: 'web',
        service: 'frontend',
        confirmLink: true,
      })
    );
  });

  it('no owner: Set owner opens a picker with Active and Suggested, and the agent can help', async () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(
      <InvestigationResponsibleBlock conversationId="c1" routing={view({ state: 'no_owner' })} />
    );

    expect(screen.getByTestId('investigationResponsibleNoOwner')).toHaveTextContent(
      'frontend has no owner'
    );
    fireEvent.click(screen.getByTestId('investigationResponsibleAskAgent'));
    expect(teams.askAgent).toHaveBeenCalledWith('Help me find the owner of frontend');

    fireEvent.click(screen.getByTestId('investigationResponsibleSetOwner'));
    expect(await screen.findByText('Active')).toBeInTheDocument();
    expect(screen.getByText('Suggested')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: 'Platform Billing' }));
    await waitFor(() =>
      expect(teams.setResponsible).toHaveBeenCalledWith('c1', {
        team: 'billing',
        service: 'frontend',
        confirmLink: true,
      })
    );
  });

  it('not recorded: says so and Add it records the service', async () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(
      <InvestigationResponsibleBlock
        conversationId="c1"
        routing={view({ state: 'not_recorded' })}
      />
    );

    expect(screen.getByTestId('investigationResponsibleNotRecorded')).toHaveTextContent(
      "frontend isn't a known service"
    );
    fireEvent.click(screen.getByTestId('investigationResponsibleAddService'));
    await waitFor(() => expect(teams.addService).toHaveBeenCalledWith('frontend'));
  });

  it('fallback: the fallback team and the line with Set owner', () => {
    registerTeamProvider(provider());
    wrap(
      <InvestigationResponsibleBlock
        conversationId="c1"
        routing={view({
          state: 'fallback',
          fallback: { team: 'sre', name: 'SRE' },
          responsible: [role({ team_id: 'sre', name: 'SRE', reason: 'fallback' })],
        })}
      />
    );

    expect(screen.getByTestId('investigationResponsibleFallback')).toHaveTextContent(
      'Routed to fallback: SRE · frontend has no confirmed owner'
    );
    expect(screen.getByTestId('investigationResponsibleFallbackSetOwner')).toBeInTheDocument();
  });

  it('offers the hand-off with accept and decline, never on its own', async () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(
      <InvestigationResponsibleBlock
        conversationId="c1"
        routing={view({
          responsible: [role({})],
          handover: { team: 'db', name: 'Databases', service: 'postgres' },
        })}
      />
    );

    expect(screen.getByTestId('investigationHandover')).toHaveTextContent(
      'Cause looks like postgres, owned by Databases. Make Databases responsible?'
    );
    expect(teams.decideHandover).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('investigationHandoverAccept'));
    await waitFor(() => expect(teams.decideHandover).toHaveBeenCalledWith('c1', true));
  });

  it('shows no actions to someone who cannot manage investigations', () => {
    (useCanManageInvestigations as jest.Mock).mockReturnValue(false);
    registerTeamProvider(provider());
    wrap(
      <InvestigationResponsibleBlock
        conversationId="c1"
        routing={view({
          state: 'owner_not_confirmed',
          suggested: [{ team: 'billing', name: 'Platform Billing' }],
        })}
      />
    );

    expect(screen.queryByTestId('investigationResponsibleConfirm')).not.toBeInTheDocument();
  });
});

describe('Affected row', () => {
  it('shows small chips with why on hover, and no actions', async () => {
    registerTeamProvider(provider());
    wrap(
      <InvestigationAffectedBlock
        routing={view({
          affected: [
            role({
              team_id: 'payments',
              name: 'Payments',
              role: 'affected',
              reason: 'impact',
              service: 'checkout-api',
            }),
          ],
        })}
      />
    );

    const chip = screen.getByTestId('investigationAffected-payments');
    expect(chip).toHaveTextContent('Payments');
    expect(screen.queryByRole('button', { name: /Remove|Confirm/ })).not.toBeInTheDocument();
    fireEvent.mouseOver(screen.getByText('Payments'));
    expect(
      await screen.findByText(
        "Owns checkout-api, impacted by frontend · from the investigation's findings"
      )
    ).toBeInTheDocument();
  });
});

describe('Header meta', () => {
  it('shows Responsible and Affected (FYI) when the provider knows routing', async () => {
    registerTeamProvider(
      provider({
        getRouting: async () =>
          view({
            responsible: [role({})],
            affected: [
              role({ team_id: 'payments', name: 'Payments', role: 'affected', reason: 'impact' }),
            ],
          }),
      })
    );
    wrap(<InvestigationOwnershipMeta conversationId="c1" />);

    expect(await screen.findByText('Responsible')).toBeInTheDocument();
    expect(screen.getByText('Affected (FYI)')).toBeInTheDocument();
    expect(screen.queryByText('Teams')).not.toBeInTheDocument();
  });
});

describe("Who's involved", () => {
  it('says who is responsible and affected in plain sentences, with links that open flyouts', async () => {
    const teams = provider({
      getRouting: async () =>
        view({
          responsible: [role({})],
          affected: [
            role({
              team_id: 'payments',
              name: 'Payments',
              role: 'affected',
              reason: 'impact',
              service: 'checkout-api',
            }),
          ],
        }),
    });
    registerTeamProvider(teams);
    wrap(<WhoIsInvolved conversationId="c1" />);

    const responsible = await screen.findByTestId('whoResponsibleLine');
    expect(responsible).toHaveTextContent(
      'Platform Billing is responsible because the alert fired on frontend, which they own.'
    );
    expect(screen.getByTestId('whoAffectedLine')).toHaveTextContent(
      "Payments is affected because checkout-api was impacted (from the investigation's findings)."
    );
    fireEvent.click(screen.getByTestId('whoService-frontend'));
    expect(teams.openObject).toHaveBeenCalledWith({ kind: 'service', id: 'frontend' });
  });

  it('says nobody is responsible yet when the owner is not confirmed', async () => {
    registerTeamProvider(provider({ getRouting: async () => view({ state: 'no_owner' }) }));
    wrap(<WhoIsInvolved conversationId="c1" />);

    expect(await screen.findByTestId('whoResponsibleLine')).toHaveTextContent(
      'Nobody is responsible yet: nobody has confirmed an owner of frontend.'
    );
  });
});
