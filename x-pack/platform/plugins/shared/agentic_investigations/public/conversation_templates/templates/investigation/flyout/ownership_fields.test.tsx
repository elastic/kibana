/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { Conversation } from '@kbn/agent-builder-common';
import { serializeTeamRoles, type InvestigationTeamRole } from '../../../../../common';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import {
  registerTeamProvider,
  refreshTeams,
  type TeamProvider,
} from '../../../../investigations/team_provider';
import {
  AffectedField,
  HandoverCallout,
  ResponsibleField,
  ServicesField,
  useOwnershipHeaderBlocks,
} from './ownership_fields';
import { resetPendingOwnership } from './use_ownership';

jest.mock('../../../../investigations/hooks/use_investigation');
jest.mock('../../../../investigations/hooks/use_can_manage_investigations');
const addDanger = jest.fn();
jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({
    services: {
      notifications: { toasts: { addDanger } },
      application: { navigateToUrl: jest.fn() },
    },
  }),
}));

const role = (overrides: Partial<InvestigationTeamRole>): InvestigationTeamRole => ({
  team_id: 'kibana',
  name: 'Kibana',
  role: 'responsible',
  reason: 'alerted_on',
  set_by: 'rule',
  set_at: '2026-12-09T10:00:00.000Z',
  service: 'kibana',
  ...overrides,
});

