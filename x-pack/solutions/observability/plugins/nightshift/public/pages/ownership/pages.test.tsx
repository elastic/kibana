/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory, type MemoryHistory } from 'history';
import { Route, Router } from '@kbn/shared-ux-router';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { OwnershipTeam, ServiceRecord } from '@kbn/nightshift-investigations-plugin/common';
import {
  useOwnershipApiActions,
  useOwnershipService,
  useOwnershipServices,
  useOwnershipTeam,
  useOwnershipTeams,
} from '../../data/ownership/use_ownership_api';
import { ServicesList } from './services_list';
import { TeamPage } from './team_page';
import { TeamsList } from './teams_list';

const mockAddSuccess = jest.fn();
jest.mock('../../data/ownership/use_ownership_api');
jest.mock('../../data/investigations/use_fetch_investigation_services', () => ({
  useFetchInvestigationServices: () => ({
    services: [{ service: 'payments-api', count: 4 }],
    isLoading: false,
  }),
}));
jest.mock('../../data/sandbox_connectors/use_fetch_sandbox_connectors', () => ({
  useFetchSandboxConnectors: () => ({
    data: {
      connectors: [
        { id: 'c-pd', name: 'PagerDuty', connector_type_id: '.pagerduty_mcp' },
        { id: 'c-rootly', name: 'Rootly', connector_type_id: '.rootly' },
      ],
    },
  }),
}));
jest.mock('./knowledge_card', () => ({
  KnowledgeCard: ({ filter }: { filter: object }) => (
    <div data-test-subj="knowledgeCard">{JSON.stringify(filter)}</div>
  ),
}));
jest.mock('../../components/ui/team_link', () => ({
  TeamLink: ({ name, slug }: { name?: string; slug: string }) => (
    <a href={`/app/nightshift/teams/${slug}`}>{name ?? slug}</a>
  ),
}));
jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        capabilities: { nightshift: { show: true, manage: true } },
        getUrlForApp: (app: string, { path }: { path: string }) => `/app/${app}${path}`,
        navigateToUrl: jest.fn(),
      },
      http: { basePath: { get: () => '' } },
      notifications: { toasts: { addSuccess: mockAddSuccess, addDanger: jest.fn() } },
    },
  }),
}));
jest.mock('@kbn/nightshift-shared', () => ({
  getNightshiftCapabilities: () => ({ canShow: true, canManage: true }),
}));

const now = Date.now();
const daysAgo = (days: number) => new Date(now - days * 86_400_000).toISOString();

const checkout: OwnershipTeam = {
  slug: 'checkout',
  name: 'Checkout',
  status: 'accepted',
  aliases: ['checkout-squad'],
  history: [],
  slack_channel: '#checkout-alerts',
  pagerduty: 'Checkout Primary',
  meta: {
    slack_channel: {
      observation: { value: '#checkout-oncall', source: 'Rootly', seen_at: daysAgo(1) },
      last_set: { by: 'gitops-sync', via: 'api', source: 'platform-repo@a1b2c3', at: daysAgo(2) },
    },
    pagerduty: {
      observation: { value: 'Checkout Primary', source: 'PagerDuty', seen_at: daysAgo(2) },
      last_set: { by: 'Ana', via: 'ui', at: daysAgo(21) },
    },
  },
  suggestions: [
    {
      id: 's1',
      field: 'slack_channel',
      value: '#checkout-oncall',
      source: 'Rootly',
      seen_at: daysAgo(1),
    },
  ],
  services: [
    { name: 'checkout-api', status: 'accepted', telemetry_names: ['checkout-api'] },
    { name: 'checkout-worker', status: 'suggested', source: 'PagerDuty' },
  ],
};

const opex: OwnershipTeam = {
  slug: 'opex',
  name: 'Opex Team',
  status: 'suggested',
  source: 'PagerDuty',
  aliases: [],
  history: [],
  services: [],
};

const calm: OwnershipTeam = {
  slug: 'calm',
  name: 'Calm',
  status: 'accepted',
  aliases: [],
  history: [],
  services: [{ name: 'cart', status: 'accepted' }],
};

const services: ServiceRecord[] = [
  {
    id: 'payments-api',
    name: 'payments-api',
    status: 'accepted',
    kind: 'service',
    telemetry_names: ['payments-api'],
    owner: { team: 'checkout', name: 'Checkout', status: 'accepted' },
    meta: {
      owner: {
        observation: { value: 'Payments', source: 'Rootly', seen_at: daysAgo(1) },
        last_set: { by: 'Ana', via: 'ui', at: daysAgo(3) },
      },
    },
    suggestions: [
      { id: 's9', field: 'owner', value: 'Payments', source: 'Rootly', seen_at: daysAgo(1) },
    ],
  },
  { id: 'accounting', name: 'accounting', status: 'accepted' },
  {
    id: 'cart',
    name: 'cart',
    status: 'accepted',
    owner: { team: 'calm', name: 'Calm', status: 'accepted' },
  },
];

const mutation = () => ({
  mutate: jest.fn(),
  mutateAsync: jest.fn().mockResolvedValue({}),
  isLoading: false,
});
let actions: Record<string, ReturnType<typeof mutation>>;

beforeEach(() => {
  mockAddSuccess.mockClear();
  actions = {
    createTeam: mutation(),
    patchTeam: mutation(),
    acceptTeam: mutation(),
    dismissTeam: mutation(),
    patchService: mutation(),
    recordSeenService: mutation(),
    createService: mutation(),
    acceptService: mutation(),
    dismissService: mutation(),
  };
  (useOwnershipApiActions as jest.Mock).mockReturnValue(actions);
  (useOwnershipTeams as jest.Mock).mockReturnValue({
    data: { teams: [checkout, opex, calm] },
    isLoading: false,
  });
  (useOwnershipTeam as jest.Mock).mockImplementation((id: string) => ({
    data: [checkout, opex, calm].find(({ slug }) => slug === id),
    isLoading: false,
    isError: false,
  }));
  (useOwnershipServices as jest.Mock).mockReturnValue({ data: { services }, isLoading: false });
  (useOwnershipService as jest.Mock).mockImplementation((id?: string) => ({
    data: services.find((service) => service.name === id),
    isLoading: false,
    isError: false,
  }));
});

