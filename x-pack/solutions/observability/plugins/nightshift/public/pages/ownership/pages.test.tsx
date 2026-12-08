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
import { FLYOUT_PUSH_MIN_WIDTH, OBJECT_SECTIONS, flyoutType } from './object_flyout';
import { ServicesList } from './services_list';
import { stateMarkLabel } from './state_badge';
import { TeamPage } from './team_page';
import { TeamsList } from './teams_list';

const mockAddSuccess = jest.fn();
const mockNavigateToUrl = jest.fn();
const mockOpenChat = jest.fn();
jest.mock('../../data/ownership/use_ownership_api');
jest.mock('../../data/investigations/use_fetch_investigation_services', () => ({
  useFetchInvestigationServices: () => ({
    services: [{ service: 'payments-api', count: 4 }],
    isLoading: false,
  }),
}));
let mockInvestigations: Array<Record<string, unknown>> = [];
jest.mock('../../data/investigations/use_fetch_investigations', () => ({
  useFetchInvestigations: ({ inProgress }: { inProgress: boolean }) => {
    const investigations = mockInvestigations.filter((item) => item.in_progress === inProgress);
    return { investigations, total: investigations.length };
  },
}));
jest.mock('../../data/investigations/use_fetch_investigation_teams', () => ({
  useFetchInvestigationTeams: () => ({ counts: [{ team: 'checkout', count: 7 }], none: 0 }),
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
      agentBuilder: { openChat: mockOpenChat },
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
  mockInvestigations = [];
  try {
    window.localStorage.removeItem('nightshift.ownership.sort.teams');
    window.localStorage.removeItem('nightshift.ownership.sort.services');
  } catch {
    // Nothing stored.
  }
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

/** Switches a flyout to its Evidence tab. */
const openEvidence = (flyout: 'nightshiftTeamFlyout' | 'nightshiftServiceFlyout') =>
  fireEvent.click(screen.getByTestId(`${flyout}Tab-evidence`));

/** The names in the team flyout's one services list, in order, with each row's state. */
const serviceRows = () =>
  Array.from(
    screen
      .getByTestId('nightshiftTeamServices')
      .querySelectorAll<HTMLElement>('[data-test-subj^="nightshiftTeamServiceRow-"]')
  ).map((row) => ({
    name: row.getAttribute('data-test-subj')!.replace('nightshiftTeamServiceRow-', ''),
    state: row.getAttribute('data-state'),
  }));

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
    // A small mark in the row; its word is its accessible name.
    expect(screen.getByTestId('nightshiftState-suggested')).toHaveAccessibleName(/^Suggested/);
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

  it('lists services in one list, known first then suggested, links Knowledge, and opens a service in a flyout', () => {
    const history = renderTeam('/teams/checkout');
    expect(screen.getByTestId('nightshiftTeamServicesSection')).toHaveTextContent('Services (2)');
    expect(serviceRows()).toEqual([
      { name: 'checkout-api', state: 'confirmed' },
      { name: 'checkout-worker', state: 'suggested' },
    ]);
    expect(
      within(screen.getByTestId('nightshiftTeamServiceRow-checkout-api')).getByTestId(
        'nightshiftState-confirmed'
      )
    ).toBeInTheDocument();
    const worker = screen.getByTestId('nightshiftTeamServiceRow-checkout-worker');
    expect(within(worker).getByTestId('nightshiftState-suggested')).toBeInTheDocument();
    // Only suggested rows have Add and Dismiss.
    expect(
      within(worker).getByTestId('nightshiftSuggestionAdd-checkout-worker')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftSuggestionAdd-checkout-api')).not.toBeInTheDocument();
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
    expect(serviceRows()).toEqual([
      { name: 'checkout-api', state: 'confirmed' },
      { name: 'checkout-worker', state: 'seen_in_data' },
    ]);
    expect(screen.queryByTestId('nightshiftAcceptAllServices')).not.toBeInTheDocument();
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

  it('shows ten services, then Show all', () => {
    const names = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ name: `s${i}`, status: 'suggested' as const }));
    (useOwnershipTeam as jest.Mock).mockReturnValue({
      data: { ...checkout, services: names(12) },
      isLoading: false,
    });
    renderTeam('/teams/checkout');
    expect(serviceRows()).toHaveLength(10);
    expect(screen.getByTestId('nightshiftAcceptAllServices')).toHaveTextContent(
      'Accept all suggested (12)'
    );
    fireEvent.click(screen.getByTestId('nightshiftTeamServicesShowAll'));
    expect(serviceRows()).toHaveLength(12);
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
      const combo = screen.getByTestId('nightshiftSetOwnerTeam');
      fireEvent.click(within(combo).getByTestId('comboBoxToggleListButton'));
      fireEvent.click(screen.getByRole('option', { name: /^Calm/ }));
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
    expect(screen.getByTestId('nightshiftFlyoutInvestigations')).toHaveTextContent(
      'Investigations (4)'
    );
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
    openEvidence('nightshiftServiceFlyout');
    expect(screen.getByTestId('nightshiftEvidenceRow-source:Rootly')).toBeInTheDocument();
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

  it('shows a logo per source in a Seen in column, Elasticsearch data first', () => {
    renderAt('/services', '/services', ServicesList);
    const row = screen.getByTestId('nightshiftObservedService-ghost').closest('tr')!;
    expect(within(row).getByTestId('nightshiftSeenIn-ghost-elasticsearch')).toBeInTheDocument();
  });

  it('an unconfirmed service seen in data shows the Suggested mark with the Elasticsearch logo', () => {
    renderAt('/services', '/services', ServicesList);
    const row = screen.getByTestId('nightshiftObservedService-ghost').closest('tr')!;
    expect(within(row).getByTestId('nightshiftStateFromData-ghost')).toBeInTheDocument();
  });

  it('filters to services In data and Not in data, and by the Source multi-select', () => {
    renderAt('/services', '/services', ServicesList);
    fireEvent.click(screen.getByTestId('nightshiftServicesToggle-data-in'));
    expect(screen.getByTestId('nightshiftObservedService-ghost')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftServicesToggle-data-out'));
    expect(screen.queryByTestId('nightshiftObservedService-ghost')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftServicesToggle-data-out'));
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-sourceButton'));
    expect(
      screen.getByTestId('nightshiftServicesFilter-sourceOption-elasticsearch')
    ).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftServicesFilter-sourceMatchAll')).toBeInTheDocument();
  });

  it('the Seen in cell says where and when on hover', async () => {
    renderAt('/services', '/services', ServicesList);
    fireEvent.mouseOver(screen.getByTestId('nightshiftSeenIn-ghost'));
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
    openEvidence('nightshiftServiceFlyout');
    const traces = screen.getByTestId('nightshiftEvidenceRow-data:traces:apm');
    expect(traces).toHaveTextContent('Traces · apm · 5 min ago');
    const links = within(traces).getAllByTestId('nightshiftEvidenceLink');
    expect(links.map((link) => link.textContent)).toEqual(['Discover', 'APM']);
    expect(links[1]).toHaveAttribute('href', '/app/apm/services/ghost/overview');
    expect(links[0].getAttribute('href')).toContain('/app/discover#/?_g=');
    const logs = screen.getByTestId('nightshiftEvidenceRow-data:logs:generic.otel');
    expect(logs).toHaveTextContent('Logs · generic.otel · 2 min ago');
    expect(within(logs).getAllByTestId('nightshiftEvidenceLink')).toHaveLength(1);
    expect(screen.getByTestId('nightshiftEvidenceSection-data')).toHaveTextContent(
      'Seen in data ('
    );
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
    openEvidence('nightshiftServiceFlyout');
    expect(screen.getByTestId('nightshiftEvidenceRow-wiki:r1:0')).toHaveTextContent('Cart runbook');
    cleanup();
    (useOwnershipTeam as jest.Mock).mockReturnValue({
      data: { ...calm, wiki_evidence: wiki },
      isLoading: false,
      isError: false,
    });
    renderTeam('/teams?team=calm');
    openEvidence('nightshiftTeamFlyout');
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

  it('Evidence is a tab: Status first, then where it was found and what sources reported, with links', () => {
    openFlyout(marked);
    expect(screen.queryByTestId('nightshiftEvidence')).not.toBeInTheDocument();
    const tab = screen.getByTestId('nightshiftServiceFlyoutTab-evidence');
    expect(tab).toHaveAttribute('aria-selected', 'false');
    // The mark, one row per source (PagerDuty found it, Rootly reported its owner), the report.
    expect(tab).toHaveTextContent('Evidence (4)');
    fireEvent.click(tab);
    const section = screen.getByTestId('nightshiftEvidence');
    expect(
      Array.from(section.querySelectorAll('[data-section]')).map((node) =>
        node.getAttribute('data-section')
      )
    ).toEqual(['status', 'sources']);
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
    openEvidence('nightshiftServiceFlyout');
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

  it('the team flyout opens on Overview; its Evidence tab starts with the status line', () => {
    renderTeam('/teams/opex');
    expect(screen.getByTestId('nightshiftTeamFlyoutTab-overview')).toHaveAttribute(
      'aria-selected',
      'true'
    );
    // No leftover collapsed Evidence section on Overview.
    expect(screen.queryByTestId('nightshiftEvidence')).not.toBeInTheDocument();
    openEvidence('nightshiftTeamFlyout');
    expect(screen.getByTestId('nightshiftEvidenceRow-mark')).toHaveTextContent(
      'Found by the PagerDuty import'
    );
    expect(screen.getByTestId('nightshiftEvidenceSection-status')).toBeInTheDocument();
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

  it('the owner is one line: the team, its mark, and a dot only when it is not current', () => {
    renderAt('/services', '/services', ServicesList);
    // Nobody has reported cart's owner: no dot. payments-api's owner differs from Rootly: a dot.
    const cart = screen.getByTestId('nightshiftOwnerCell-cart');
    expect(within(cart).getByTestId('nightshiftState-confirmed')).toBeInTheDocument();
    expect(within(cart).queryByTestId('nightshiftFreshnessDot')).not.toBeInTheDocument();
    const payments = screen.getByTestId('nightshiftOwnerCell-payments-api');
    expect(within(payments).getByTestId('nightshiftFreshnessDot')).toHaveAttribute(
      'data-freshness',
      'differs'
    );
    expect(payments.querySelector('.euiHealth')).toBeNull();
    expect(cart.querySelector('.euiBadge')).toBeNull();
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
      expect(order(list)).toEqual([...order(list)].sort((a, b) => a - b));
    }
    expect(team).toEqual(['details', 'related', 'investigations', 'knowledge']);
    // A service's team is its owner, in Details; it has no Related section of its own.
    expect(service).toEqual(['details', 'investigations', 'knowledge']);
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
  it('the header has the type, the name and the badge; Evidence is a tab with its count, not a header link', () => {
    renderTeam('/teams?team=checkout');
    const header = screen.getByTestId('nightshiftTeamFlyoutHeader');
    expect(within(header).getByTestId('nightshiftTeamFlyoutTypeLabel')).toHaveTextContent('Team');
    expect(within(header).getByTestId('nightshiftState-confirmed')).toBeInTheDocument();
    expect(
      within(header).queryByTestId('nightshiftTeamFlyoutEvidenceLink')
    ).not.toBeInTheDocument();
    expect(header).not.toHaveTextContent('Evidence ·');
    expect(screen.getByTestId('nightshiftTeamFlyoutTab-evidence')).toHaveTextContent(
      /^Evidence \(\d+\)$/
    );
    expect(within(header).queryByTestId('nightshiftRecordLine')).not.toBeInTheDocument();
    expect(header).not.toHaveTextContent('aliases');
    expect(header).not.toHaveTextContent('seen in');
    // Manage with the API and Dismiss live in More, beside Edit.
    expect(within(header).getByTestId('nightshiftTeamFlyoutEdit')).toBeInTheDocument();
    expect(within(header).queryByTestId('nightshiftManageWithApi')).not.toBeInTheDocument();
  });

  it('the Evidence tab sets #evidence, and Overview drops it', () => {
    const history = renderTeam('/teams?team=checkout');
    const tab = screen.getByTestId('nightshiftTeamFlyoutTab-evidence');
    expect(tab).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(tab);
    expect(tab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('nightshiftEvidence')).toBeInTheDocument();
    expect(history.location.hash).toBe('#evidence');
    // Back to Overview drops the hash.
    fireEvent.click(screen.getByTestId('nightshiftTeamFlyoutTab-overview'));
    expect(history.location.hash).toBe('');
  });

  it('a link with #evidence opens the flyout with Evidence open', () => {
    renderAt('/services?service=payments-api#evidence', '/services', ServicesList);
    expect(screen.getByTestId('nightshiftServiceFlyoutTab-evidence')).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByTestId('nightshiftEvidence')).toBeInTheDocument();
  });

  it('aliases are in each source row of Evidence, not under the name', () => {
    (useOwnershipTeam as jest.Mock).mockReturnValue({
      data: { ...opex, aliases: ['PagerDuty: Opex Team', 'Rootly: Opex Squad'] },
      isLoading: false,
      isError: false,
    });
    renderTeam('/teams?team=opex');
    openEvidence('nightshiftTeamFlyout');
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

describe('Compact flyouts that read at any width', () => {
  const longName = 'a-service-with-a-very-long-name-that-would-never-fit-on-one-line-in-a-child';

  it('has no table in either flyout, as the main flyout or as a child', async () => {
    renderTeam('/teams?team=checkout&child=service:payments-api');
    await waitFor(() =>
      expect(document.querySelector('[data-flyout-level="child"]')).not.toBeNull()
    );
    expect(screen.getByTestId('nightshiftTeamFlyout').querySelector('table')).toBeNull();
    expect(screen.getByTestId('nightshiftServiceFlyout').querySelector('table')).toBeNull();
    expect(screen.getByTestId('nightshiftTeamFlyout')).not.toHaveTextContent('Owner freshness');
  });

  it('a long service name stays on one line with the full name on hover, its dot beside it', () => {
    (useOwnershipTeam as jest.Mock).mockReturnValue({
      data: { ...checkout, services: [{ name: longName, status: 'accepted' }] },
      isLoading: false,
      isError: false,
    });
    renderTeam('/teams?team=checkout');
    const row = screen.getByTestId(`nightshiftTeamServiceRow-${longName}`);
    const link = within(row).getByTestId(`nightshiftRelated-service:${longName}`);
    expect(link).toHaveAttribute('title', longName);
    expect(link).toHaveStyle({ whiteSpace: 'nowrap', textOverflow: 'ellipsis' });
    expect(within(row).getByTestId('nightshiftFreshnessDot')).toBeInTheDocument();
  });

  it('Add and Dismiss on a row are small icon buttons with names', () => {
    renderTeam('/teams?team=checkout');
    expect(screen.getByTestId('nightshiftSuggestionAdd-checkout-worker')).toHaveAccessibleName(
      'Add checkout-worker'
    );
    expect(screen.getByTestId('nightshiftSuggestionDismiss-checkout-worker')).toHaveAccessibleName(
      'Dismiss checkout-worker'
    );
    expect(screen.getByTestId('nightshiftSuggestionAdd-checkout-worker')).toHaveTextContent('');
  });

  it('Details shows only the fields with a value', () => {
    renderTeam('/teams?team=checkout');
    const details = screen.getByTestId('nightshiftObjectDetails');
    expect(within(details).getByTestId('nightshiftKeyFact-slack_channel')).toBeInTheDocument();
    expect(within(details).queryByTestId('nightshiftKeyFact-email')).not.toBeInTheDocument();
    expect(
      within(details).queryByTestId('nightshiftKeyFact-fallback_team')
    ).not.toBeInTheDocument();
    expect(details).not.toHaveTextContent('Not set');
  });

  it('with no contact details, one line says so and Add opens Edit', () => {
    renderTeam('/teams?team=calm');
    expect(screen.getByTestId('nightshiftObjectDetailsEmpty')).toHaveTextContent(
      'No contact details yet · Add'
    );
    expect(screen.queryAllByTestId(/^nightshiftKeyFact-/)).toHaveLength(0);
    fireEvent.click(screen.getByTestId('nightshiftObjectDetailsAdd'));
    expect(screen.getByTestId('nightshiftTeamForm')).toBeInTheDocument();
  });

  it('the header actions share the badge row; Confirm only when suggested', () => {
    renderTeam('/teams?team=opex');
    const row = screen.getByTestId('nightshiftTeamFlyoutBadgeRow');
    expect(within(row).getByTestId('nightshiftState-suggested')).toBeInTheDocument();
    expect(within(row).queryByTestId('nightshiftTeamFlyoutEvidenceLink')).not.toBeInTheDocument();
    expect(within(row).getByTestId('nightshiftTeamConfirm')).toHaveTextContent('Confirm');
    expect(within(row).getByTestId('nightshiftTeamFlyoutEdit')).toBeInTheDocument();
    expect(within(row).getByTestId('nightshiftTeamFlyoutMore')).toBeInTheDocument();
    cleanup();
    renderTeam('/teams?team=checkout');
    expect(screen.queryByTestId('nightshiftTeamConfirm')).not.toBeInTheDocument();
  });

  it('Accept all suggested is a link in the Services heading and accepts each', async () => {
    renderTeam('/teams?team=checkout');
    const link = screen.getByTestId('nightshiftAcceptAllServices');
    expect(link).toHaveTextContent('Accept all suggested (1)');
    fireEvent.click(link);
    await waitFor(() =>
      expect(actions.acceptService.mutateAsync).toHaveBeenCalledWith({
        id: 'checkout-worker',
        team: 'checkout',
      })
    );
  });

  it('Investigations lists the newest three, running ones included, then View all for the team', () => {
    const inv = (id: string, updated: number, inProgress = false) => ({
      id,
      title: `Investigation ${id}`,
      title_pending: false,
      updated_at: daysAgo(updated),
      created_at: daysAgo(updated),
      in_progress: inProgress,
      subjects: [],
      metadata: { status: 'open' },
    });
    mockInvestigations = [inv('a', 3), inv('b', 1), inv('c', 0, true), inv('d', 5)];
    renderTeam('/teams?team=checkout');
    const section = screen.getByTestId('nightshiftFlyoutInvestigations');
    expect(section).toHaveTextContent('Investigations (7)');
    const ids = within(section)
      .getAllByTestId(/^nightshiftFlyoutInvestigation-/)
      .map((row) => row.getAttribute('data-test-subj'));
    expect(ids).toEqual([
      'nightshiftFlyoutInvestigation-c',
      'nightshiftFlyoutInvestigation-b',
      'nightshiftFlyoutInvestigation-a',
    ]);
    expect(within(section).getByTestId('nightshiftFlyoutInvestigationsViewAll')).toHaveAttribute(
      'href',
      '/app/nightshift/investigations?team=checkout'
    );
    // No floating links between sections.
    expect(screen.queryByTestId('nightshiftTeamInvestigations')).not.toBeInTheDocument();
  });

  it('the service flyout shows the owner once, with its state, and no Team row', () => {
    renderAt('/services?service=payments-api', '/services', ServicesList);
    const flyout = screen.getByTestId('nightshiftServiceFlyout');
    expect(within(flyout).getAllByTestId('nightshiftRelated-team:checkout')).toHaveLength(1);
    expect(
      within(screen.getByTestId('nightshiftServiceOwnerState')).getByTestId(
        'nightshiftState-confirmed'
      )
    ).toBeInTheDocument();
    expect(within(flyout).queryByTestId('nightshiftServiceRelated')).not.toBeInTheDocument();
    expect(within(flyout).queryByTestId('nightshiftServiceInvestigations')).not.toBeInTheDocument();
  });
});

describe('Lists beside an open flyout', () => {
  const longTeam = 'Actionable Observability and Some More Words That Make It Long';

  /** The list measures itself; jsdom has no layout, so give every element this width. */
  const withListWidth = (width: number) => {
    const original = HTMLElement.prototype.getBoundingClientRect;
    const OriginalObserver = (global as { ResizeObserver?: unknown }).ResizeObserver;
    HTMLElement.prototype.getBoundingClientRect = () => ({ width }) as DOMRect;
    (global as { ResizeObserver?: unknown }).ResizeObserver = class {
      observe() {}
      disconnect() {}
    };
    return () => {
      HTMLElement.prototype.getBoundingClientRect = original;
      (global as { ResizeObserver?: unknown }).ResizeObserver = OriginalObserver;
    };
  };

  it('a team name stays on one line with an ellipsis and its full name on hover', () => {
    (useOwnershipTeams as jest.Mock).mockReturnValue({
      data: { teams: [{ ...calm, slug: 'ao', name: longTeam }] },
      isLoading: false,
    });
    renderTeam('/teams');
    const link = screen.getByTestId('nightshiftOpenTeam-ao');
    expect(link).toHaveAttribute('title', longTeam);
    expect(link).toHaveStyle({
      whiteSpace: 'nowrap',
      textOverflow: 'ellipsis',
      overflow: 'hidden',
    });
    // Fixed layout, and never narrower than the name's minimum plus the other columns.
    const table = screen.getByTestId('nightshiftTeamsTable');
    expect(table.querySelector('table')).toHaveStyle({ tableLayout: 'fixed' });
    expect(table).toHaveStyle({ minWidth: '724px' });
  });

  it('a service name does the same', () => {
    renderAt('/services', '/services', ServicesList);
    expect(screen.getByTestId('nightshiftOpenService-payments-api')).toHaveStyle({
      whiteSpace: 'nowrap',
      textOverflow: 'ellipsis',
    });
  });

  it('wide, the lists show every column and the toolbar buttons have their labels', () => {
    const restore = withListWidth(1000);
    try {
      renderTeam('/teams');
      expect(screen.getByTestId('nightshiftTeamsList')).toHaveAttribute('data-compact', 'false');
      expect(screen.getByText('Services')).toBeInTheDocument();
      expect(screen.getByTestId('nightshiftAddTeam')).toHaveTextContent('Add team');
    } finally {
      restore();
    }
  });

  it('below 720px, the Teams list keeps the name, the state and To review, with icon buttons', () => {
    const restore = withListWidth(600);
    try {
      renderTeam('/teams?team=checkout');
      const list = screen.getByTestId('nightshiftTeamsList');
      expect(list).toHaveAttribute('data-compact', 'true');
      const headers = within(screen.getByTestId('nightshiftTeamsTable'))
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent);
      expect(headers).toEqual(['Team', 'State', 'To review']);
      const add = screen.getByTestId('nightshiftAddTeam');
      expect(add).toHaveTextContent('');
      expect(add).toHaveAccessibleName('Add team');
      expect(screen.getByTestId('nightshiftManageWithApi')).toHaveAccessibleName(
        'Manage with the API'
      );
    } finally {
      restore();
    }
  });

  it('below 720px, the Services list drops Seen in, Kind, Owner and Telemetry', () => {
    const restore = withListWidth(600);
    try {
      renderAt('/services', '/services', ServicesList);
      const headers = within(screen.getByTestId('nightshiftServicesTable'))
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent);
      expect(headers).toEqual(['Service', 'State', 'To review']);
    } finally {
      restore();
    }
  });

  it('the banner is one line with Review at the end', () => {
    renderTeam('/teams');
    const text = screen.getByTestId('nightshiftSuggestionsBannerText');
    expect(text).toHaveStyle({ whiteSpace: 'nowrap', textOverflow: 'ellipsis' });
    expect(screen.getByTestId('nightshiftSuggestionsBannerReview')).toBeInTheDocument();
  });

  it('the main flyout pushes the page only on a wide window; a child always overlays', () => {
    expect(flyoutType('main', 1920)).toBe('push');
    expect(flyoutType('main', FLYOUT_PUSH_MIN_WIDTH - 1)).toBe('overlay');
    expect(flyoutType('child', 2560)).toBe('overlay');
    // jsdom's window is 1024 wide.
    renderTeam('/teams?team=checkout');
    expect(screen.getByTestId('nightshiftTeamFlyoutHeader')).toHaveAttribute(
      'data-flyout-type',
      'overlay'
    );
  });
});

describe('Sortable columns', () => {
  const headerOf = (table: string, label: string) =>
    within(screen.getByTestId(table))
      .getAllByRole('columnheader')
      .find((cell) => cell.textContent?.startsWith(label))!;

  beforeEach(() => {
    try {
      window.localStorage.clear();
    } catch {
      // Nothing stored.
    }
  });

  it('Team sorts ascending by default; a header click sorts, flips, and goes in the URL', () => {
    const history = renderTeam('/teams');
    expect(headerOf('nightshiftTeamsTable', 'Team')).toHaveAttribute('aria-sort', 'ascending');
    expect(rowNames('nightshiftTeamsTable')).toEqual(['Calm', 'Checkout']);
    fireEvent.click(within(headerOf('nightshiftTeamsTable', 'Services')).getByRole('button'));
    expect(new URLSearchParams(history.location.search).get('sort')).toBe('serviceCount:asc');
    expect(headerOf('nightshiftTeamsTable', 'Services')).toHaveAttribute('aria-sort', 'ascending');
    expect(rowNames('nightshiftTeamsTable')).toEqual(['Calm', 'Checkout']);
    fireEvent.click(within(headerOf('nightshiftTeamsTable', 'Services')).getByRole('button'));
    expect(new URLSearchParams(history.location.search).get('sort')).toBe('serviceCount:desc');
    expect(headerOf('nightshiftTeamsTable', 'Services')).toHaveAttribute('aria-sort', 'descending');
    expect(rowNames('nightshiftTeamsTable')).toEqual(['Checkout', 'Calm']);
  });

  it.each([
    ['nightshiftTeamsTable', 'nightshiftTeams', () => renderTeam('/teams')],
    [
      'nightshiftServicesTable',
      'nightshiftServices',
      () => renderAt('/services', '/services', ServicesList),
    ],
  ])('%s: State is an icon header with a legend and no help icon', (table, prefix, open) => {
    const history = open();
    const header = within(screen.getByTestId(table))
      .getAllByRole('columnheader')
      .find((cell) => within(cell).queryByTestId('nightshiftStateColumnHeader'))!;
    expect(within(header).getByRole('img', { name: 'State' })).toBeInTheDocument();
    expect(header).not.toHaveTextContent('S…');
    expect(header.querySelector('[data-euiicon-type="question"]')).toBeNull();
    expect(header.querySelector('[data-euiicon-type="questionInCircle"]')).toBeNull();
    const legend = screen.getByTestId(`${prefix}StateLegend`);
    expect(within(legend).getByTestId(`${prefix}StateLegend-confirmed`)).toBeInTheDocument();
    expect(within(legend).getByTestId(`${prefix}StateLegend-suggested`)).toBeInTheDocument();
    expect(legend).toHaveTextContent('Confirmed');
    expect(legend).toHaveTextContent('Suggested');
    fireEvent.click(within(header).getByRole('button'));
    expect(new URLSearchParams((history as any).location.search).get('sort')).toBe('state:asc');
  });

  it('a sort in the URL is applied, kept across a filter, and remembered for next time', () => {
    renderAt('/services?sort=name:desc', '/services', ServicesList);
    expect(rowNames('nightshiftServicesTable')).toEqual(['payments-api', 'cart', 'accounting']);
    fireEvent.click(screen.getByTestId('nightshiftServicesToggle-unowned'));
    expect(rowNames('nightshiftServicesTable')).toEqual(['accounting']);
    cleanup();
    // A header click is remembered for this list.
    renderAt('/services', '/services', ServicesList);
    expect(rowNames('nightshiftServicesTable')).toEqual(['accounting', 'cart', 'payments-api']);
    fireEvent.click(within(headerOf('nightshiftServicesTable', 'Service')).getByRole('button'));
    expect(rowNames('nightshiftServicesTable')).toEqual(['payments-api', 'cart', 'accounting']);
    cleanup();
    renderAt('/services', '/services', ServicesList);
    expect(rowNames('nightshiftServicesTable')).toEqual(['payments-api', 'cart', 'accounting']);
  });

  it('Owner sorts with No owner last in both directions', () => {
    renderAt('/services?sort=owner:asc', '/services', ServicesList);
    expect(rowNames('nightshiftServicesTable')).toEqual(['cart', 'payments-api', 'accounting']);
    cleanup();
    renderAt('/services?sort=owner:desc', '/services', ServicesList);
    expect(rowNames('nightshiftServicesTable')).toEqual(['payments-api', 'cart', 'accounting']);
  });

  it('the actions column has no sort control', () => {
    renderTeam('/teams?view=suggestions');
    const headers = within(screen.getByTestId('nightshiftTeamsTable')).getAllByRole('columnheader');
    const last = headers[headers.length - 1];
    expect(last.querySelector('button')).toBeNull();
    expect(last).not.toHaveAttribute('aria-sort');
  });

  it('a grouped list sorts inside each group', () => {
    (useOwnershipServices as jest.Mock).mockReturnValue({
      data: {
        services: ['b-one', 'a-one', 'c-one'].map((name) => ({
          id: name,
          name,
          status: 'accepted',
          owner: { team: 'checkout', name: 'Checkout', status: 'accepted' },
        })),
      },
      isLoading: false,
    });
    renderAt('/services?group=team&sort=name:desc', '/services', ServicesList);
    fireEvent.click(screen.getByTestId('nightshiftServicesExpandAll'));
    expect(rowNames('nightshiftServicesTable-checkout')).toEqual(['c-one', 'b-one', 'a-one']);
  });
});

describe('A child flyout is a quick look', () => {
  const childFlyout = () =>
    document
      .querySelector<HTMLElement>('[data-flyout-level="child"]')
      ?.closest<HTMLElement>('[role="dialog"]') ?? null;

  it('has the name, the badge, Open as main and an Evidence link; no tabs, actions or Evidence section', async () => {
    renderTeam('/teams?team=checkout&child=service:payments-api');
    await waitFor(() => expect(childFlyout()).not.toBeNull());
    const child = within(childFlyout()!);
    expect(child.getByTestId('nightshiftServiceFlyoutOpenAsMain')).toBeInTheDocument();
    // No tabs in a child, so a plain "Evidence" link opens it as main on that tab.
    expect(child.getByTestId('nightshiftServiceFlyoutEvidenceLink')).toHaveTextContent(
      /^Evidence$/
    );
    expect(child.queryByTestId('nightshiftServiceFlyoutTabs')).not.toBeInTheDocument();
    expect(child.queryByTestId('nightshiftServiceFlyoutEdit')).not.toBeInTheDocument();
    expect(child.queryByTestId('nightshiftServiceFlyoutMore')).not.toBeInTheDocument();
    expect(child.queryByTestId('nightshiftEvidence')).not.toBeInTheDocument();
    expect(child.getByTestId('nightshiftServiceFlyoutQuickLook')).toBeInTheDocument();
    expect(child.getByTestId('nightshiftToConfirm')).toBeInTheDocument();
    // The main keeps its tabs; the child overlays beside it.
    expect(screen.getByTestId('nightshiftTeamFlyoutTabs')).toBeInTheDocument();
    expect(childFlyout()!.querySelector('[data-flyout-level="child"]')).toHaveAttribute(
      'data-flyout-type',
      'overlay'
    );
  });

  it('a team child leaves out its services list', async () => {
    renderAt('/services?service=payments-api&child=team:checkout', '/services', ServicesList);
    await waitFor(() => expect(childFlyout()).not.toBeNull());
    expect(
      within(childFlyout()!).queryByTestId('nightshiftTeamServicesSection')
    ).not.toBeInTheDocument();
  });

  it('its Evidence link opens it as the main flyout on its Evidence tab', async () => {
    const history = renderTeam('/teams?team=checkout&child=service:payments-api');
    await waitFor(() => expect(childFlyout()).not.toBeNull());
    fireEvent.click(within(childFlyout()!).getByTestId('nightshiftServiceFlyoutEvidenceLink'));
    expect(new URLSearchParams(history.location.search).get('service')).toBe('payments-api');
    expect(new URLSearchParams(history.location.search).get('child')).toBeNull();
    expect(history.location.hash).toBe('#evidence');
    await waitFor(() =>
      expect(screen.getByTestId('nightshiftServiceFlyoutTab-evidence')).toHaveAttribute(
        'aria-selected',
        'true'
      )
    );
  });
});

describe('State marks instead of pills', () => {
  it('rows show a mark whose name says how it got its state; the flyout header keeps the badge', () => {
    renderTeam('/teams?team=checkout');
    const table = screen.getByTestId('nightshiftTeamsTable');
    expect(table.querySelector('.euiBadge')).toBeNull();
    expect(within(table).getAllByTestId('nightshiftState-confirmed')[0]).toHaveAccessibleName(
      'Confirmed'
    );
    const header = screen.getByTestId('nightshiftTeamFlyoutHeader');
    expect(within(header).getByTestId('nightshiftState-confirmed')).toHaveTextContent('Confirmed');
    const worker = screen.getByTestId('nightshiftTeamServiceRow-checkout-worker');
    expect(within(worker).getByTestId('nightshiftState-suggested')).toHaveAccessibleName(
      'Suggested, found in PagerDuty'
    );
  });

  it('a confirmed mark names who confirmed it', () => {
    expect(
      stateMarkLabel({ state: 'confirmed', lastSet: { by: 'elastic', via: 'ui', at: daysAgo(0) } })
    ).toBe('Confirmed by elastic in the UI');
    expect(stateMarkLabel({ state: 'suggested', sources: ['PagerDuty'] })).toBe(
      'Suggested, found in PagerDuty'
    );
  });
});

describe('What is missing, and asking Nightshift to suggest it', () => {
  beforeEach(() => mockOpenChat.mockClear());

  it('a service lists what it lacks and opens the agent with an editable draft', () => {
    renderAt('/services?service=accounting', '/services', ServicesList);
    expect(screen.getByTestId('nightshiftObjectMissing')).toHaveTextContent(
      'Missing: owner, kind, telemetry names · Ask Nightshift to suggest'
    );
    fireEvent.click(screen.getByTestId('nightshiftObjectAskMissing'));
    expect(mockOpenChat).toHaveBeenCalledWith(
      expect.objectContaining({
        autoSendInitialMessage: false,
        initialMessage: expect.stringMatching(
          /^Suggest the missing details for the service accounting: owner, kind, telemetry names\..*Only suggest, with the source for each; don't change anything\.$/
        ),
      })
    );
  });

  it('shows nothing when nothing is missing', () => {
    renderAt('/services?service=payments-api', '/services', ServicesList);
    expect(screen.queryByTestId('nightshiftObjectMissing')).not.toBeInTheDocument();
  });

  it('a team lists the contacts it lacks, and its aliases go in the draft', () => {
    renderTeam('/teams?team=checkout');
    expect(screen.getByTestId('nightshiftObjectMissing')).toHaveTextContent(
      'Missing: email, fallback team'
    );
    fireEvent.click(screen.getByTestId('nightshiftObjectAskMissing'));
    expect(mockOpenChat.mock.calls[0][0].initialMessage).toContain('checkout-squad');
  });

  it('the Services list offers to find owners for the unowned services shown', () => {
    renderAt('/services?unowned=1', '/services', ServicesList);
    const link = screen.getByTestId('nightshiftAskOwners');
    expect(link).toHaveTextContent('Ask Nightshift to find owners for these 1 service');
    fireEvent.click(link);
    expect(mockOpenChat.mock.calls[0][0].initialMessage).toContain('accounting');
    cleanup();
    renderAt('/services', '/services', ServicesList);
    expect(screen.queryByTestId('nightshiftAskOwners')).not.toBeInTheDocument();
  });

  it('the Teams list offers to find contact details for teams with none', () => {
    renderTeam('/teams');
    fireEvent.click(screen.getByTestId('nightshiftAskContacts'));
    const message = mockOpenChat.mock.calls[0][0].initialMessage as string;
    expect(message).toContain('Calm');
    expect(message).not.toContain('Checkout');
  });
});

describe('Section headings', () => {
  it('draw their own chevron, not an EUI icon that could stay loading', () => {
    renderTeam('/teams?team=checkout');
    const details = screen.getByTestId('nightshiftObjectDetails');
    expect(within(details).getAllByTestId('nightshiftSectionChevron').length).toBeGreaterThan(0);
    expect(details.querySelector('.euiAccordion__arrow')).toBeNull();
  });
});
