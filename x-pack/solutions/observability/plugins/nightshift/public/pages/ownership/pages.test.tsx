/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory, type MemoryHistory } from 'history';
import { Route, Router, Routes } from '@kbn/shared-ux-router';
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
import { OBJECT_SECTIONS } from './object_flyout';
import { ServicesList } from './services_list';
import { TeamPage } from './team_page';
import { TeamsList } from './teams_list';

const mockAddSuccess = jest.fn();
const mockNavigateToUrl = jest.fn();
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
  KnowledgeSection: ({ filter }: { filter: object }) => (
    <div data-test-subj="knowledgeCard">{JSON.stringify(filter)}</div>
  ),
}));
jest.mock('../knowledge/wiki/entry_flyout', () => ({
  EntryFlyout: ({ node, onBack }: { node?: { id: string }; onBack?: () => void }) => (
    <div data-test-subj="nightshiftKnowledgeReader">
      {node?.id}
      <button data-test-subj="entryBack" onClick={onBack} />
    </div>
  ),
}));
jest.mock('../knowledge/wiki/use_wiki', () => ({
  useWikiPages: () => ({ data: { pages: [] } }),
}));
jest.mock('../../data/ownership/use_ownership', () => ({
  useTeams: () => ({ data: { teams: [] } }),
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
        navigateToUrl: mockNavigateToUrl,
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

/** The Teams routes as the app has them: `/teams/:id` lands on the list with that team open. */
const renderTeam = (path: string) => {
  const history: MemoryHistory = createMemoryHistory({ initialEntries: [path] });
  render(
    <EuiProvider>
      <I18nProvider>
        <Router history={history}>
          <Routes>
            <Route path="/teams/:id" component={TeamPage} />
            <Route path="/teams" component={TeamsList} />
          </Routes>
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
    // A field that differs and a suggested service: mixed, so the label counts them.
    expect(within(table).getByTestId('nightshiftReason-checkout')).toHaveTextContent(
      '2 things to review'
    );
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
    renderTeam('/teams/opex');
    expect(screen.queryByTestId('nightshiftTeamAccept')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftTeamConfirm'));
    expect(actions.acceptTeam.mutate).toHaveBeenCalledWith({ id: 'opex' });
    fireEvent.click(screen.getByTestId('nightshiftTeamFlyoutMore'));
    fireEvent.click(screen.getByTestId('nightshiftTeamFlyoutDismiss'));
    expect(actions.dismissTeam.mutate).toHaveBeenCalledWith({ id: 'opex' });
  });

  it('has no Accept for an accepted team, and keeps a small To confirm line for non-service items only', () => {
    renderTeam('/teams/checkout');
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
    renderTeam('/teams/calm');
    expect(screen.queryByTestId('nightshiftToConfirm')).not.toBeInTheDocument();
  });

  it('shows each contact field with its freshness and who last set it', () => {
    renderTeam('/teams/checkout');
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
    const history = renderTeam('/teams/checkout');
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
    // A related service opens beside the team, as its child flyout.
    fireEvent.click(screen.getByTestId('nightshiftRelated-service:checkout-api'));
    expect(new URLSearchParams(history.location.search).get('child')).toBe('service:checkout-api');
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
    renderTeam('/teams/checkout');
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
    renderTeam('/teams/checkout');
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
    renderTeam('/teams/checkout');
    const button = screen.getByText('Suggested services (6)').closest('button')!;
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps Suggested services open at five or fewer', () => {
    renderTeam('/teams/checkout');
    const button = screen.getByText('Suggested services (1)').closest('button')!;
    expect(button).toHaveAttribute('aria-expanded', 'true');
  });

  it('edits a team, sending only the changed fields', async () => {
    renderTeam('/teams/checkout');
    fireEvent.click(screen.getByTestId('nightshiftTeamFlyoutEdit'));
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
    renderTeam('/teams/nope');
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
    // Telemetry and the empty "Seen in" row are gone: one Seen in data line, investigations under
    // Related, and where it was reported in Evidence.
    expect(screen.queryByTestId('nightshiftServiceTelemetry')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftServiceSeenIn')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftServiceSeenInData')).toHaveTextContent(
      'Not in service.name in the last 7 days'
    );
    expect(screen.getByTestId('nightshiftServiceInvestigations')).toHaveTextContent(
      '4 investigations'
    );
    expect(screen.getByTestId('nightshiftEvidenceRow-source:Rootly')).toBeInTheDocument();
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

  it('has no Telemetry row, and says when service.name has not had it', () => {
    renderAt('/services?service=accounting', '/services', ServicesList);
    const flyout = screen.getByTestId('nightshiftServiceFlyout');
    expect(within(flyout).queryByText('Telemetry')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftServiceSeenInData')).toHaveTextContent(
      'Not in service.name in the last 7 days'
    );
  });

  it('opens Manage with the API filled in for the service', () => {
    renderAt('/services?service=cart', '/services', ServicesList);
    const flyout = screen.getByTestId('nightshiftServiceFlyout');
    fireEvent.click(within(flyout).getByTestId('nightshiftServiceFlyoutMore'));
    fireEvent.click(screen.getByTestId('nightshiftServiceFlyoutManageWithApi'));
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
      'Traces and logs · 2 min ago'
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

describe('No wiki entry counts on the lists (they made the list slow)', () => {
  it('neither list has a Wiki entries column or filter, and ?wiki= is ignored', () => {
    renderAt('/services?wiki=with', '/services', ServicesList);
    expect(screen.queryByText('Wiki entries')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftServicesFilter-wiki')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftWikiCount')).not.toBeInTheDocument();
    expect(rowNames('nightshiftServicesTable')).toEqual(['accounting', 'cart', 'payments-api']);
    cleanup();
    renderAt('/teams', '/teams', TeamsList);
    expect(screen.queryByText('Wiki entries')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftTeamsFilter-wiki')).not.toBeInTheDocument();
  });

  it("wiki evidence in a flyout comes from the record's own route, not the list", () => {
    const wiki = [{ page_id: 'r1', page_title: 'Cart runbook', source: 'Rootly' }];
    (useOwnershipService as jest.Mock).mockImplementation((id?: string) => ({
      data: { ...services.find((service) => service.name === id)!, wiki_evidence: wiki },
      isLoading: false,
      isError: false,
    }));
    renderAt('/services?service=cart', '/services', ServicesList);
    expect(screen.getByTestId('nightshiftEvidenceRow-wiki:r1:0')).toHaveTextContent('Cart runbook');
    cleanup();
    (useOwnershipTeam as jest.Mock).mockReturnValue({
      data: { ...calm, wiki_evidence: wiki },
      isLoading: false,
      isError: false,
    });
    renderTeam('/teams?team=calm');
    expect(screen.getByTestId('nightshiftEvidenceRow-wiki:r1:0')).toHaveTextContent('Cart runbook');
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

  it('a found service has nothing under its title, one Confirm and no "New service" block', () => {
    openFlyout(marked);
    expect(screen.queryByTestId('nightshiftRecordLine')).not.toBeInTheDocument();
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
    // The mark, one row per source (PagerDuty found it, Rootly reported its owner), the report.
    expect(within(section).getByText('Evidence (4)')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftEvidenceRow-source:PagerDuty')).toHaveTextContent(
      'Found in PagerDuty'
    );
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
    expect(screen.getByTestId('nightshiftEvidenceRow-mark')).toHaveTextContent(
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

  it('the team flyout has an Evidence section, closed, with the record line first', () => {
    renderTeam('/teams/opex');
    expect(screen.getByTestId('nightshiftEvidenceRow-mark')).toHaveTextContent(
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

  it('a suggested owner reads "Suggested owner: Kibana", the source on hover, accepted from the Review popover', async () => {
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
    expect(screen.queryByTestId('nightshiftReason-kibanaAccept')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftReason-kibanaReview'));
    fireEvent.click(await screen.findByTestId('nightshiftReason-kibanaPopoverYes'));
    await waitFor(() =>
      expect(actions.acceptService.mutateAsync).toHaveBeenCalledWith({
        id: 'kibana',
        team: 'kibana',
      })
    );
  });

  it('a differing owner says what differs; Review opens the popover and Open service the flyout', async () => {
    const history = renderAt('/services', '/services', ServicesList);
    const row = screen.getByTestId('nightshiftReason-payments-api');
    expect(row).toHaveTextContent('Owner differs');
    expect(row).not.toHaveTextContent('Payments');
    fireEvent.click(screen.getByTestId('nightshiftReason-payments-apiReview'));
    fireEvent.click(await screen.findByTestId('nightshiftReason-payments-apiOpen'));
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

describe('One object flyout, with child flyouts', () => {
  const sectionsOf = (flyout: HTMLElement) =>
    Array.from(flyout.querySelectorAll('[data-test-subj="nightshiftObjectSection"]')).map(
      (section) => section.getAttribute('data-section')
    );
  const params = (history: MemoryHistory) => new URLSearchParams(history.location.search);
  // EUI's test build renders flyouts as plain dialogs; the header says which level it is.
  const flyoutAt = (level: 'main' | 'child') =>
    document
      .querySelector<HTMLElement>(`[data-flyout-level="${level}"]`)
      ?.closest<HTMLElement>('[role="dialog"]') ?? null;

  it('a team opens as a flyout over the Teams list, with a history entry', () => {
    const history = renderTeam('/teams');
    fireEvent.click(screen.getByTestId('nightshiftOpenTeam-checkout'));
    expect(params(history).get('team')).toBe('checkout');
    expect(history.action).toBe('PUSH');
    expect(screen.getByTestId('nightshiftTeamsList')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftTeamFlyout')).toHaveTextContent('Checkout');
  });

  it('/teams/:id still works: it lands on the list with that team open, keeping #evidence', () => {
    const history = renderTeam('/teams/checkout#evidence');
    expect(history.location.pathname).toBe('/teams');
    expect(params(history).get('team')).toBe('checkout');
    expect(history.location.hash).toBe('#evidence');
    expect(screen.getByTestId('nightshiftTeamsList')).toBeInTheDocument();
    expect(flyoutAt('main')).toBe(screen.getByTestId('nightshiftTeamFlyout'));
  });

  it('teams and services show the same sections in the same order', () => {
    renderTeam('/teams?team=checkout');
    const team = sectionsOf(screen.getByTestId('nightshiftTeamFlyout'));
    cleanup();
    renderAt('/services?service=payments-api', '/services', ServicesList);
    const service = sectionsOf(screen.getByTestId('nightshiftServiceFlyout'));
    const order = (list: Array<string | null>) =>
      list.map((name) => OBJECT_SECTIONS.indexOf(name as (typeof OBJECT_SECTIONS)[number]));
    for (const list of [team, service]) {
      expect(list).toEqual(
        expect.arrayContaining(['keyFacts', 'related', 'knowledge', 'evidence'])
      );
      expect(order(list)).toEqual([...order(list)].sort((a, b) => a - b));
      expect(list[list.length - 1]).toBe('evidence');
    }
    expect(team).toEqual(service);
  });

  it('a related object opens as a child beside the parent, and another replaces it', async () => {
    const history = renderTeam('/teams?team=checkout');
    fireEvent.click(screen.getByTestId('nightshiftRelated-service:checkout-api'));
    expect(params(history).get('child')).toBe('service:checkout-api');
    await waitFor(() => expect(flyoutAt('child')).not.toBeNull());
    expect(flyoutAt('child')).toHaveTextContent('checkout-api');
    fireEvent.click(
      within(flyoutAt('main')!).getByTestId('nightshiftRelated-service:checkout-worker')
    );
    expect(params(history).get('child')).toBe('service:checkout-worker');
    await waitFor(() => expect(flyoutAt('child')).toHaveTextContent('checkout-worker'));
    expect(document.querySelectorAll('[data-flyout-level="child"]')).toHaveLength(1);
  });

  it('"Open as main" makes the child the main flyout', async () => {
    const history = renderTeam('/teams?team=checkout&child=service:payments-api');
    await waitFor(() => expect(flyoutAt('child')).not.toBeNull());
    fireEvent.click(within(flyoutAt('child')!).getByTestId('nightshiftServiceFlyoutOpenAsMain'));
    expect(params(history).get('service')).toBe('payments-api');
    expect(params(history).get('team')).toBeNull();
    expect(params(history).get('child')).toBeNull();
    await waitFor(() =>
      expect(flyoutAt('main')).toHaveAttribute('data-test-subj', 'nightshiftServiceFlyout')
    );
    expect(flyoutAt('child')).toBeNull();
  });

  it('the URL holds the main and the child, so a link opens both and Back closes the child', async () => {
    const history = renderTeam('/teams?team=checkout');
    fireEvent.click(screen.getByTestId('nightshiftRelated-service:checkout-api'));
    await waitFor(() => expect(flyoutAt('child')).not.toBeNull());
    act(() => history.goBack());
    expect(params(history).get('child')).toBeNull();
    expect(params(history).get('team')).toBe('checkout');
    await waitFor(() => expect(flyoutAt('child')).toBeNull());
    expect(flyoutAt('main')).not.toBeNull();
  });

  it('a service child opens its owner team as the next child', async () => {
    const history = renderAt('/services?service=payments-api', '/services', ServicesList);
    fireEvent.click(
      within(screen.getByTestId('nightshiftServiceOwner')).getByTestId(
        'nightshiftRelated-team:checkout'
      )
    );
    expect(params(history).get('child')).toBe('team:checkout');
    await waitFor(() => expect(flyoutAt('child')).toHaveTextContent('Checkout'));
    // On the Services list `team` is a filter, so Open as main goes to the Teams list.
    fireEvent.click(within(flyoutAt('child')!).getByTestId('nightshiftTeamFlyoutOpenAsMain'));
    expect(mockNavigateToUrl).toHaveBeenCalledWith('/app/nightshift/teams?team=checkout');
  });

  it('closing the parent closes the child too', async () => {
    const history = renderTeam('/teams?team=checkout&child=service:payments-api');
    await waitFor(() => expect(flyoutAt('child')).not.toBeNull());
    fireEvent.click(within(flyoutAt('main')!).getByTestId('euiFlyoutCloseButton'));
    expect(params(history).get('team')).toBeNull();
    expect(params(history).get('child')).toBeNull();
    await waitFor(() => expect(flyoutAt('main')).toBeNull());
    expect(flyoutAt('child')).toBeNull();
  });
});

describe('A clean header, and Evidence one click away', () => {
  it('the header has the type, the name, the badge and "Evidence · N", nothing else', () => {
    renderTeam('/teams?team=checkout');
    const header = screen.getByTestId('nightshiftTeamFlyoutHeader');
    expect(within(header).getByTestId('nightshiftTeamFlyoutTypeLabel')).toHaveTextContent('Team');
    expect(within(header).getByTestId('nightshiftState-confirmed')).toBeInTheDocument();
    expect(within(header).getByTestId('nightshiftTeamFlyoutEvidenceLink')).toHaveTextContent(
      /^Evidence · \d+$/
    );
    expect(within(header).queryByTestId('nightshiftRecordLine')).not.toBeInTheDocument();
    expect(header).not.toHaveTextContent('aliases');
    expect(header).not.toHaveTextContent('seen in');
    // Manage with the API and Dismiss live in More, beside Edit.
    expect(within(header).getByTestId('nightshiftTeamFlyoutEdit')).toBeInTheDocument();
    expect(within(header).queryByTestId('nightshiftManageWithApi')).not.toBeInTheDocument();
  });

  it('the link opens Evidence, moves focus to its heading and sets #evidence', async () => {
    const history = renderTeam('/teams?team=checkout');
    const section = screen.getByTestId('nightshiftEvidence');
    expect(section.querySelector('button')).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByTestId('nightshiftTeamFlyoutEvidenceLink'));
    expect(section.querySelector('button')).toHaveAttribute('aria-expanded', 'true');
    expect(history.location.hash).toBe('#evidence');
    await waitFor(() => expect(document.activeElement?.tagName).toBe('H3'));
    expect(document.activeElement).toHaveTextContent(/^Evidence \(/);
  });

  it('a link with #evidence opens the flyout with Evidence open', () => {
    renderAt('/services?service=payments-api#evidence', '/services', ServicesList);
    expect(screen.getByTestId('nightshiftEvidence').querySelector('button')).toHaveAttribute(
      'aria-expanded',
      'true'
    );
  });

  it('aliases are in each source row of Evidence, not under the name', () => {
    (useOwnershipTeam as jest.Mock).mockReturnValue({
      data: { ...opex, aliases: ['PagerDuty: Opex Team', 'Rootly: Opex Squad'] },
      isLoading: false,
      isError: false,
    });
    renderTeam('/teams?team=opex');
    expect(screen.getByTestId('nightshiftEvidenceRow-source:PagerDuty')).toHaveTextContent(
      'Known as Opex Team in PagerDuty'
    );
    expect(screen.getByTestId('nightshiftEvidenceRow-source:Rootly')).toHaveTextContent(
      'Known as Opex Squad in Rootly'
    );
    expect(screen.getByTestId('nightshiftTeamFlyoutHeader')).not.toHaveTextContent('Opex Squad');
  });

  it('the badge says how the team got its state', async () => {
    (useOwnershipTeam as jest.Mock).mockReturnValue({
      data: { ...opex, created: { by: 'import', via: 'api', source: 'PagerDuty', at: daysAgo(2) } },
      isLoading: false,
      isError: false,
    });
    renderTeam('/teams?team=opex');
    fireEvent.mouseOver(
      within(screen.getByTestId('nightshiftTeamFlyoutHeader')).getByTestId(
        'nightshiftState-suggested'
      )
    );
    expect(
      await screen.findByText('Suggested · found by the PagerDuty import · not confirmed yet')
    ).toBeInTheDocument();
  });
});

describe('Review before accepting, from the list', () => {
  const rec = (name: string, extra: Partial<ServiceRecord> = {}): ServiceRecord => ({
    id: name,
    name,
    status: 'accepted',
    ...extra,
  });
  const withSuggestedServices = (count: number) => ({
    ...calm,
    services: Array.from({ length: count }, (_, i) => ({
      name: `svc-${i}`,
      status: 'suggested' as const,
      source: 'PagerDuty',
    })),
  });

  it('one reason keeps its short label; several say how many of what', () => {
    (useOwnershipTeams as jest.Mock).mockReturnValue({
      data: { teams: [withSuggestedServices(8), checkout] },
      isLoading: false,
    });
    renderTeam('/teams');
    expect(screen.getByTestId('nightshiftReason-calmLabel')).toHaveTextContent(
      '8 suggested services'
    );
    expect(screen.getByTestId('nightshiftReason-calm')).not.toHaveTextContent('+');
    cleanup();
    (useOwnershipTeams as jest.Mock).mockReturnValue({
      data: { teams: [withSuggestedServices(1)] },
      isLoading: false,
    });
    renderTeam('/teams');
    expect(screen.getByTestId('nightshiftReason-calmLabel')).toHaveTextContent(
      'Suggested service: svc-0'
    );
  });

  it('the cell has Review and no Accept, and stays one line', () => {
    renderTeam('/teams');
    const cell = screen.getByTestId('nightshiftReason-checkout');
    expect(within(cell).getByTestId('nightshiftReason-checkoutReview')).toHaveTextContent('Review');
    expect(within(cell).queryByText('Accept')).not.toBeInTheDocument();
    expect(cell).toHaveStyle({ flexWrap: 'nowrap' });
    expect(screen.getByTestId('nightshiftReason-checkoutLabel')).toHaveStyle({
      whiteSpace: 'nowrap',
      textOverflow: 'ellipsis',
    });
  });

  it('Review lists each item with its source, evidence link, time and both values of a difference', async () => {
    (useOwnershipTeams as jest.Mock).mockReturnValue({
      data: {
        teams: [
          {
            ...checkout,
            suggestions: [
              {
                id: 's1',
                field: 'slack_channel',
                value: '#checkout-oncall',
                source: 'Rootly',
                seen_at: daysAgo(1),
                evidence: 'Seen at https://rootly.example/teams/1',
              },
            ],
          },
        ],
      },
      isLoading: false,
    });
    renderTeam('/teams');
    fireEvent.click(screen.getByTestId('nightshiftReason-checkoutReview'));
    const popover = await screen.findByTestId('nightshiftReason-checkoutPopover');
    const field = within(popover).getByTestId(
      'nightshiftReason-checkoutPopoverItem-field:checkout:s1'
    );
    expect(field).toHaveTextContent('Slack differs');
    expect(within(field).getByTestId('nightshiftReason-checkoutPopoverSource')).toHaveTextContent(
      'Rootly'
    );
    expect(within(field).getByTestId('nightshiftReason-checkoutPopoverEvidence')).toHaveAttribute(
      'href',
      'https://rootly.example/teams/1'
    );
    expect(field).toHaveTextContent('1 day ago');
    const both = within(field).getByTestId('nightshiftReviewBothValues');
    expect(both).toHaveTextContent('#checkout-alerts');
    expect(both).toHaveTextContent('#checkout-oncall');
    expect(within(popover).getByTestId('nightshiftReason-checkoutOpen')).toHaveTextContent(
      'Open team'
    );
  });

  it('per-item Accept and Dismiss call the right routes and update the count in place', async () => {
    (useOwnershipTeams as jest.Mock).mockReturnValue({
      data: { teams: [withSuggestedServices(3)] },
      isLoading: false,
    });
    renderTeam('/teams');
    fireEvent.click(screen.getByTestId('nightshiftReason-calmReview'));
    const popover = await screen.findByTestId('nightshiftReason-calmPopover');
    fireEvent.click(
      within(
        within(popover).getByTestId('nightshiftReason-calmPopoverItem-service:calm:svc-0')
      ).getByTestId('nightshiftReason-calmPopoverYes')
    );
    await waitFor(() =>
      expect(actions.acceptService.mutateAsync).toHaveBeenCalledWith({ id: 'svc-0', team: 'calm' })
    );
    await waitFor(() =>
      expect(screen.getByTestId('nightshiftReason-calmLabel')).toHaveTextContent(
        '2 suggested services'
      )
    );
    expect(mockAddSuccess).toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByTestId('nightshiftReason-calmPopoverItem-service:calm:svc-1')).getByTestId(
        'nightshiftReason-calmPopoverNo'
      )
    );
    await waitFor(() =>
      expect(actions.dismissService.mutateAsync).toHaveBeenCalledWith({
        id: 'svc-1',
        team: 'calm',
      })
    );
    await waitFor(() =>
      expect(screen.getByTestId('nightshiftReason-calmLabel')).toHaveTextContent(
        'Suggested service: svc-2'
      )
    );
  });

  it('Accept all is offered only when every item is the same kind', async () => {
    (useOwnershipTeams as jest.Mock).mockReturnValue({
      data: { teams: [withSuggestedServices(2), checkout] },
      isLoading: false,
    });
    renderTeam('/teams');
    fireEvent.click(screen.getByTestId('nightshiftReason-calmReview'));
    fireEvent.click(await screen.findByTestId('nightshiftReason-calmAcceptAll'));
    await waitFor(() => expect(actions.acceptService.mutateAsync).toHaveBeenCalledTimes(2));
    // Checkout has a differing field and a suggested service: no Accept all.
    fireEvent.click(screen.getByTestId('nightshiftReason-checkoutReview'));
    await screen.findByTestId('nightshiftReason-checkoutPopover');
    expect(screen.queryByTestId('nightshiftReason-checkoutAcceptAll')).not.toBeInTheDocument();
  });

  it('the Services list behaves the same, with Open service', async () => {
    (useOwnershipServices as jest.Mock).mockReturnValue({
      data: {
        services: [
          rec('kibana', {
            status: 'suggested',
            seen_in_data: { last_seen: daysAgo(0) },
            owner: { team: 'kibana', name: 'Kibana', status: 'suggested' },
            other_owners: [{ team: 'ops', name: 'Ops', status: 'suggested', source: 'Rootly' }],
            source: 'PagerDuty',
          }),
        ],
      },
      isLoading: false,
    });
    renderAt('/services', '/services', ServicesList);
    expect(screen.getByTestId('nightshiftReason-kibanaLabel')).toHaveTextContent(
      '2 suggested owners'
    );
    fireEvent.click(screen.getByTestId('nightshiftReason-kibanaReview'));
    const popover = await screen.findByTestId('nightshiftReason-kibanaPopover');
    expect(within(popover).getByTestId('nightshiftReason-kibanaOpen')).toHaveTextContent(
      'Open service'
    );
    expect(within(popover).getAllByTestId('nightshiftReason-kibanaPopoverYes')).toHaveLength(2);
  });
});