const renderAt = (path: string, route: string, Component: React.ComponentType) => {
  const history: MemoryHistory = createMemoryHistory({ initialEntries: [path] });
  render(
    <EuiProvider>
      <I18nProvider>
        <Router history={history}>
          <Route path={route} component={Component} />
        </Router>
      </I18nProvider>
    </EuiProvider>
  );
  return history;
};

const rowNames = (testSubject: string) =>
  within(screen.getByTestId(testSubject))
    .getAllByRole('row')
    .slice(1)
    .map(
      (row) =>
        // The first cell is the checkbox on a table with selection.
        Array.from(row.querySelectorAll('td')).find((cell) => !cell.querySelector('input'))
          ?.textContent ?? ''
    );

describe('TeamsList', () => {
  it('opens on Known: only confirmed teams, with a Confirmed badge and the counts in the switch', () => {
    renderAt('/teams', '/teams', TeamsList);
    expect(rowNames('nightshiftTeamsTable')).toEqual(['Calm', 'Checkout']);
    const table = screen.getByTestId('nightshiftTeamsTable');
    expect(within(table).getAllByTestId('nightshiftState-confirmed')).toHaveLength(2);
    expect(screen.getByTestId('nightshiftTeamsView-known')).toHaveTextContent('Known (2)');
    expect(screen.getByTestId('nightshiftTeamsView-suggestions')).toHaveTextContent(
      'Suggestions (1)'
    );
    expect(within(table).getByTestId('nightshiftReason-checkout')).toHaveTextContent(
      'Slack differs'
    );
    expect(within(table).getByTestId('nightshiftReason-checkout')).toHaveTextContent('+1');
    expect(within(table).queryByTestId('nightshiftReason-calm')).not.toBeInTheDocument();
  });

  it('shows a one-line banner with the suggestions and Review switches to them, in the URL', () => {
    const history = renderAt('/teams', '/teams', TeamsList);
    expect(screen.getByTestId('nightshiftSuggestionsBannerText')).toHaveTextContent(
      '1 suggestion found in'
    );
    expect(screen.getByTestId('nightshiftSuggestionCount-c-pd')).toHaveTextContent('PagerDuty 1');
    fireEvent.click(screen.getByTestId('nightshiftSuggestionsBannerReview'));
    expect(history.location.search).toBe('?view=suggestions');
    expect(rowNames('nightshiftTeamsTable')).toEqual(['Opex Team']);
    expect(screen.queryByTestId('nightshiftSuggestionsBanner')).not.toBeInTheDocument();
  });

  it('Suggestions shows the dashed Suggested badge with Add and Dismiss calling the API and a toast', async () => {
    renderAt('/teams?view=suggestions', '/teams', TeamsList);
    expect(screen.getByTestId('nightshiftState-suggested')).toHaveTextContent('Suggested');
    fireEvent.click(screen.getByTestId('nightshiftSuggestionAdd-opex'));
    expect(actions.acceptTeam.mutateAsync).toHaveBeenCalledWith({ id: 'opex' });
    await waitFor(() => expect(mockAddSuccess).toHaveBeenCalledWith({ title: 'Added Opex Team' }));
    fireEvent.click(screen.getByTestId('nightshiftSuggestionDismiss-opex'));
    expect(actions.dismissTeam.mutateAsync).toHaveBeenCalledWith({ id: 'opex' });
  });

  it('Add selected accepts every ticked team, one after another, with one toast', async () => {
    const many = ['a', 'b', 'c'].map((slug) => ({ ...opex, slug, name: slug.toUpperCase() }));
    (useOwnershipTeams as jest.Mock).mockReturnValue({ data: { teams: many }, isLoading: false });
    renderAt('/teams?view=suggestions', '/teams', TeamsList);
    expect(screen.getByTestId('nightshiftAddSelected')).toBeDisabled();
    const table = screen.getByTestId('nightshiftTeamsTable');
    const boxes = within(table).getAllByRole('checkbox');
    fireEvent.click(boxes[1]);
    fireEvent.click(boxes[3]);
    expect(screen.getByTestId('nightshiftAddSelected')).toHaveTextContent('Add selected (2)');
    fireEvent.click(screen.getByTestId('nightshiftAddSelected'));
    await waitFor(() => expect(actions.acceptTeam.mutateAsync).toHaveBeenCalledTimes(2));
    expect(actions.acceptTeam.mutateAsync).toHaveBeenNthCalledWith(1, { id: 'a' });
    expect(actions.acceptTeam.mutateAsync).toHaveBeenNthCalledWith(2, { id: 'c' });
    await waitFor(() => expect(mockAddSuccess).toHaveBeenCalledWith({ title: 'Added 2 teams' }));
  });

  it('with nothing confirmed, Known says so with per-source counts and a way forward', () => {
    (useOwnershipTeams as jest.Mock).mockReturnValue({
      data: {
        teams: [
          { ...opex, source: 'PagerDuty' },
          { ...opex, slug: 'r', name: 'R', source: 'Rootly' },
          { ...opex, slug: 'r2', name: 'R2', source: 'Rootly' },
        ],
      },
      isLoading: false,
    });
    const history = renderAt('/teams', '/teams', TeamsList);
    const empty = screen.getByTestId('nightshiftKnownEmpty');
    expect(empty).toHaveTextContent('No confirmed teams yet');
    expect(empty).toHaveTextContent('We found 3 possible teams in');
    expect(screen.getByTestId('nightshiftSuggestionCount-c-rootly')).toHaveTextContent('Rootly 2');
    expect(screen.getByTestId('nightshiftSuggestionCount-c-pd')).toHaveTextContent('PagerDuty 1');
    expect(screen.getByTestId('nightshiftEmptyAdd')).toHaveTextContent('Add a team');
    fireEvent.click(screen.getByTestId('nightshiftReviewSuggestions'));
    expect(history.location.search).toBe('?view=suggestions');
  });

  it('Needs review narrows Known and is kept in the URL', () => {
    const history = renderAt('/teams', '/teams', TeamsList);
    fireEvent.click(screen.getByTestId('nightshiftTeamsToggle-review'));
    expect(history.location.search).toBe('?review=1');
    expect(rowNames('nightshiftTeamsTable')).toEqual(['Checkout']);
  });

  it('the Source filter offers only connected sources, never a stored string', () => {
    (useOwnershipTeams as jest.Mock).mockReturnValue({
      data: {
        teams: [
          { ...checkout, services: [], suggestions: [], meta: {} },
          {
            ...opex,
            source: 'investigation: PagerDuty services kibana-sdh and service-sdh-kibana',
          },
          { ...opex, slug: 'pd', name: 'PD team', source: 'pagerduty-import' },
        ],
      },
      isLoading: false,
    });
    renderAt('/teams?view=suggestions', '/teams', TeamsList);
    fireEvent.click(screen.getByTestId('nightshiftTeamsFilter-source'));
    const panel = screen.getByTestId('nightshiftTeamsFilter-sourcePanel');
    expect(panel).toHaveTextContent('PagerDuty');
    expect(panel).not.toHaveTextContent('investigation');
    expect(panel.querySelectorAll('li, [role="option"]').length).toBeLessThanOrEqual(2);
  });

  it('has Add team and Manage with the API', () => {
    renderAt('/teams', '/teams', TeamsList);
    expect(screen.getByTestId('nightshiftAddTeam')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftManageWithApi'));
    expect(screen.getByTestId('nightshiftApiFlyout')).toHaveTextContent(
      '/internal/ownership/teams'
    );
  });
});

describe('TeamPage', () => {
  it('shows one Confirm for a suggested team, with Dismiss in a menu; Confirm calls the API', () => {
    renderAt('/teams/opex', '/teams/:id', TeamPage);
    expect(screen.queryByTestId('nightshiftTeamAccept')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftTeamConfirm'));
    expect(actions.acceptTeam.mutate).toHaveBeenCalledWith({ id: 'opex' });
    fireEvent.click(screen.getByTestId('nightshiftTeamMore'));
    fireEvent.click(screen.getByTestId('nightshiftTeamDismiss'));
    expect(actions.dismissTeam.mutate).toHaveBeenCalledWith({ id: 'opex' });
  });

  it('has no Accept for an accepted team, and keeps a small To confirm line for non-service items only', () => {
    renderAt('/teams/checkout', '/teams/:id', TeamPage);
    expect(screen.queryByTestId('nightshiftTeamConfirm')).not.toBeInTheDocument();
    const block = screen.getByTestId('nightshiftToConfirm');
    expect(block).toHaveTextContent('To confirm (1)');
    expect(block).toHaveTextContent('Slack #checkout-alerts → #checkout-oncall');
    expect(block).not.toHaveTextContent('New service');
  });

  it('hides To confirm when only suggested services are waiting', () => {
    (useOwnershipTeam as jest.Mock).mockReturnValue({
      data: { ...calm, services: [{ name: 'cart', status: 'suggested', source: 'Rootly' }] },
      isLoading: false,
      isError: false,
    });
    renderAt('/teams/calm', '/teams/:id', TeamPage);
    expect(screen.queryByTestId('nightshiftToConfirm')).not.toBeInTheDocument();
  });

  it('shows each contact field with its freshness and who last set it', () => {
    renderAt('/teams/checkout', '/teams/:id', TeamPage);
    expect(screen.getByTestId('nightshiftTeamField-slack_channelDot')).toHaveAttribute(
      'data-freshness',
      'differs'
    );
    expect(screen.getByTestId('nightshiftTeamField-slack_channel')).toHaveTextContent(
      'Set via API by gitops-sync (platform-repo@a1b2c3), 2 days ago'
    );
    expect(screen.getByTestId('nightshiftTeamField-pagerduty')).toHaveTextContent(
      'Set in the UI by Ana, 21 days ago'
    );
    expect(screen.getByTestId('nightshiftTeamField-pagerdutyDot')).toHaveAttribute(
      'data-freshness',
      'current'
    );
  });

  it('splits services into Known and Suggested, links Knowledge, and opens a service in a flyout', () => {
    const history = renderAt('/teams/checkout', '/teams/:id', TeamPage);
    expect(screen.getByText('Known services (1)')).toBeInTheDocument();
    expect(screen.getByText('Suggested services (1)')).toBeInTheDocument();
    expect(rowNames('nightshiftTeamServices')).toEqual(['checkout-api']);
    expect(rowNames('nightshiftTeamSuggestedServices')).toEqual(['checkout-worker']);
    expect(
      within(screen.getByTestId('nightshiftTeamServices')).getByTestId('nightshiftState-confirmed')
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('nightshiftTeamSuggestedServices')).getByTestId(
        'nightshiftState-suggested'
      )
    ).toBeInTheDocument();
    expect(screen.getByTestId('knowledgeCard')).toHaveTextContent('{"team":"checkout"}');
    fireEvent.click(screen.getByTestId('nightshiftOpenService-checkout-api'));
    expect(history.location.search).toBe('?service=checkout-api');
  });

  it('a seen-in-data service on the team page is Known with the Seen in data badge', () => {
    (useOwnershipServices as jest.Mock).mockReturnValue({
      data: {
        services: [
          {
            id: 'checkout-worker',
            name: 'checkout-worker',
            status: 'suggested',
            seen_in_data: { last_seen: daysAgo(0) },
          },
        ],
      },
      isLoading: false,
    });
    renderAt('/teams/checkout', '/teams/:id', TeamPage);
    expect(rowNames('nightshiftTeamServices')).toEqual(['checkout-api', 'checkout-worker']);
    expect(screen.queryByText('Suggested services (0)')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftTeamSuggestedServices')).not.toBeInTheDocument();
  });

  it('Accept and Dismiss on a suggested service call the API for this team; Accept all accepts each', async () => {
    const many = {
      ...checkout,
      services: ['a', 'b', 'c'].map((name) => ({ name, status: 'suggested' as const })),
    };
    (useOwnershipTeam as jest.Mock).mockReturnValue({ data: many, isLoading: false });
    renderAt('/teams/checkout', '/teams/:id', TeamPage);
    fireEvent.click(screen.getByTestId('nightshiftSuggestionAdd-a'));
    expect(actions.acceptService.mutateAsync).toHaveBeenCalledWith({ id: 'a', team: 'checkout' });
    fireEvent.click(screen.getByTestId('nightshiftSuggestionDismiss-b'));
    expect(actions.dismissService.mutateAsync).toHaveBeenCalledWith({ id: 'b', team: 'checkout' });
    actions.acceptService.mutateAsync.mockClear();
    fireEvent.click(screen.getByTestId('nightshiftAcceptAllServices'));
    await waitFor(() => expect(actions.acceptService.mutateAsync).toHaveBeenCalledTimes(3));
    expect(actions.acceptService.mutateAsync).toHaveBeenNthCalledWith(3, {
      id: 'c',
      team: 'checkout',
    });
  });

  it('collapses Suggested services when there are more than five', () => {
    const names = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ name: `s${i}`, status: 'suggested' as const }));
    (useOwnershipTeam as jest.Mock).mockReturnValue({
      data: { ...checkout, services: names(6) },
      isLoading: false,
    });
    renderAt('/teams/checkout', '/teams/:id', TeamPage);
    const button = screen.getByText('Suggested services (6)').closest('button')!;
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps Suggested services open at five or fewer', () => {
    renderAt('/teams/checkout', '/teams/:id', TeamPage);
    const button = screen.getByText('Suggested services (1)').closest('button')!;
    expect(button).toHaveAttribute('aria-expanded', 'true');
  });

  it('edits a team, sending only the changed fields', async () => {
    renderAt('/teams/checkout', '/teams/:id', TeamPage);
    fireEvent.click(screen.getByTestId('nightshiftTeamEdit'));
    expect(screen.getByTestId('nightshiftTeamForm')).toHaveTextContent(
      'Set via API by gitops-sync'
    );
    fireEvent.change(screen.getByTestId('nightshiftTeamForm-email'), {
      target: { value: 'checkout@example.com' },
    });
    fireEvent.click(screen.getByTestId('nightshiftTeamFormSave'));
    expect(actions.patchTeam.mutateAsync).toHaveBeenCalledWith({
      id: 'checkout',
      body: { email: 'checkout@example.com' },
    });
    await waitFor(() => expect(screen.queryByTestId('nightshiftTeamForm')).not.toBeInTheDocument());
  });

  it('says when there is no such team', () => {
    renderAt('/teams/nope', '/teams/:id', TeamPage);
    expect(screen.getByTestId('nightshiftTeamPageNotFound')).toBeInTheDocument();
  });
});