const provider = (extra: Partial<TeamProvider> = {}): TeamProvider => ({
  listTeams: jest.fn(async () => [
    { slug: 'kibana', name: 'Kibana', status: 'accepted' as const },
    { slug: 'billing', name: 'Platform Billing', status: 'accepted' as const },
    { slug: 'web', name: 'Web', status: 'suggested' as const },
  ]),
  setServiceOwner: jest.fn(),
  applyOwnership: jest.fn(),
  getRouting: jest.fn(),
  setResponsible: jest.fn().mockResolvedValue(undefined),
  setAffected: jest.fn().mockResolvedValue(undefined),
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

const routed = {
  team: 'kibana',
  teams: ['kibana'],
  routing: 'routed',
  services: ['kibana', 'elasticsearch'],
  team_roles: serializeTeamRoles([role({})]),
};

const field = (Field: React.FC<any>, conversationMetadata: Record<string, unknown>) => (
  <Field conversationId="c1" conversationMetadata={conversationMetadata} />
);

beforeEach(() => {
  jest.clearAllMocks();
  refreshTeams();
  resetPendingOwnership();
  (useCanManageInvestigations as jest.Mock).mockReturnValue(true);
  (useInvestigation as jest.Mock).mockReturnValue({ data: undefined });
});

describe('header blocks: instant, one layout', () => {
  it('render from the conversation on the first render, with no request', () => {
    const teams = provider();
    registerTeamProvider(teams);
    const Blocks = () => {
      const blocks = useOwnershipHeaderBlocks({
        conversation: { id: 'c1', metadata: routed } as unknown as Conversation,
      });
      return (
        <>
          {blocks.map(({ id, title, value }) => (
            <div key={id} data-test-subj={`block-${id}`}>
              {title}
              {value}
            </div>
          ))}
        </>
      );
    };
    wrap(<Blocks />);

    // Synchronously there, before anything resolves.
    expect(screen.getByTestId('block-responsible')).toHaveTextContent('Responsible');
    expect(screen.getByTestId('investigationResponsibleBadge')).toHaveTextContent('Kibana');
    expect(screen.getByTestId('block-affected')).toHaveTextContent('AffectedNone');
    expect(screen.getByTestId('investigationService-kibana')).toBeInTheDocument();
    expect(teams.getRouting).not.toHaveBeenCalled();
    expect(teams.listTeams).not.toHaveBeenCalled();
    // No reason icon beside the values; the reason is in the menu.
    expect(screen.queryByTestId('investigationResponsibleWhy')).not.toBeInTheDocument();
  });

  it('gives each label a plain help text for the question icon after it', () => {
    registerTeamProvider(provider());
    let blocks: Array<{ id: string; title: string; titleTooltip?: string }> = [];
    const Probe = () => {
      blocks = useOwnershipHeaderBlocks({
        conversation: { id: 'c1', metadata: routed } as unknown as Conversation,
      });
      return null;
    };
    wrap(<Probe />);
    expect(blocks.map(({ title, titleTooltip }) => [title, titleTooltip])).toEqual([
      ['Responsible', 'The team that takes action to remediate this investigation.'],
      ['Affected', 'Teams whose services are impacted. They are informed but do not need to act.'],
      [
        'Services',
        'The service the alert fired on, followed by services the investigation found impacted.',
      ],
    ]);
  });

  it('keeps the same elements when the polled investigation arrives (no swap)', () => {
    registerTeamProvider(provider());
    const { rerender } = wrap(field(ResponsibleField, routed));
    const before = screen.getByTestId('investigationResponsibleBadge');

    (useInvestigation as jest.Mock).mockReturnValue({
      data: {
        metadata: { ...routed, team_roles: [role({ set_by: 'person', set_by_user: 'Roshan' })] },
      },
    });
    rerender(
      <EuiProvider>
        <I18nProvider>
          <QueryClientProvider client={new QueryClient()}>
            {field(ResponsibleField, routed)}
          </QueryClientProvider>
        </I18nProvider>
      </EuiProvider>
    );

    expect(screen.getByTestId('investigationResponsibleBadge')).toBe(before);
    expect(screen.getByTestId('investigationResponsible-routed')).toBeInTheDocument();
  });

  it('is empty without a provider or anything stored', () => {
    registerTeamProvider(undefined as unknown as TeamProvider);
    let blocks: unknown[] = [];
    const Probe = () => {
      blocks = useOwnershipHeaderBlocks({ conversation: { id: 'c1', metadata: {} } as never });
      return null;
    };
    wrap(<Probe />);
    expect(blocks).toEqual([]);
  });
});

describe('Responsible', () => {
  it('routed: a solid badge, the reason on the info icon, ▾ makes another team responsible', async () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(field(ResponsibleField, routed));

    fireEvent.click(screen.getByTestId('investigationResponsibleBadge'));
    // The reason is a muted line at the top of the menu.
    expect(await screen.findByTestId('investigationResponsibleWhy')).toHaveTextContent(
      'Owns kibana, where the alert fired.'
    );
    // The team list loads when the menu opens.
    await waitFor(() => expect(teams.listTeams).toHaveBeenCalledTimes(1));
    const list = await screen.findByTestId('investigationResponsibleTeams');
    expect(within(list).getByText('Active')).toBeInTheDocument();
    expect(within(list).getByText('Suggested')).toBeInTheDocument();
    fireEvent.click(await within(list).findByText('Platform Billing'));

    // Optimistic: the badge changes before the server answers.
    expect(screen.getByTestId('investigationResponsibleBadge')).toHaveTextContent(
      'Platform Billing'
    );
    await waitFor(() =>
      expect(teams.setResponsible).toHaveBeenCalledWith('c1', { team: 'billing' })
    );
  });

  it('owner not confirmed: a hollow "Name?" whose menu confirms the owner first', async () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(
      field(ResponsibleField, {
        services: ['frontend'],
        routing: 'owner_not_confirmed',
        suggested_owners: ['billing'],
      })
    );

    await waitFor(() =>
      expect(screen.getByTestId('investigationResponsibleBadge')).toHaveTextContent(
        'Platform Billing?'
      )
    );
    fireEvent.click(screen.getByTestId('investigationResponsibleBadge'));
    const confirm = await screen.findByTestId('investigationResponsibleConfirm-billing');
    expect(confirm).toHaveTextContent('Confirm Platform Billing owns frontend');
    fireEvent.click(confirm);

    expect(screen.getByTestId('investigationResponsibleBadge')).toHaveTextContent(
      'Platform Billing'
    );
    await waitFor(() =>
      expect(teams.setResponsible).toHaveBeenCalledWith('c1', {
        team: 'billing',
        service: 'frontend',
        confirmLink: true,
      })
    );
  });

  it('several suggested: "2 possible owners" with a Confirm for each', async () => {
    registerTeamProvider(provider());
    wrap(field(ResponsibleField, { services: ['frontend'], suggested_owners: ['billing', 'web'] }));

    expect(screen.getByTestId('investigationResponsibleBadge')).toHaveTextContent(
      '2 possible owners'
    );
    fireEvent.click(screen.getByTestId('investigationResponsibleBadge'));
    expect(
      await screen.findByTestId('investigationResponsibleConfirm-billing')
    ).toBeInTheDocument();
    expect(screen.getByTestId('investigationResponsibleConfirm-web')).toBeInTheDocument();
  });

  it('no owner: "None", Set owner of the service picks a team and confirms the link, or ask the agent', async () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(field(ResponsibleField, { services: ['frontend'], routing: 'no_owner' }));

    expect(screen.getByTestId('investigationResponsibleBadge')).toHaveTextContent('None');
    fireEvent.click(screen.getByTestId('investigationResponsibleBadge'));
    expect(await screen.findByTestId('investigationResponsibleWhy')).toHaveTextContent(
      'frontend has no owner yet.'
    );
    fireEvent.click(await screen.findByTestId('investigationResponsibleAskAgent'));
    expect(teams.askAgent).toHaveBeenCalledWith('Help me find the owner of frontend');

    fireEvent.click(screen.getByTestId('investigationResponsibleBadge'));
    fireEvent.click(await screen.findByTestId('investigationResponsibleSetOwner'));
    expect(await screen.findByText('Who owns frontend? They become responsible.')).toBeVisible();
    fireEvent.click(
      await within(screen.getByTestId('investigationResponsibleTeams')).findByText('Web')
    );
    await waitFor(() =>
      expect(teams.setResponsible).toHaveBeenCalledWith('c1', {
        team: 'web',
        service: 'frontend',
        confirmLink: true,
      })
    );
  });

  it('fallback: the fallback team with a warning, and Set owner in its menu', async () => {
    registerTeamProvider(provider());
    wrap(
      field(ResponsibleField, {
        team: 'ops',
        services: ['frontend'],
        routing: 'fallback',
        team_roles: [
          role({ team_id: 'ops', name: 'Ops', reason: 'fallback', service: 'frontend' }),
        ],
      })
    );

    expect(screen.getByTestId('investigationResponsible-fallback')).toBeInTheDocument();
    expect(screen.getByTestId('investigationResponsibleBadge')).toHaveTextContent('Ops');
    fireEvent.click(screen.getByTestId('investigationResponsibleBadge'));
    expect(await screen.findByTestId('investigationResponsibleSetOwner')).toHaveTextContent(
      'Set owner of frontend…'
    );
    expect(screen.getByTestId('investigationResponsibleWhy')).toHaveTextContent(
      'Fallback team: frontend has no confirmed owner.'
    );
  });

  it('undoes the change with a toast when the server refuses it', async () => {
    registerTeamProvider(
      provider({ setResponsible: jest.fn().mockRejectedValue(new Error('no')) })
    );
    wrap(field(ResponsibleField, routed));

    fireEvent.click(screen.getByTestId('investigationResponsibleBadge'));
    fireEvent.click(
      await within(await screen.findByTestId('investigationResponsibleTeams')).findByText(
        'Platform Billing'
      )
    );

    await waitFor(() => expect(addDanger).toHaveBeenCalled());
    expect(screen.getByTestId('investigationResponsibleBadge')).toHaveTextContent('Kibana');
  });

  it('a person who cannot manage sees the badge with no ▾ menu', () => {
    (useCanManageInvestigations as jest.Mock).mockReturnValue(false);
    registerTeamProvider(provider());
    wrap(field(ResponsibleField, routed));

    expect(screen.queryByTestId('investigationResponsiblePopover')).not.toBeInTheDocument();
  });
});

