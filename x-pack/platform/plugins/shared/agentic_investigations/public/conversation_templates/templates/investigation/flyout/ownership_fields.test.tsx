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
  refreshServices,
  type TeamProvider,
} from '../../../../investigations/team_provider';
import {
  AffectedField,
  HandoverCallout,
  ResponsibleField,
  CausalServicesField,
  ImpactedServicesField,
  useOwnershipHeaderBlocks,
} from './ownership_fields';
import { resetPendingOwnership } from './use_ownership';

jest.mock('../../../../investigations/hooks/use_investigation');
jest.mock('../../../../investigations/hooks/use_can_manage_investigations');
const addDanger = jest.fn();
const navigateToUrl = jest.fn();
jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({
    services: {
      notifications: { toasts: { addDanger } },
      application: { navigateToUrl },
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
  listServices: jest.fn(async () => [
    { name: 'kibana', state: 'confirmed' as const },
    { name: 'elasticsearch', state: 'known' as const },
    { name: 'fleet', state: 'suggested' as const },
  ]),
  setServices: jest.fn().mockResolvedValue(undefined),
  askAgent: jest.fn(),
  copyInstructions: jest.fn(),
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
  refreshServices();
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
    expect(screen.getByTestId('block-affected')).toHaveTextContent('Impacted teamsNone');
    expect(screen.getByTestId('investigationService-kibana')).toBeInTheDocument();
    expect(teams.getRouting).not.toHaveBeenCalled();
    // The cached team list is read in the background, only to mark discovered records.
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
      ['Responsible team', 'The team that takes action to remediate this investigation.'],
      [
        'Impacted teams',
        'Teams that own the impacted services. They are informed but do not need to act.',
      ],
      ['Causal service', 'The service causing the problem, which needs the fix.'],
      ['Impacted services', 'Services impacted by the problem.'],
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
    expect(within(list).getByText('Discovered')).toBeInTheDocument();
    // A state icon on each row.
    expect(list.querySelectorAll('[role="option"]').length).toBeGreaterThan(1);
    list.querySelectorAll('[role="option"]').forEach((row) => {
      expect(row.querySelector('[data-euiicon-type]')).not.toBeNull();
    });
    fireEvent.click(await within(list).findByText('Platform Billing'));

    // Optimistic, and added beside the first: the badge of the new team shows before the server
    // answers, and the one already responsible keeps its place.
    expect(screen.getByTestId('investigationResponsibleBadge')).toHaveTextContent('Kibana');
    expect(screen.getByTestId('investigationResponsibleBadge-billing')).toHaveTextContent(
      'Platform Billing'
    );
    await waitFor(() =>
      expect(teams.setResponsible).toHaveBeenCalledWith('c1', { add: ['billing'] })
    );
  });

  it('keeps every team responsible when several are picked one after another', async () => {
    // The first write is still on its way when the second pick is made.
    let finishFirst!: () => void;
    const setResponsible = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishFirst = resolve;
          })
      )
      .mockResolvedValue(undefined);
    const teams = provider({ setResponsible });
    registerTeamProvider(teams);
    wrap(field(ResponsibleField, routed));

    fireEvent.click(screen.getByTestId('investigationResponsibleBadge'));
    const list = await screen.findByTestId('investigationResponsibleTeams');
    fireEvent.click(await within(list).findByText('Platform Billing'));
    fireEvent.click(await within(list).findByText('Web'));

    // Both are shown at once, and the second is not sent over the first.
    expect(screen.getByTestId('investigationResponsibleBadge')).toHaveTextContent('Kibana');
    expect(screen.getByTestId('investigationResponsibleBadge-billing')).toBeInTheDocument();
    expect(screen.getByTestId('investigationResponsibleBadge-web')).toBeInTheDocument();
    expect(setResponsible).toHaveBeenCalledTimes(1);

    await act(async () => finishFirst());
    await waitFor(() => expect(setResponsible).toHaveBeenCalledTimes(2));
    expect(setResponsible).toHaveBeenNthCalledWith(1, 'c1', { add: ['billing'] });
    expect(setResponsible).toHaveBeenNthCalledWith(2, 'c1', { add: ['web'] });
  });

  it('has an add button beside the responsible teams, and each extra team has a remove cross', async () => {
    const setResponsible = jest.fn().mockResolvedValue(undefined);
    registerTeamProvider(provider({ setResponsible }));
    wrap(field(ResponsibleField, routed));

    fireEvent.click(screen.getByTestId('investigationResponsibleAdd'));
    const list = await screen.findByTestId('investigationResponsibleTeams');
    fireEvent.click(await within(list).findByText('Platform Billing'));
    const extra = screen.getByTestId('investigationResponsibleBadge-billing');
    expect(
      within(extra.parentElement as HTMLElement).getByLabelText(/Remove .* as responsible/)
    ).toBeInTheDocument();
    await waitFor(() => expect(setResponsible).toHaveBeenCalledWith('c1', { add: ['billing'] }));
  }, 20000);

  it('owner not confirmed: a hollow "Name?" whose suggestion tick confirms the owner', async () => {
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
    expect(await screen.findByTestId('investigationOwnerEvidenceFlyout')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('investigationOwnerEvidenceAccept'));

    await waitFor(() =>
      expect(teams.setResponsible).toHaveBeenCalledWith('c1', {
        add: ['billing'],
        service: 'frontend',
        confirmLink: true,
      })
    );
  });

  it('suggested from the records now: click the dashed badge for the evidence, then accept or reject', async () => {
    const live = {
      state: 'owner_not_confirmed' as const,
      service: 'kibana',
      responsible: [],
      affected: [],
      suggested: [
        {
          team: 'kibana',
          name: 'Kibana',
          service: 'kibana',
          source: 'GitHub',
          evidence: {
            source: 'GitHub',
            evidence_source: 'github',
            summary: 'CODEOWNERS lists @elastic/kibana',
            evidence: 'https://github.com/elastic/kibana/blob/main/.github/CODEOWNERS',
          },
        },
      ],
    };
    const teams = provider({
      getRouting: jest.fn().mockResolvedValue(live),
      rejectOwner: jest.fn().mockResolvedValue(undefined),
    });
    registerTeamProvider(teams);
    // The run stored nothing: the scan came after it.
    wrap(field(ResponsibleField, { services: ['kibana'], routing: 'no_owner' }));

    await waitFor(() =>
      expect(screen.getByTestId('investigationResponsibleBadge')).toHaveTextContent('Kibana?')
    );
    fireEvent.click(screen.getByTestId('investigationResponsibleBadge'));
    const flyout = await screen.findByTestId('investigationOwnerEvidenceFlyout');
    expect(flyout).toHaveTextContent('Kibana');
    expect(screen.getByTestId('investigationOwnerEvidenceSource')).toHaveTextContent('From GitHub');
    expect(screen.getByTestId('investigationOwnerEvidenceWhy')).toHaveTextContent(
      'CODEOWNERS lists @elastic/kibana'
    );
    expect(screen.getByTestId('investigationOwnerEvidenceLink')).toHaveTextContent(
      'Open in GitHub'
    );

    fireEvent.click(screen.getByTestId('investigationOwnerEvidenceReject'));
    await waitFor(() => expect(teams.rejectOwner).toHaveBeenCalledWith('kibana', 'kibana'));
    expect(teams.setResponsible).not.toHaveBeenCalled();
  });

  it('accepting the evidence confirms the owner link and makes the team responsible', async () => {
    const teams = provider({
      getRouting: jest.fn().mockResolvedValue({
        state: 'owner_not_confirmed',
        service: 'kibana',
        responsible: [],
        affected: [],
        suggested: [{ team: 'kibana', name: 'Kibana', service: 'kibana' }],
      }),
    });
    registerTeamProvider(teams);
    wrap(field(ResponsibleField, { services: ['kibana'], routing: 'no_owner' }));

    await waitFor(() =>
      expect(screen.getByTestId('investigationResponsibleBadge')).toHaveTextContent('Kibana?')
    );
    fireEvent.click(screen.getByTestId('investigationResponsibleBadge'));
    // No detail from the source: it says so rather than showing nothing.
    expect(await screen.findByTestId('investigationOwnerEvidenceWhy')).toHaveTextContent(
      'It sent no further detail'
    );
    fireEvent.click(screen.getByTestId('investigationOwnerEvidenceAccept'));

    await waitFor(() =>
      expect(teams.setResponsible).toHaveBeenCalledWith('c1', {
        add: ['kibana'],
        service: 'kibana',
        confirmLink: true,
      })
    );
  });

  it('a person who cannot manage still reads the evidence, without accept or reject', async () => {
    (useCanManageInvestigations as jest.Mock).mockReturnValue(false);
    registerTeamProvider(
      provider({
        getRouting: jest.fn().mockResolvedValue({
          state: 'owner_not_confirmed',
          service: 'kibana',
          responsible: [],
          affected: [],
          suggested: [{ team: 'kibana', name: 'Kibana', service: 'kibana' }],
        }),
      })
    );
    wrap(field(ResponsibleField, { services: ['kibana'], routing: 'no_owner' }));

    await waitFor(() =>
      expect(screen.getByTestId('investigationResponsibleBadge')).toHaveTextContent('Kibana?')
    );
    fireEvent.click(screen.getByTestId('investigationResponsibleBadge'));

    expect(await screen.findByTestId('investigationOwnerEvidenceFlyout')).toBeInTheDocument();
    expect(screen.queryByTestId('investigationOwnerEvidenceAccept')).not.toBeInTheDocument();
  });

  it('affected: a team owning another impacted service is offered with its evidence, and added on accept', async () => {
    const teams = provider({
      getRouting: jest.fn().mockResolvedValue({
        state: 'no_owner',
        service: 'kibana',
        responsible: [],
        affected: [],
        suggested: [],
        suggested_affected: [
          {
            team: 'billing',
            name: 'Platform Billing',
            service: 'elasticsearch',
            evidence: { source: 'PagerDuty', evidence_source: 'pagerduty', summary: 'On call' },
          },
        ],
      }),
    });
    registerTeamProvider(teams);
    wrap(field(AffectedField, { services: ['kibana', 'elasticsearch'], routing: 'no_owner' }));

    const badge = await screen.findByTestId('investigationAffectedSuggested-billing');
    expect(badge).toHaveTextContent('Platform Billing?');
    fireEvent.click(badge);
    expect(await screen.findByTestId('investigationOwnerEvidenceFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('investigationOwnerEvidenceSource')).toHaveTextContent(
      'From PagerDuty'
    );
    fireEvent.click(screen.getByTestId('investigationOwnerEvidenceAccept'));

    await waitFor(() => {
      expect(teams.setServiceOwner).toHaveBeenCalledWith('elasticsearch', 'billing');
      expect(teams.setAffected).toHaveBeenCalledWith('c1', { add: ['billing'] });
    });
  });

  it('an impacted team whose owner link is still open shows ?, with its source, and confirming does not route it', async () => {
    const teams = provider({
      listTeams: jest.fn(async () => [
        {
          slug: 'commerce',
          name: 'Commerce',
          status: 'suggested' as const,
          unconfirmedServices: ['frontend'],
        },
      ]),
      getRouting: jest.fn().mockResolvedValue({
        state: 'owner_not_confirmed',
        service: 'shipping',
        responsible: [],
        affected: [],
        suggested: [],
        suggested_affected: [
          {
            team: 'commerce',
            name: 'Commerce',
            service: 'Frontend',
            source: 'PagerDuty',
            evidence: {
              source: 'PagerDuty',
              evidence_source: 'pagerduty',
              summary: 'PagerDuty team: Commerce',
              evidence: 'PagerDuty team: Commerce https://acme.pagerduty.com/teams/T1',
            },
          },
        ],
      }),
    });
    registerTeamProvider(teams);
    wrap(
      field(AffectedField, {
        services: ['shipping', 'frontend'],
        routing: 'no_owner',
        team_roles: serializeTeamRoles([
          role({
            team_id: 'commerce',
            name: 'Commerce',
            role: 'affected',
            reason: 'impact',
            service: 'frontend',
          }),
        ]),
      })
    );

    const badge = await screen.findByTestId('investigationAffectedSuggested-commerce');
    expect(badge).toHaveTextContent('Commerce?');
    fireEvent.click(badge);
    expect(await screen.findByTestId('investigationOwnerEvidenceSource')).toHaveTextContent(
      'From PagerDuty'
    );
    expect(screen.getByTestId('investigationOwnerEvidenceWhy')).toHaveTextContent(
      'PagerDuty team: Commerce'
    );
    expect(screen.getByTestId('investigationOwnerEvidenceLink')).toHaveAttribute(
      'href',
      'https://acme.pagerduty.com/teams/T1'
    );
    fireEvent.click(screen.getByTestId('investigationOwnerEvidenceAccept'));

    await waitFor(() => {
      expect(teams.setServiceOwner).toHaveBeenCalledWith('frontend', 'commerce');
    });
    expect(teams.setResponsible).not.toHaveBeenCalled();
    expect(teams.setAffected).not.toHaveBeenCalled();
  });

  it('several suggested: badge opens the evidence flyout with other owners listed', async () => {
    registerTeamProvider(provider());
    wrap(field(ResponsibleField, { services: ['frontend'], suggested_owners: ['billing', 'web'] }));

    // One dashed badge for each possible owner.
    await waitFor(() =>
      expect(screen.getByTestId('investigationResponsibleBadge')).toHaveTextContent(
        'Platform Billing?'
      )
    );
    expect(screen.getByTestId('investigationResponsibleSuggested-web')).toHaveTextContent('Web?');
    fireEvent.click(screen.getByTestId('investigationResponsibleBadge'));
    expect(await screen.findByTestId('investigationOwnerEvidenceFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('investigationOwnerEvidenceOther-web')).toBeInTheDocument();
  });

  it('suggested owner badge opens the evidence flyout; Accept makes the team responsible', async () => {
    const teams = provider({
      getRouting: jest.fn().mockResolvedValue({
        state: 'owner_not_confirmed',
        service: 'kibana',
        responsible: [],
        affected: [],
        suggested: [
          {
            team: 'kibana',
            name: 'Kibana',
            service: 'kibana',
            evidence: {
              source: 'github',
              evidence_source: 'github',
              summary: 'CODEOWNERS lists @elastic/kibana',
              evidence: 'https://github.com/elastic/kibana/blob/main/.github/CODEOWNERS',
            },
          },
        ],
      }),
    });
    registerTeamProvider(teams);
    wrap(field(ResponsibleField, { services: ['kibana'], routing: 'no_owner' }));

    await waitFor(() =>
      expect(screen.getByTestId('investigationResponsibleBadge')).toHaveTextContent('Kibana?')
    );
    fireEvent.click(screen.getByTestId('investigationResponsibleBadge'));

    expect(await screen.findByTestId('investigationOwnerEvidenceFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('investigationOwnerEvidenceWhy')).toHaveTextContent(
      'CODEOWNERS lists @elastic/kibana'
    );
    fireEvent.click(screen.getByTestId('investigationOwnerEvidenceAccept'));

    await waitFor(() =>
      expect(teams.setResponsible).toHaveBeenCalledWith('c1', {
        add: ['kibana'],
        service: 'kibana',
        confirmLink: true,
      })
    );
    await waitFor(() =>
      expect(screen.queryByTestId('investigationOwnerEvidenceFlyout')).not.toBeInTheDocument()
    );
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
    fireEvent.click(await screen.findByTestId('investigationResponsibleCopyInstructions'));
    expect(teams.copyInstructions).toHaveBeenCalledWith('Help me find the owner of frontend');

    fireEvent.click(screen.getByTestId('investigationResponsibleBadge'));
    fireEvent.click(await screen.findByTestId('investigationResponsibleSetOwner'));
    expect(await screen.findByText('Who owns frontend? They become responsible.')).toBeVisible();
    fireEvent.click(
      await within(screen.getByTestId('investigationResponsibleTeams')).findByText('Web')
    );
    await waitFor(() =>
      expect(teams.setResponsible).toHaveBeenCalledWith('c1', {
        add: ['web'],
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

describe('Confirm and View in the pickers', () => {
  it('Responsible: Confirm only on suggested teams, confirms without choosing, then shows it Active', async () => {
    const teams = provider({ confirmTeam: jest.fn().mockResolvedValue(undefined) });
    registerTeamProvider(teams);
    wrap(field(ResponsibleField, routed));

    fireEvent.click(screen.getByTestId('investigationResponsibleBadge'));
    const list = await screen.findByTestId('investigationResponsibleTeams');
    await within(list).findByText('Platform Billing');
    expect(
      within(list).queryByTestId('investigationResponsibleTeams-confirm-billing')
    ).not.toBeInTheDocument();

    fireEvent.click(within(list).getByTestId('investigationResponsibleTeams-confirm-web'));

    await waitFor(() => expect(teams.confirmTeam).toHaveBeenCalledWith('web', 'Web'));
    // Not chosen as the responsible team, and no longer offered a Confirm.
    expect(teams.setResponsible).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.queryByTestId('investigationResponsibleTeams-confirm-web')
      ).not.toBeInTheDocument()
    );
  });

  it('Responsible: no Confirm when the provider cannot confirm, View still opens the flyout', async () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(field(ResponsibleField, routed));

    fireEvent.click(screen.getByTestId('investigationResponsibleBadge'));
    const list = await screen.findByTestId('investigationResponsibleTeams');
    await within(list).findByText('Platform Billing');
    expect(
      within(list).queryByTestId('investigationResponsibleTeams-confirm-web')
    ).not.toBeInTheDocument();

    fireEvent.click(within(list).getByTestId('investigationResponsibleTeams-view-billing'));

    expect(teams.openObject).toHaveBeenCalledWith({ kind: 'team', id: 'billing' });
    // The flyout opens in place: the page does not move.
    expect(navigateToUrl).not.toHaveBeenCalled();
    expect(teams.setResponsible).not.toHaveBeenCalled();
  });

  it('Services: Confirm on a suggested service and View on any, neither toggles it', async () => {
    const teams = provider({ confirmService: jest.fn().mockResolvedValue(undefined) });
    registerTeamProvider(teams);
    wrap(field(ImpactedServicesField, { services_set_by_person: true, impacted_services: [] }));

    fireEvent.click(screen.getByTestId('investigationImpactedServicesNone'));
    const list = await screen.findByTestId('investigationImpactedServicesList');
    await within(list).findByTestId('investigationImpactedServicesList-state-fleet');
    expect(
      within(list).queryByTestId('investigationImpactedServicesList-confirm-kibana')
    ).not.toBeInTheDocument();

    fireEvent.click(within(list).getByTestId('investigationImpactedServicesList-confirm-fleet'));
    await waitFor(() => expect(teams.confirmService).toHaveBeenCalledWith('fleet'));
    fireEvent.click(within(list).getByTestId('investigationImpactedServicesList-view-kibana'));
    expect(teams.openObject).toHaveBeenCalledWith({ kind: 'service', id: 'kibana' });
    expect(navigateToUrl).not.toHaveBeenCalled();
    expect(teams.setServices).not.toHaveBeenCalled();
  });
});

describe('discovered services', () => {
  it('marks a discovered service, not a known or confirmed one', async () => {
    registerTeamProvider(provider());
    wrap(
      field(ImpactedServicesField, {
        services_set_by_person: true,
        impacted_services: ['fleet', 'kibana'],
      })
    );
    const discovered = await screen.findByTestId('investigationService-fleet');
    await waitFor(() =>
      expect(within(discovered).getByTestId('investigationDiscoveredMark')).toBeInTheDocument()
    );
    expect(
      within(screen.getByTestId('investigationService-kibana')).queryByTestId(
        'investigationDiscoveredMark'
      )
    ).not.toBeInTheDocument();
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

  it('marks a discovered team and keeps the "?" of a possible owner beside it', async () => {
    registerTeamProvider(provider());
    wrap(
      field(AffectedField, {
        ...affected(['web', 'billing']),
        services: ['kibana'],
      })
    );
    const discovered = await screen.findByTestId('investigationAffected-web');
    await waitFor(() =>
      expect(within(discovered).getByTestId('investigationDiscoveredMark')).toBeInTheDocument()
    );
    expect(
      within(screen.getByTestId('investigationAffected-billing')).queryByTestId(
        'investigationDiscoveredMark'
      )
    ).not.toBeInTheDocument();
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

describe('Impacted services', () => {
  it('starts with the alerted-on service, the symptom, and the extras of an old combined list', () => {
    registerTeamProvider(provider());
    wrap(
      field(ImpactedServicesField, { ...routed, services: ['kibana', 'elasticsearch', 'fleet'] })
    );

    expect(screen.getByTestId('investigationService-kibana')).toBeInTheDocument();
    expect(screen.getByTestId('investigationService-elasticsearch')).toBeInTheDocument();
    expect(screen.getByTestId('investigationImpactedServicesMore')).toHaveTextContent('+1');
  });

  it('opens a service when its badge is clicked', () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(field(ImpactedServicesField, routed));

    fireEvent.click(screen.getByTestId('investigationService-kibana'));
    expect(teams.openObject).toHaveBeenCalledWith({ kind: 'service', id: 'kibana' });
  });

  it('shows what a person chose, two badges then +N', () => {
    registerTeamProvider(provider());
    wrap(
      field(ImpactedServicesField, {
        services_set_by_person: true,
        impacted_services: ['a', 'b', 'c', 'd'],
      })
    );
    expect(screen.getByTestId('investigationService-b')).toBeInTheDocument();
    expect(screen.queryByTestId('investigationService-c')).not.toBeInTheDocument();
    expect(screen.getByTestId('investigationImpactedServicesMore')).toHaveTextContent('+2');
  });

  it('says a muted None that is clickable to add, and plain text when read-only', () => {
    registerTeamProvider(provider());
    const { unmount } = wrap(field(ImpactedServicesField, {}));
    expect(screen.getByTestId('investigationImpactedServicesNone')).toHaveTextContent('None');
    expect(
      screen.getByRole('button', { name: 'Change the impacted services' })
    ).toBeInTheDocument();
    unmount();

    (useCanManageInvestigations as jest.Mock).mockReturnValue(false);
    wrap(field(ImpactedServicesField, {}));
    expect(screen.getByTestId('investigationImpactedServicesNone')).toHaveTextContent('None');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('adds and removes from a searchable list with state icons, at once', async () => {
    // The first save never answers, so its result stays shown, as before the refetch lands.
    const teams = provider({ setServices: jest.fn(() => new Promise<void>(() => {})) });
    registerTeamProvider(teams);
    wrap(
      field(ImpactedServicesField, {
        services_set_by_person: true,
        impacted_services: ['elasticsearch'],
      })
    );

    fireEvent.click(screen.getByTestId('investigationImpactedServicesEdit'));
    const list = await screen.findByTestId('investigationImpactedServicesList');
    await within(list).findByTestId('investigationImpactedServicesList-state-fleet');
    expect(
      within(list).getByTestId('investigationImpactedServicesList-state-kibana')
    ).toBeInTheDocument();
    expect(
      within(list).getByTestId('investigationImpactedServicesList-search')
    ).toBeInTheDocument();

    fireEvent.click(within(list).getByText('fleet'));
    expect(screen.getByTestId('investigationService-fleet')).toBeInTheDocument();
    await waitFor(() =>
      expect(teams.setServices).toHaveBeenCalledWith('c1', {
        causal: [],
        impacted: ['elasticsearch', 'fleet'],
      })
    );

    await act(async () => {});
    fireEvent.click(
      within(screen.getByTestId('investigationImpactedServicesList')).getByText('elasticsearch')
    );
    await waitFor(() =>
      expect(teams.setServices).toHaveBeenCalledWith('c1', { causal: [], impacted: ['fleet'] })
    );
  });

  it('adds a name that is not known as a suggested service, then saves it', async () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(field(ImpactedServicesField, {}));

    fireEvent.click(screen.getByTestId('investigationImpactedServicesNone'));
    fireEvent.change(await screen.findByTestId('investigationImpactedServicesList-search'), {
      target: { value: 'Checkout-API' },
    });
    fireEvent.click(await screen.findByTestId('investigationImpactedServicesList-add'));

    await waitFor(() =>
      expect(teams.setServices).toHaveBeenCalledWith('c1', {
        causal: [],
        impacted: ['checkout-api'],
      })
    );
    expect(teams.addService).toHaveBeenCalledWith('checkout-api', { suggested: true });
  });

  it('only stores the name when the provider cannot record services', async () => {
    const teams = provider({ addService: undefined });
    registerTeamProvider(teams);
    wrap(field(ImpactedServicesField, {}));

    fireEvent.click(screen.getByTestId('investigationImpactedServicesNone'));
    fireEvent.change(await screen.findByTestId('investigationImpactedServicesList-search'), {
      target: { value: 'checkout' },
    });
    fireEvent.click(await screen.findByTestId('investigationImpactedServicesList-add'));

    await waitFor(() =>
      expect(teams.setServices).toHaveBeenCalledWith('c1', { causal: [], impacted: ['checkout'] })
    );
  });

  it('undoes the change with a toast when saving fails', async () => {
    registerTeamProvider(provider({ setServices: jest.fn().mockRejectedValue(new Error('no')) }));
    wrap(field(ImpactedServicesField, routed));

    fireEvent.click(screen.getByTestId('investigationImpactedServicesEdit'));
    fireEvent.click(await screen.findByText('fleet'));

    await waitFor(() =>
      expect(addDanger).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Could not change the services' })
      )
    );
    expect(screen.queryByTestId('investigationService-fleet')).not.toBeInTheDocument();
  });
});

describe('Causal service', () => {
  it('is None until the findings or a person name it, and clickable to add', async () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(field(CausalServicesField, routed));

    expect(screen.getByTestId('investigationCausalServicesNone')).toHaveTextContent('None');
    fireEvent.click(screen.getByTestId('investigationCausalServicesNone'));
    fireEvent.click(await screen.findByTestId('investigationCausalServicesList-option-fleet'));

    expect(screen.getByTestId('investigationService-fleet')).toBeInTheDocument();
    // The service moves out of impacted, and the others stay.
    await waitFor(() =>
      expect(teams.setServices).toHaveBeenCalledWith('c1', {
        causal: ['fleet'],
        impacted: ['kibana', 'elasticsearch'],
      })
    );
  });

  it('is prefilled from the cause the findings recorded, or the hand-off service', () => {
    registerTeamProvider(provider());
    const { unmount } = wrap(
      field(CausalServicesField, { ...routed, causal_services: ['postgres'] })
    );
    expect(screen.getByTestId('investigationService-postgres')).toBeInTheDocument();
    unmount();

    wrap(
      field(CausalServicesField, {
        ...routed,
        handover_team: 'pay',
        handover_service: 'payment-service',
      })
    );
    expect(screen.getByTestId('investigationService-payment-service')).toBeInTheDocument();
  });

  it('moves a service out of impacted when it is chosen as causal', async () => {
    const teams = provider();
    registerTeamProvider(teams);
    wrap(
      field(CausalServicesField, {
        services_set_by_person: true,
        impacted_services: ['kibana', 'fleet'],
      })
    );

    fireEvent.click(screen.getByTestId('investigationCausalServicesNone'));
    fireEvent.click(await screen.findByTestId('investigationCausalServicesList-option-kibana'));

    await waitFor(() =>
      expect(teams.setServices).toHaveBeenCalledWith('c1', {
        causal: ['kibana'],
        impacted: ['fleet'],
      })
    );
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