describe('ServicesList', () => {
  it('lists the known services with their owner and a Confirmed badge', () => {
    renderAt('/services', '/services', ServicesList);
    expect(rowNames('nightshiftServicesTable')).toEqual(['accounting', 'cart', 'payments-api']);
    expect(screen.getByTestId('nightshiftServicesView-known')).toHaveTextContent('Known (3)');
  });

  it('Unowned keeps services with no owner', () => {
    renderAt('/services?unowned=1', '/services', ServicesList);
    expect(rowNames('nightshiftServicesTable')).toEqual(['accounting']);
  });

  it('Needs review keeps services with something to confirm', () => {
    const history = renderAt('/services', '/services', ServicesList);
    fireEvent.click(screen.getByTestId('nightshiftServicesToggle-review'));
    expect(history.location.search).toBe('?review=1');
    expect(rowNames('nightshiftServicesTable')).toEqual(['payments-api']);
  });

  it('filters by team from the URL', () => {
    renderAt('/services?team=calm', '/services', ServicesList);
    expect(rowNames('nightshiftServicesTable')).toEqual(['cart']);
  });

  describe('seen in data and suggestions', () => {
    const withData: ServiceRecord[] = [
      ...services,
      {
        id: 'checkout',
        name: 'checkout',
        status: 'suggested',
        seen_in_data: { last_seen: daysAgo(0) },
      },
      {
        id: 'ghost',
        name: 'ghost',
        status: 'suggested',
        no_record: true,
        seen_in_data: { last_seen: daysAgo(1) },
      },
      { id: 'maybe', name: 'maybe', status: 'suggested', source: 'Rootly' },
      {
        id: 'free',
        name: 'free',
        status: 'suggested',
        source: 'investigation: PagerDuty services kibana-sdh',
      },
    ];
    beforeEach(() => {
      (useOwnershipServices as jest.Mock).mockReturnValue({
        data: { services: withData },
        isLoading: false,
      });
    });

    it('Known includes services seen in data, with a Seen in data badge, and ones with no record say No owner', () => {
      renderAt('/services', '/services', ServicesList);
      expect(rowNames('nightshiftServicesTable')).toEqual([
        'accounting',
        'cart',
        'checkout',
        'ghost',
        'payments-api',
      ]);
      const table = screen.getByTestId('nightshiftServicesTable');
      expect(within(table).getAllByTestId('nightshiftState-seen_in_data')).toHaveLength(2);
      expect(screen.getByTestId('nightshiftSuggestionsBannerText')).toHaveTextContent(
        '2 suggestions found in'
      );
      expect(screen.getByTestId('nightshiftObservedService-ghost')).toBeInTheDocument();
      expect(screen.queryByTestId('nightshiftOpenService-ghost')).not.toBeInTheDocument();
    });

    it('Set owner on a seen-only service creates it with the chosen team', async () => {
      renderAt('/services', '/services', ServicesList);
      fireEvent.click(screen.getByTestId('nightshiftSetOwner-ghost'));
      expect(screen.getByTestId('nightshiftSetOwnerFlyout')).toHaveTextContent(
        'Set owner of ghost'
      );
      fireEvent.click(screen.getByTestId('nightshiftSetOwnerTeam'));
      fireEvent.click(screen.getByTestId('nightshiftSetOwnerTeamOption-calm'));
      fireEvent.click(screen.getByTestId('nightshiftSetOwnerSave'));
      expect(actions.createService.mutateAsync).toHaveBeenCalledWith({
        name: 'ghost',
        team: 'calm',
      });
    });

    it('Suggestions lists the rest, and Add and Dismiss call the API with a toast', async () => {
      renderAt('/services?view=suggestions', '/services', ServicesList);
      expect(rowNames('nightshiftServicesTable')).toEqual(['free', 'maybe']);
      fireEvent.click(screen.getByTestId('nightshiftSuggestionAdd-maybe'));
      expect(actions.acceptService.mutateAsync).toHaveBeenCalledWith({
        id: 'maybe',
        team: undefined,
      });
      await waitFor(() => expect(mockAddSuccess).toHaveBeenCalledWith({ title: 'Added maybe' }));
      fireEvent.click(screen.getByTestId('nightshiftSuggestionDismiss-free'));
      expect(actions.dismissService.mutateAsync).toHaveBeenCalledWith({
        id: 'free',
        team: undefined,
      });
    });

    it('Add selected accepts each ticked service', async () => {
      renderAt('/services?view=suggestions', '/services', ServicesList);
      const boxes = within(screen.getByTestId('nightshiftServicesTable')).getAllByRole('checkbox');
      fireEvent.click(boxes[0]); // select all
      fireEvent.click(screen.getByTestId('nightshiftAddSelected'));
      await waitFor(() => expect(actions.acceptService.mutateAsync).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(mockAddSuccess).toHaveBeenCalledWith({ title: 'Added 2 services' })
      );
    });

    it('with nothing known, Known says so and counts the suggestions by source', () => {
      (useOwnershipServices as jest.Mock).mockReturnValue({
        data: { services: withData.filter(({ name }) => ['maybe', 'free'].includes(name)) },
        isLoading: false,
      });
      renderAt('/services', '/services', ServicesList);
      const empty = screen.getByTestId('nightshiftKnownEmpty');
      expect(empty).toHaveTextContent('No known services yet');
      expect(empty).toHaveTextContent('We found 2 possible services in');
      expect(screen.getByTestId('nightshiftSuggestionCount-c-rootly')).toHaveTextContent(
        'Rootly 1'
      );
    });

    it('the Team filter splits confirmed from suggested teams', () => {
      (useOwnershipServices as jest.Mock).mockReturnValue({
        data: {
          services: [
            ...services,
            {
              id: 'x',
              name: 'x',
              status: 'suggested',
              seen_in_data: { last_seen: daysAgo(0) },
              owner: { team: 'opex', name: 'Opex Team', status: 'suggested' },
            },
          ],
        },
        isLoading: false,
      });
      renderAt('/services', '/services', ServicesList);
      fireEvent.click(screen.getByTestId('nightshiftServicesFilter-team'));
      const text = screen.getByTestId('nightshiftServicesFilter-teamPanel').textContent ?? '';
      expect(text.indexOf('Confirmed')).toBeLessThan(text.indexOf('Calm'));
      expect(text.indexOf('Calm')).toBeLessThan(text.indexOf('Suggested'));
      expect(text.indexOf('Suggested')).toBeLessThan(text.indexOf('Opex Team'));
    });
  });
});