describe('Affected', () => {
  const affected = (slugs: string[]) => ({
    ...routed,
    team_roles: serializeTeamRoles([
      role({}),
      ...slugs.map((slug) =>
        role({ team_id: slug, name: slug.toUpperCase(), role: 'affected', reason: 'impact' })
      ),
    ]),
  });

  it('shows two badges then +N, and None when empty', () => {
    registerTeamProvider(provider());
    const { unmount } = wrap(field(AffectedField, affected(['a', 'b', 'c', 'd'])));
    expect(screen.getByTestId('investigationAffected-a')).toBeInTheDocument();
    expect(screen.getByTestId('investigationAffected-b')).toBeInTheDocument();
    expect(screen.queryByTestId('investigationAffected-c')).not.toBeInTheDocument();
    expect(screen.getByTestId('investigationAffectedMore')).toHaveTextContent('+2');
    unmount();

    wrap(field(AffectedField, routed));
    expect(screen.getByTestId('investigationAffectedNone')).toHaveTextContent('None');
  });

  it('adds and removes a team from the ▾ list, at once, never offering the responsible team', async () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(field(AffectedField, affected(['web'])));

    fireEvent.click(screen.getByTestId('investigationAffectedEdit'));
    const list = await screen.findByTestId('investigationAffectedTeams');
    // Just search and the team list.
    expect(screen.queryByText(/FYI|never responsible/)).not.toBeInTheDocument();
    await within(list).findByText('Platform Billing');
    expect(within(list).queryByText('Kibana')).not.toBeInTheDocument();

    fireEvent.click(within(list).getByText('Platform Billing'));
    expect(screen.getByTestId('investigationAffected-billing')).toBeInTheDocument();
    await waitFor(() => expect(teams.setAffected).toHaveBeenCalledWith('c1', { add: ['billing'] }));

    await act(async () => {});
    fireEvent.click(within(screen.getByTestId('investigationAffectedTeams')).getByText('Web'));
    await waitFor(() => expect(teams.setAffected).toHaveBeenCalledWith('c1', { remove: ['web'] }));
  });
});