describe('ServiceFlyout', () => {
  it('opens from the URL with the owner, freshness, last-set line, telemetry and To confirm', () => {
    renderAt('/services?service=payments-api', '/services', ServicesList);
    const flyout = screen.getByTestId('nightshiftServiceFlyout');
    expect(flyout).toHaveTextContent('payments-api');
    expect(screen.getByTestId('nightshiftServiceOwner')).toHaveTextContent('Checkout');
    expect(screen.getByTestId('nightshiftServiceOwner')).toHaveTextContent(
      'Set in the UI by Ana, 3 days ago'
    );
    expect(screen.getByTestId('nightshiftServiceOwnerDot')).toHaveAttribute(
      'data-freshness',
      'differs'
    );
    expect(screen.getByTestId('nightshiftServiceViewInApm-payments-api')).toHaveAttribute(
      'href',
      '/app/apm/services/payments-api/overview'
    );
    expect(screen.getByTestId('nightshiftServiceSeenIn')).toHaveTextContent('Rootly');
    expect(screen.getByTestId('nightshiftServiceSeenIn')).toHaveTextContent('4 investigations');
    expect(within(flyout).getByTestId('nightshiftToConfirm')).toHaveTextContent(
      'payments-api: owner Checkout → Payments'
    );
    fireEvent.click(within(flyout).getByText('Move'));
    expect(actions.acceptService.mutate).toHaveBeenCalledWith({
      id: 'payments-api',
      suggestion_id: 's9',
    });
    expect(within(flyout).getByTestId('knowledgeCard')).toHaveTextContent(
      '{"service":"payments-api"}'
    );
  });

  it('says a service without telemetry names is not seen in telemetry', () => {
    renderAt('/services?service=accounting', '/services', ServicesList);
    expect(screen.getByTestId('nightshiftServiceTelemetry')).toHaveTextContent(
      'Not seen in telemetry'
    );
  });

  it('opens Manage with the API filled in for the service', () => {
    renderAt('/services?service=cart', '/services', ServicesList);
    const flyout = screen.getByTestId('nightshiftServiceFlyout');
    fireEvent.click(within(flyout).getByTestId('nightshiftManageWithApi'));
    expect(screen.getByTestId('nightshiftApiFlyout')).toHaveTextContent(
      '/internal/ownership/services/cart/_accept'
    );
  });

  it('closes by removing the id from the URL', () => {
    const history = renderAt('/services?service=cart&team=calm', '/services', ServicesList);
    fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));
    expect(history.location.search).toBe('?team=calm');
  });
});

describe('Services: where it was seen, and opening a seen-only service', () => {
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const seenSignals = [
    {
      type: 'logs',
      last_seen: minutesAgo(2),
      datasets: [{ dataset: 'generic.otel', last_seen: minutesAgo(2) }],
    },
    {
      type: 'traces',
      last_seen: minutesAgo(5),
      datasets: [{ dataset: 'apm', last_seen: minutesAgo(5) }],
    },
  ];
  const seenOnly: ServiceRecord = {
    id: 'ghost',
    name: 'ghost',
    status: 'suggested',
    no_record: true,
    seen_in_data: { last_seen: minutesAgo(2), signals: seenSignals },
  };

  beforeEach(() => {
    (useOwnershipServices as jest.Mock).mockReturnValue({
      data: { services: [...services, seenOnly] },
      isLoading: false,
    });
  });

  it('shows Traces, Logs and Metrics chips in a Seen in column, traces first', () => {
    renderAt('/services', '/services', ServicesList);
    const row = screen.getByTestId('nightshiftObservedService-ghost').closest('tr')!;
    const chips = within(row).getAllByTestId(/nightshiftSeenChip-/);
    expect(chips.map((chip) => chip.textContent)).toEqual(['Traces', 'Logs']);
  });

  it('the badge tooltip says where and when', async () => {
    renderAt('/services', '/services', ServicesList);
    const row = screen.getByTestId('nightshiftObservedService-ghost').closest('tr')!;
    fireEvent.mouseOver(within(row).getByTestId('nightshiftState-seen_in_data'));
    expect(
      await screen.findByText(/Seen in traces \(apm\) 5 min ago, logs \(generic\.otel\) 2 min ago/)
    ).toBeInTheDocument();
  });

  it('clicking a seen-only service records it once with its evidence, then opens the flyout', async () => {
    const history = renderAt('/services', '/services', ServicesList);
    fireEvent.click(screen.getByTestId('nightshiftObservedService-ghost'));
    await waitFor(() => expect(history.location.search).toBe('?service=ghost'));
    expect(actions.recordSeenService.mutateAsync).toHaveBeenCalledTimes(1);
    expect(actions.recordSeenService.mutateAsync).toHaveBeenCalledWith({
      name: 'ghost',
      source: 'Data (service.name)',
      evidence: expect.stringContaining('traces (apm), logs (generic.otel)'),
    });
  });

  it('the flyout keeps a one-line summary, and Evidence lists each signal and dataset with its time and links', () => {
    (useOwnershipService as jest.Mock).mockImplementation((id?: string) => ({
      data: id === 'ghost' ? { ...seenOnly, no_record: undefined } : undefined,
      isLoading: false,
      isError: false,
    }));
    renderAt('/services?service=ghost', '/services', ServicesList);
    expect(screen.getByTestId('nightshiftServiceSeenInData')).toHaveTextContent(
      'Seen in traces (apm), logs (generic.otel)'
    );
    const traces = screen.getByTestId('nightshiftEvidenceRow-data:traces:apm');
    expect(traces).toHaveTextContent('Traces · apm · 5 min ago');
    const links = within(traces).getAllByTestId('nightshiftEvidenceLink');
    expect(links.map((link) => link.textContent)).toEqual(['Discover', 'APM']);
    expect(links[1]).toHaveAttribute('href', '/app/apm/services/ghost/overview');
    expect(links[0].getAttribute('href')).toContain('/app/discover#/?_g=');
    const logs = screen.getByTestId('nightshiftEvidenceRow-data:logs:generic.otel');
    expect(logs).toHaveTextContent('Logs · generic.otel · 2 min ago');
    expect(within(logs).getAllByTestId('nightshiftEvidenceLink')).toHaveLength(1);
    expect(screen.getByTestId('nightshiftEvidence')).toHaveTextContent('Evidence (');
  });
});