describe('Services', () => {
  it('shows the alerted service as a badge that opens it, impacted behind +N', () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(field(ServicesField, { ...routed, services: ['kibana', 'elasticsearch', 'fleet'] }));

    fireEvent.click(screen.getByTestId('investigationService-kibana'));
    expect(teams.openObject).toHaveBeenCalledWith({ kind: 'service', id: 'kibana' });
    expect(screen.queryByTestId('investigationService-elasticsearch')).not.toBeInTheDocument();
    expect(screen.getByTestId('investigationServicesMore')).toHaveTextContent('+2');

    fireEvent.click(screen.getByTestId('investigationServicesMore'));
    expect(
      within(screen.getByTestId('investigationServicesMoreList')).getByTestId(
        'investigationService-fleet'
      )
    ).toBeInTheDocument();
  });

  it('says None without services', () => {
    registerTeamProvider(provider());
    wrap(field(ServicesField, {}));
    expect(screen.getByTestId('investigationServicesNone')).toBeInTheDocument();
  });
});

describe('Hand-off', () => {
  const handover = {
    ...routed,
    handover_team: 'pay',
    handover_service: 'payment-service',
    team_roles: serializeTeamRoles([
      role({}),
      role({
        team_id: 'pay',
        name: 'Payments',
        role: 'affected',
        reason: 'impact',
        service: 'payment-service',
      }),
    ]),
  };

  it('one small callout with Make responsible and Dismiss', async () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(field(HandoverCallout, handover));

    expect(screen.getByTestId('investigationHandover')).toHaveTextContent(
      'Cause looks like payment-service, owned by Payments.'
    );
    fireEvent.click(screen.getByTestId('investigationHandoverAccept'));
    expect(screen.queryByTestId('investigationHandover')).not.toBeInTheDocument();
    await waitFor(() => expect(teams.decideHandover).toHaveBeenCalledWith('c1', true));
  });

  it('Dismiss declines it', async () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(field(HandoverCallout, handover));

    expect(screen.getByTestId('investigationHandoverAccept')).toHaveTextContent(
      'Make Payments responsible'
    );
    fireEvent.click(screen.getByTestId('investigationHandoverDecline'));
    await waitFor(() => expect(teams.decideHandover).toHaveBeenCalledWith('c1', false));
  });

  it('shows nothing without a pending hand-off', () => {
    registerTeamProvider(provider());
    wrap(field(HandoverCallout, routed));
    expect(screen.queryByTestId('investigationHandover')).not.toBeInTheDocument();
  });
});