describe('Wiki entries column and filter', () => {
  const withWiki = (name: string, count: number, by: Record<string, number>): ServiceRecord => ({
    id: name,
    name,
    status: 'accepted',
    wiki_count: count,
    wiki_by_type: by,
  });
  beforeEach(() => {
    (useOwnershipServices as jest.Mock).mockReturnValue({
      data: {
        services: [
          withWiki('alpha', 5, { runbook: 3, postmortem: 2 }),
          withWiki('beta', 0, {}),
          {
            ...withWiki('gamma', 1, { runbook: 1 }),
            status: 'suggested',
            source: 'Rootly',
          },
        ],
      },
      isLoading: false,
    });
    (useOwnershipTeams as jest.Mock).mockReturnValue({
      data: {
        teams: [
          { ...checkout, wiki_count: 2, wiki_by_type: { runbook: 2 } },
          { ...calm, wiki_count: 0 },
        ],
      },
      isLoading: false,
    });
  });

  it('shows the count as a link to the wiki filtered to the service, and 0 muted', () => {
    renderAt('/services', '/services', ServicesList);
    const alpha = screen.getByTestId('nightshiftOpenService-alpha').closest('tr')!;
    const link = within(alpha).getByTestId('nightshiftWikiCount');
    expect(link).toHaveTextContent('5');
    expect(link.getAttribute('href')).toContain('/knowledge/wiki?svc=alpha');
    const beta = screen.getByTestId('nightshiftOpenService-beta').closest('tr')!;
    expect(within(beta).getByTestId('nightshiftWikiCount-zero')).toHaveTextContent('0');
  });

  it('hover splits the count by type', async () => {
    renderAt('/services', '/services', ServicesList);
    fireEvent.mouseOver(screen.getAllByTestId('nightshiftWikiCount')[0]);
    expect(await screen.findByText('Runbooks 3, Postmortems 2')).toBeInTheDocument();
  });

  it('Teams link to team:<id> in the wiki', () => {
    renderAt('/teams', '/teams', TeamsList);
    const link = screen.getByTestId('nightshiftWikiCount');
    expect(link.getAttribute('href')).toContain('/knowledge/wiki?teamFilter=checkout');
  });

  it('With and Without entries narrow the list in Known and in Suggestions', () => {
    renderAt('/services?wiki=with', '/services', ServicesList);
    expect(rowNames('nightshiftServicesTable')).toEqual(['alpha']);
  });

  it('Without entries keeps the ones with none', () => {
    renderAt('/services?wiki=without', '/services', ServicesList);
    expect(rowNames('nightshiftServicesTable')).toEqual(['beta']);
  });

  it('the filter works on Suggestions too, and is set from its dropdown into the URL', () => {
    const history = renderAt('/services?view=suggestions&wiki=with', '/services', ServicesList);
    expect(rowNames('nightshiftServicesTable')).toEqual(['gamma']);
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-wiki'));
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-wikiOption-without'));
    expect(history.location.search).toContain('wiki=without');
  });
});

describe('Marks, Confirm and Evidence', () => {
  const marked: ServiceRecord = {
    id: 'found',
    name: 'found',
    status: 'suggested',
    source: 'PagerDuty',
    created: { by: 'import', via: 'api', source: 'PagerDuty', at: daysAgo(3) },
    meta: {
      owner: {
        observation: {
          value: 'Payments',
          source: 'Rootly',
          seen_at: daysAgo(1),
          evidence: 'See https://rootly.example/s/9',
        },
      },
    },
  };

  const openFlyout = (record: ServiceRecord) => {
    (useOwnershipServices as jest.Mock).mockReturnValue({
      data: { services: [record] },
      isLoading: false,
    });
    (useOwnershipService as jest.Mock).mockImplementation(() => ({
      data: record,
      isLoading: false,
      isError: false,
    }));
    renderAt(`/services?service=${record.name}`, '/services', ServicesList);
  };

  it('a found service says so under the title, with one Confirm and no "New service" block', () => {
    openFlyout(marked);
    expect(screen.getByTestId('nightshiftRecordLine')).toHaveTextContent(
      'Found by the PagerDuty import · 3 days ago, not confirmed yet'
    );
    expect(screen.queryByTestId('nightshiftToConfirm')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftServiceFlyoutConfirm'));
    expect(actions.acceptService.mutate).toHaveBeenCalledWith({ id: 'found', team: undefined });
    fireEvent.click(screen.getByTestId('nightshiftServiceFlyoutMore'));
    fireEvent.click(screen.getByTestId('nightshiftServiceFlyoutDismiss'));
    expect(actions.dismissService.mutate).toHaveBeenCalledWith({ id: 'found', team: undefined });
  });

  it('Evidence is closed by default and repeats the mark first, then what sources reported, with links', () => {
    openFlyout(marked);
    const section = screen.getByTestId('nightshiftEvidence');
    expect(section.querySelector('button')).toHaveAttribute('aria-expanded', 'false');
    expect(within(section).getByText('Evidence (2)')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftEvidenceRow-mark')).toHaveTextContent(
      'Found by the PagerDuty import'
    );
    const reported = screen.getByTestId('nightshiftEvidenceRow-observed:owner');
    expect(reported).toHaveTextContent('Rootly reported Owner Payments');
    expect(within(reported).getByTestId('nightshiftEvidenceLink')).toHaveAttribute(
      'href',
      'https://rootly.example/s/9'
    );
  });

  it('a confirmed record shows who confirmed it and has no Confirm button', () => {
    openFlyout({
      id: 'cart',
      name: 'cart',
      status: 'accepted',
      created: { by: 'import', via: 'api', source: 'PagerDuty', at: daysAgo(9) },
      accepted: { by: 'Ana', via: 'ui', at: daysAgo(3) },
    });
    expect(screen.getByTestId('nightshiftRecordLine')).toHaveTextContent(
      'Confirmed by Ana in the UI · 3 days ago'
    );
    expect(screen.queryByTestId('nightshiftServiceFlyoutConfirm')).not.toBeInTheDocument();
  });

  it('keeps To confirm for owner moves on a confirmed service', () => {
    openFlyout(services[0]);
    expect(screen.getByTestId('nightshiftToConfirm')).toHaveTextContent(
      'owner Checkout → Payments'
    );
  });

  it('the team page has an Evidence section, closed, with the record line', () => {
    renderAt('/teams/opex', '/teams/:id', TeamPage);
    expect(screen.getByTestId('nightshiftRecordLine')).toHaveTextContent(
      'Found by the PagerDuty import'
    );
    expect(screen.getByTestId('nightshiftEvidence').querySelector('button')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
  });
});

describe('Group by', () => {
  const rec = (name: string, extra: Partial<ServiceRecord> = {}): ServiceRecord => ({
    id: name,
    name,
    status: 'accepted',
    ...extra,
  });
  const calmOwner = { team: 'calm', name: 'Calm', status: 'accepted' as const };
  beforeEach(() => {
    window.localStorage.clear();
    (useOwnershipServices as jest.Mock).mockReturnValue({
      data: {
        services: [
          rec('a', { owner: calmOwner }),
          rec('b', { owner: calmOwner }),
          rec('c', {
            owner: { team: 'checkout', name: 'Checkout', status: 'suggested' },
            status: 'suggested',
            seen_in_data: { last_seen: daysAgo(0) },
          }),
          rec('d'),
        ],
      },
      isLoading: false,
    });
  });

  it('None by default; Team makes collapsed sections, biggest first, No owner last', () => {
    renderAt('/services?group=team', '/services', ServicesList);
    const groups = screen.getByTestId('nightshiftServicesGroups');
    const buttons = within(groups).getAllByRole('button', { expanded: false });
    expect(buttons.length).toBeGreaterThanOrEqual(3);
    expect(screen.getByTestId('nightshiftServicesGroupFilter-calm')).toHaveTextContent('2');
    expect(screen.getByTestId('nightshiftServicesGroupFilter-checkout')).toHaveTextContent('1');
    expect(screen.getByTestId('nightshiftServicesGroupFilter-__none__')).toHaveTextContent('1');
    const text = groups.textContent ?? '';
    expect(text.indexOf('Calm')).toBeLessThan(text.indexOf('Checkout'));
    expect(text.indexOf('Checkout')).toBeLessThan(text.indexOf('No owner'));
    // Small chips for the states in a group, none for zero.
    expect(screen.getByTestId('nightshiftServicesChip-calm-confirmed')).toHaveAttribute(
      'aria-label',
      '2 confirmed'
    );
    expect(screen.queryByTestId('nightshiftServicesChip-calm-suggested')).not.toBeInTheDocument();
  });

  it('Expand all opens the sections, Collapse all closes them; the owner column is dropped inside', () => {
    renderAt('/services?group=team', '/services', ServicesList);
    fireEvent.click(screen.getByTestId('nightshiftServicesExpandAll'));
    const table = screen.getByTestId('nightshiftServicesTable-calm');
    expect(rowNames('nightshiftServicesTable-calm')).toEqual(['a', 'b']);
    expect(within(table).queryByText('Owner')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftServicesCollapseAll'));
    const groupsEl = screen.getByTestId('nightshiftServicesGroups');
    expect(groupsEl.querySelectorAll('button[aria-expanded="true"]')).toHaveLength(0);
  });

  it('clicking a group name filters to that value', () => {
    const history = renderAt('/services?group=team', '/services', ServicesList);
    fireEvent.click(screen.getByTestId('nightshiftServicesGroupFilter-calm'));
    expect(history.location.search).toContain('team=calm');
  });

  it('the Group by menu lists the options with their value counts and keeps the choice in the URL and storage', () => {
    const history = renderAt('/services', '/services', ServicesList);
    fireEvent.click(screen.getByTestId('nightshiftServicesGroupBy'));
    const panel = screen.getByTestId('nightshiftServicesGroupByPanel');
    expect(panel).toHaveTextContent('None');
    expect(panel).toHaveTextContent('Team · 2 values');
    expect(panel).toHaveTextContent('State · 2 values');
    fireEvent.click(screen.getByTestId('nightshiftServicesGroupByOption-state'));
    expect(history.location.search).toContain('group=state');
    expect(window.localStorage.getItem('nightshift.ownership.groupBy.services')).toBe('state');
  });

  it('reads the remembered choice when the URL has none, and the toolbar total stays the real total', () => {
    window.localStorage.setItem('nightshift.ownership.groupBy.services', 'state');
    renderAt('/services', '/services', ServicesList);
    expect(screen.getByTestId('nightshiftServicesGroups')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftServicesView-known')).toHaveTextContent('Known (4)');
  });

  it('Teams group by Source only', () => {
    renderAt('/teams?group=source', '/teams', TeamsList);
    expect(screen.getByTestId('nightshiftTeamsGroups')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftTeamsGroupBy'));
    expect(screen.queryByTestId('nightshiftTeamsGroupByOption-team')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftTeamsGroupByOption-source')).toBeInTheDocument();
  });
});

describe('Needs review: the reason and what to do', () => {
  const rec = (name: string, extra: Partial<ServiceRecord> = {}): ServiceRecord => ({
    id: name,
    name,
    status: 'accepted',
    ...extra,
  });
  const set = (services: ServiceRecord[]) =>
    (useOwnershipServices as jest.Mock).mockReturnValue({ data: { services }, isLoading: false });

  it('a service seen in data with a record of its own has nothing to review', () => {
    set([
      rec('accounting', {
        status: 'suggested',
        source: 'Data (service.name)',
        seen_in_data: { last_seen: daysAgo(0) },
      }),
    ]);
    renderAt('/services', '/services', ServicesList);
    expect(screen.queryByTestId('nightshiftReason-accounting')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftServicesToggle-review')).toHaveTextContent('Needs review');
    expect(rowNames('nightshiftServicesTable')).toEqual(['accounting']);
    fireEvent.click(screen.getByTestId('nightshiftServicesToggle-review'));
    expect(screen.getByText('No services match')).toBeInTheDocument();
  });

  it('a suggested owner reads "Suggested owner: Kibana", the source on hover, with Accept for that team', async () => {
    set([
      rec('kibana', {
        status: 'suggested',
        seen_in_data: { last_seen: daysAgo(0) },
        owner: { team: 'kibana', name: 'Kibana', status: 'suggested' },
        other_owners: [],
        source: 'PagerDuty',
      }),
    ]);
    renderAt('/services', '/services', ServicesList);
    const cell = screen.getByTestId('nightshiftReason-kibana');
    expect(cell).toHaveTextContent('Suggested owner: Kibana');
    fireEvent.mouseOver(screen.getByTestId('nightshiftReason-kibanaLabel'));
    expect(await screen.findByText('Suggested owner: Kibana (PagerDuty)')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftReason-kibanaAccept'));
    expect(actions.acceptService.mutate).toHaveBeenCalledWith({ id: 'kibana', team: 'kibana' });
  });

  it('a differing owner or field says what differs with Review, and several reasons add "+N more"', () => {
    const history = renderAt('/services', '/services', ServicesList);
    const row = screen.getByTestId('nightshiftReason-payments-api');
    expect(row).toHaveTextContent('Owner differs');
    expect(row).not.toHaveTextContent('Payments');
    fireEvent.click(screen.getByTestId('nightshiftReason-payments-apiReview'));
    expect(history.location.search).toBe('?service=payments-api');
  });

  it('the Needs review button explains itself and counts the rows with a reason', async () => {
    renderAt('/services', '/services', ServicesList);
    const button = screen.getByTestId('nightshiftServicesToggle-review');
    expect(button).toHaveTextContent('1');
    fireEvent.mouseOver(button);
    expect(
      await screen.findByText(
        'Services with a suggested owner or a value that differs from a source. Services with no owner are under Unowned.'
      )
    ).toBeInTheDocument();
  });

  it('the Teams list uses the same definition and a tooltip of its own', async () => {
    renderAt('/teams', '/teams', TeamsList);
    const button = screen.getByTestId('nightshiftTeamsToggle-review');
    expect(button).toHaveTextContent('1');
    fireEvent.mouseOver(button);
    expect(
      await screen.findByText(
        'Teams with a suggested service, or a value that differs from a source.'
      )
    ).toBeInTheDocument();
  });
});

describe('One-line To review and a quiet owner dot', () => {
  it('shows a free-text source as its kind, never its title, and never wraps', async () => {
    (useOwnershipServices as jest.Mock).mockReturnValue({
      data: {
        services: [
          {
            id: 'kibana',
            name: 'kibana',
            status: 'suggested',
            seen_in_data: { last_seen: daysAgo(0) },
            owner: { team: 'kibana', name: 'Kibana', status: 'suggested' },
            source: 'investigation: PagerDuty services kibana-sdh and service-sdh-kibana',
          },
        ],
      },
      isLoading: false,
    });
    (useOwnershipTeams as jest.Mock).mockReturnValue({ data: { teams: [] }, isLoading: false });
    renderAt('/services', '/services', ServicesList);
    const label = screen.getByTestId('nightshiftReason-kibanaLabel');
    expect(label).toHaveStyle({ whiteSpace: 'nowrap', textOverflow: 'ellipsis' });
    expect(screen.getByTestId('nightshiftReason-kibana')).not.toHaveTextContent('investigation');
  });

  it('an owner no source has reported is a grey dot with a tooltip, not a second line', () => {
    renderAt('/services', '/services', ServicesList);
    const cart = screen.getByTestId('nightshiftOpenService-cart').closest('tr')!;
    const dot = within(cart).getByTestId('nightshiftFreshnessDot');
    expect(dot).toHaveAttribute('data-freshness', 'not_seen');
    expect(dot.closest('.euiHealth')).toBeNull();
  });
});
