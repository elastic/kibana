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
import { FilterDropdown } from './filter_dropdown';
import { OBJECT_SECTIONS } from './object_flyout';
import { OwnershipPage } from './page';
import { ServicesList } from './services_list';
import { StateMark, stateMarkLabel } from './state_badge';
import { TeamPage } from './team_page';
import { TeamsList } from './teams_list';
import { SuggestedServicesNudge } from './team_flyout';
import { SuggestionsTab } from './suggestions_tab';
import type { SuggestionView } from './suggestions';

jest.mock('../../components/app_header', () => ({
  NightshiftAppHeader: ({
    primaryAction,
    actions,
  }: {
    primaryAction?: { label: string; testId: string; onClick?: () => void };
    actions?: Array<{
      label: string;
      testId: string;
      onClick?: () => void;
      items?: Array<{ testId: string; label: string; disabled?: boolean; onClick: () => void }>;
    }>;
  }) => (
    <div data-test-subj="mockHeader">
      {[...(primaryAction ? [primaryAction] : []), ...(actions ?? [])].map((entry) => {
        const action = entry as typeof entry & {
          items?: Array<{ testId: string; label: string; disabled?: boolean; onClick: () => void }>;
        };
        return (
          <React.Fragment key={action.testId}>
            <button data-test-subj={action.testId} onClick={action.onClick}>
              {action.label}
            </button>
            {action.items
              ? action.items.map((item) => (
                  <button
                    key={item.testId}
                    data-test-subj={item.testId}
                    disabled={item.disabled}
                    onClick={item.onClick}
                  >
                    {item.label}
                  </button>
                ))
              : null}
          </React.Fragment>
        );
      })}
    </div>
  ),
}));
const mockAddSuccess = jest.fn();
const scrollIntoView = jest.fn();
const mockNavigateToUrl = jest.fn();
const mockOpenChat = jest.fn();
const mockNavigateToApp = jest.fn();
jest.mock('../../data/ownership/use_ownership_api');
jest.mock('../../data/sources/use_fetch_sources', () => ({
  useFetchSources: () => ({ data: [] }),
}));
// The Learned in dropdown on Teams and Services asks the server for runs only when it is opened.
jest.mock('../knowledge/wiki/use_learned_in', () => ({
  ...jest.requireActual('../knowledge/wiki/use_learned_in'),
  useLearnedInRuns: () => ({ data: undefined, isFetching: false }),
}));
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
jest.mock('../../data/automations/use_automations', () => ({
  useFetchAutomations: () => ({ data: { automations: [] }, isLoading: false, isError: false }),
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
let mockWikiCount = 0;
jest.mock('./knowledge_card', () => ({
  useKnowledgeEntryCount: () => mockWikiCount,
}));
jest.mock('../knowledge/wiki/entry_flyout', () => ({
  EntryFlyout: ({ node }: { node?: { id: string } }) => (
    <div data-test-subj="nightshiftKnowledgeEntryMock">{node?.id}</div>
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
        navigateToApp: mockNavigateToApp,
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
  mockWikiCount = 0;
  scrollIntoView.mockClear();
  window.HTMLElement.prototype.scrollIntoView = scrollIntoView;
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

/** The Teams or Services page with its header actions (the header is a plain stand-in). */
const renderPage = (page: 'teams' | 'services') => {
  const history: MemoryHistory = createMemoryHistory({ initialEntries: [`/${page}`] });
  render(
    <EuiProvider>
      <I18nProvider>
        <Router history={history}>
          <OwnershipPage page={page} />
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

/** Picks an item of a flyout's footer Actions menu. */
const chooseAction = (flyout: string, key: string) => {
  fireEvent.click(screen.getByTestId(`${flyout}Actions`));
  fireEvent.click(screen.getByTestId(`${flyout}Action-${key}`));
};

/** Switches a flyout to its Evidence tab. */
const openEvidence = (flyout: 'nightshiftTeamFlyout' | 'nightshiftServiceFlyout') =>
  fireEvent.click(screen.getByTestId(`${flyout}Tab-evidence`));

/** Opens the team flyout's Services tab, where its services are. */
const openServicesTab = () => {
  const tab = screen.queryByTestId('nightshiftTeamFlyoutTab-services');
  if (tab && tab.getAttribute('aria-selected') !== 'true') {
    fireEvent.click(tab);
  }
};

/** The names in the team flyout's services tables, in order, with each row's state. */
/** Opens a flyout's Suggestions tab, where everything suggested about it is. */
const openSuggestionsTab = (flyout: 'nightshiftTeamFlyout' | 'nightshiftServiceFlyout') => {
  const tab = screen.getByTestId(`${flyout}Tab-suggestions`);
  if (tab.getAttribute('aria-selected') !== 'true') {
    fireEvent.click(tab);
  }
};

const serviceRows = () => {
  openServicesTab();
  return Array.from(
    screen
      .getByTestId('nightshiftTeamServices')
      .querySelectorAll<HTMLElement>('[data-test-subj^="nightshiftTeamServiceRow-"]')
  ).map((row) => ({
    name: row.getAttribute('data-test-subj')!.replace('nightshiftTeamServiceRow-', ''),
    state: row.getAttribute('data-state'),
  }));
};

describe('TeamsList', () => {
  it('opens on Known: only confirmed teams, with a Confirmed badge and the counts in the switch', () => {
    renderAt('/teams', '/teams', TeamsList);
    expect(rowNames('nightshiftTeamsTable')).toEqual(['Calm', 'Checkout']);
    const table = screen.getByTestId('nightshiftTeamsTable');
    // The Known tab says they are confirmed, so the rows carry no State column.
    expect(within(table).queryByTestId('nightshiftState-confirmed')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftTeamsView-known')).toHaveTextContent('Active2');
    expect(screen.getByTestId('nightshiftTeamsView-suggestions')).toHaveTextContent('Discovered1');
    // A field that differs and a suggested service: mixed, so the label counts them.
    expect(within(table).getByTestId('nightshiftReason-checkout')).toHaveTextContent(
      '2 things to review'
    );
    expect(within(table).queryByTestId('nightshiftReason-calm')).not.toBeInTheDocument();
  });

  it('shows a one-line strip with the suggestions and Review switches to them, in the URL', () => {
    const history = renderAt('/teams', '/teams', TeamsList);
    expect(screen.getByTestId('nightshiftSuggestionStripText')).toHaveTextContent(
      '1 suggestion to review'
    );
    fireEvent.click(screen.getByTestId('nightshiftSuggestionStripReview'));
    expect(history.location.search).toBe('?view=suggestions');
    expect(rowNames('nightshiftTeamsTable')).toEqual(['Opex Team']);
    expect(screen.queryByTestId('nightshiftSuggestionStrip')).not.toBeInTheDocument();
  });

  it('Suggestions shows the dashed Suggested badge with Add and Dismiss calling the API and a toast', async () => {
    renderAt('/teams?view=suggestions', '/teams', TeamsList);
    expect(screen.queryByTestId('nightshiftState-suggested')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftSuggestionAdd-opex'));
    expect(actions.acceptTeam.mutateAsync).toHaveBeenCalledWith({ id: 'opex' });
    await waitFor(() => expect(mockAddSuccess).toHaveBeenCalledWith({ title: 'Added Opex Team' }));
    fireEvent.click(screen.getByTestId('nightshiftSuggestionDismiss-opex'));
    expect(actions.dismissTeam.mutateAsync).toHaveBeenCalledWith({ id: 'opex' });
  });

  it('Discovered lists the teams with the most services first until a sort is chosen', () => {
    const service = (name: string) => ({ name, status: 'suggested' as const });
    const teams = [
      { ...opex, slug: 'a', name: 'Aardvark', services: [service('s1')] },
      {
        ...opex,
        slug: 'b',
        name: 'Badger',
        services: [service('s2'), service('s3'), service('s4')],
      },
      { ...opex, slug: 'c', name: 'Camel', services: [service('s5'), service('s6')] },
    ];
    (useOwnershipTeams as jest.Mock).mockReturnValue({ data: { teams }, isLoading: false });
    renderAt('/teams?view=suggestions', '/teams', TeamsList);
    const rows = within(screen.getByTestId('nightshiftTeamsTable')).getAllByRole('row');
    const order = rows.map((row) => row.textContent ?? '');
    const at = (name: string) => order.findIndex((text) => text.includes(name));
    expect(at('Badger')).toBeLessThan(at('Camel'));
    expect(at('Camel')).toBeLessThan(at('Aardvark'));
  });

  it('Add selected accepts every ticked team, one after another, with one toast', async () => {
    const many = ['a', 'b', 'c'].map((slug) => ({ ...opex, slug, name: slug.toUpperCase() }));
    (useOwnershipTeams as jest.Mock).mockReturnValue({ data: { teams: many }, isLoading: false });
    renderAt('/teams?view=suggestions', '/teams', TeamsList);
    // Nothing is selected to start with, and there is no bulk bar then.
    expect(screen.queryByTestId('nightshiftSelectionBar')).not.toBeInTheDocument();
    const table = screen.getByTestId('nightshiftTeamsTable');
    const boxes = within(table).getAllByRole('checkbox');
    expect(boxes.every((box) => !(box as HTMLInputElement).checked)).toBe(true);
    fireEvent.click(boxes[1]);
    fireEvent.click(boxes[3]);
    // The bar is on the same row as the total.
    expect(
      within(screen.getByTestId('nightshiftTeamsResultsToolbar')).getByTestId(
        'nightshiftSelectionBar'
      )
    ).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftSelectedCount')).toHaveTextContent('2 selected');
    expect(screen.getByTestId('nightshiftAddSelected')).toHaveTextContent('Add selected');
    fireEvent.click(screen.getByTestId('nightshiftAddSelected'));
    await waitFor(() => expect(actions.acceptTeam.mutateAsync).toHaveBeenCalledTimes(2));
    expect(actions.acceptTeam.mutateAsync).toHaveBeenNthCalledWith(1, { id: 'a' });
    expect(actions.acceptTeam.mutateAsync).toHaveBeenNthCalledWith(2, { id: 'c' });
    await waitFor(() => expect(mockAddSuccess).toHaveBeenCalledWith({ title: 'Added 2 teams' }));
    // Selection clears after the action.
    await waitFor(() =>
      expect(screen.queryByTestId('nightshiftSelectionBar')).not.toBeInTheDocument()
    );
  });

  it('Dismiss selected and Clear selection work from the bulk bar', async () => {
    const many = ['a', 'b'].map((slug) => ({ ...opex, slug, name: slug.toUpperCase() }));
    (useOwnershipTeams as jest.Mock).mockReturnValue({ data: { teams: many }, isLoading: false });
    renderAt('/teams?view=suggestions', '/teams', TeamsList);
    const boxes = within(screen.getByTestId('nightshiftTeamsTable')).getAllByRole('checkbox');
    fireEvent.click(boxes[1]);
    fireEvent.click(screen.getByTestId('nightshiftClearSelection'));
    expect(screen.queryByTestId('nightshiftSelectionBar')).not.toBeInTheDocument();
    fireEvent.click(boxes[2]);
    fireEvent.click(screen.getByTestId('nightshiftDismissSelected'));
    await waitFor(() => expect(actions.dismissTeam.mutateAsync).toHaveBeenCalledWith({ id: 'b' }));
  });

  it('Suggestions with no suggestions at all shows a prompt, not the table', () => {
    (useOwnershipTeams as jest.Mock).mockReturnValue({ data: { teams: [] }, isLoading: false });
    renderAt('/teams?view=suggestions', '/teams', TeamsList);
    expect(screen.getByTestId('nightshiftSuggestionsEmpty')).toHaveTextContent(
      'Nothing discovered yet'
    );
    expect(screen.getByTestId('nightshiftSuggestionsEmpty')).toHaveTextContent(
      'discovers teams as it explores'
    );
    expect(screen.queryByTestId('nightshiftTeamsTable')).not.toBeInTheDocument();
    expect(screen.queryByText(/Showing/)).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftEmptyDiscoverTeams')).toHaveTextContent('Manage teams');
  });

  it('Active with no teams at all says what to do', () => {
    (useOwnershipTeams as jest.Mock).mockReturnValue({ data: { teams: [] }, isLoading: false });
    renderAt('/teams', '/teams', TeamsList);
    expect(screen.getByTestId('nightshiftKnownEmpty')).toHaveTextContent(
      'Add a team or manage teams to get started.'
    );
  });

  it('a filter that narrows suggestions to none keeps the table with a Clear filters link', () => {
    (useOwnershipTeams as jest.Mock).mockReturnValue({ data: { teams: [opex] }, isLoading: false });
    renderAt('/teams?view=suggestions&q=zzzz', '/teams', TeamsList);
    expect(screen.queryByTestId('nightshiftSuggestionsEmpty')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftTeamsTable')).toHaveTextContent('No teams match');
    fireEvent.click(screen.getByTestId('nightshiftTeamsClearFilters'));
    expect(screen.getByTestId('nightshiftTeamsTable')).toHaveTextContent(opex.name);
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
    const history = renderAt('/teams', '/teams', () => <TeamsList onAdd={jest.fn()} />);
    const empty = screen.getByTestId('nightshiftKnownEmpty');
    expect(empty).toHaveTextContent('No teams yet');
    expect(empty).toHaveTextContent('We found 3 possible teams in');
    expect(screen.getByTestId('nightshiftSuggestionCount-c-rootly')).toHaveTextContent('Rootly 2');
    expect(screen.getByTestId('nightshiftSuggestionCount-c-pd')).toHaveTextContent('PagerDuty 1');
    expect(screen.getByTestId('nightshiftEmptyAdd')).toHaveTextContent('Add a team');
    fireEvent.click(screen.getByTestId('nightshiftReviewSuggestions'));
    expect(history.location.search).toBe('?view=suggestions');
  });

  it('Needs review narrows Known and is kept in the URL', () => {
    const history = renderAt('/teams', '/teams', TeamsList);
    expect(screen.getByTestId('nightshiftTeamsFilter-review')).toHaveTextContent('Review: Any');
    fireEvent.click(screen.getByTestId('nightshiftTeamsFilter-review'));
    fireEvent.click(screen.getByTestId('nightshiftTeamsFilter-reviewOption-1'));
    expect(history.location.search).toBe('?review=1');
    expect(rowNames('nightshiftTeamsTable')).toEqual(['Checkout']);
    expect(screen.getByTestId('nightshiftTeamsFilter-review')).toHaveTextContent(
      'Review: Needs review'
    );
  });

  it('has a Learned in dropdown that narrows to a scan or a kind of run, kept in the URL', () => {
    const scan = {
      kind: 'scan' as const,
      id: 'scan-1',
      label: 'GitHub scan · 9 Dec',
      at: '2026-12-09T10:00:00.000Z',
    };
    (useOwnershipTeams as jest.Mock).mockReturnValue({
      data: {
        teams: [
          { ...checkout, learned_in: scan, learned_in_changes: [{ ...scan, change: 'created' }] },
          calm,
        ],
      },
      isLoading: false,
    });
    const history = renderAt('/teams?learned_in=scan-1', '/teams', TeamsList);
    expect(screen.getByTestId('nightshiftTeamsFilter-learnedIn')).toHaveTextContent('Learned in');
    expect(rowNames('nightshiftTeamsTable')).toEqual(['Checkout']);
    fireEvent.click(screen.getByTestId('nightshiftTeamsFilter-learnedIn'));
    fireEvent.click(screen.getByTestId('nightshiftTeamsFilter-learnedInOption-run:scan-1'));
    expect(history.location.search).toBe('');
    expect(rowNames('nightshiftTeamsTable')).toEqual(['Calm', 'Checkout']);
    fireEvent.click(screen.getByTestId('nightshiftTeamsFilter-learnedInOption-kind:scan'));
    expect(history.location.search).toBe('?learned_in_kind=scan');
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

  it('has Add team, Manage teams and Manage with the API in the page header, not the body', () => {
    renderPage('teams');
    const header = screen.getByTestId('mockHeader');
    expect(within(header).getByTestId('nightshiftAddTeam')).toHaveTextContent('Add team');
    expect(within(header).getByTestId('nightshiftGiveContext')).toHaveTextContent('Manage teams');
    expect(within(header).getByTestId('nightshiftManageWithApi')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('nightshiftTeamsList')).queryByTestId('nightshiftAddTeam')
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftManageWithApi'));
    expect(screen.getByTestId('nightshiftApiFlyout')).toHaveTextContent(
      '/internal/ownership/teams'
    );
  });

  it('Manage teams opens the agent with a short manage prompt', () => {
    renderPage('teams');
    fireEvent.click(screen.getByTestId('nightshiftGiveContextTalk'));
    expect(mockOpenChat.mock.calls[0][0].initialMessage).toBe('Help me manage my teams');
  });

  it('Add team in the header opens the form and opens the new team', async () => {
    actions.createTeam.mutateAsync.mockResolvedValue({ slug: 'fresh' });
    const history = renderPage('teams');
    fireEvent.click(screen.getByTestId('nightshiftAddTeam'));
    fireEvent.change(screen.getByTestId('nightshiftTeamForm-name'), { target: { value: 'Fresh' } });
    fireEvent.click(screen.getByTestId('nightshiftTeamFormSave'));
    await waitFor(() => expect(history.location.search).toContain('team=fresh'));
    expect(actions.createTeam.mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Fresh' })
    );
  });

  it('has no "Ask Nightshift to find contact details" line under the total', () => {
    renderAt('/teams', '/teams', TeamsList);
    expect(screen.queryByTestId('nightshiftAskContacts')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftTeamsShowing')).toHaveTextContent('Showing 2 teams');
  });
});

describe('Services page header', () => {
  beforeEach(() => mockOpenChat.mockClear());

  it('has Add service, Manage services and Manage with the API in the header, not the body', () => {
    renderPage('services');
    const header = screen.getByTestId('mockHeader');
    expect(within(header).getByTestId('nightshiftAddService')).toHaveTextContent('Add service');
    expect(within(header).getByTestId('nightshiftGiveContext')).toHaveTextContent(
      'Manage services'
    );
    expect(within(header).getByTestId('nightshiftManageWithApi')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('nightshiftServicesList')).queryByTestId('nightshiftManageWithApi')
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftGiveContextTalk'));
    expect(mockOpenChat.mock.calls[0][0].initialMessage).toBe('Help me manage my services');
  });

  it('Add service saves an accepted record, toasts and opens the new service', async () => {
    actions.createService.mutateAsync.mockResolvedValue({ name: 'ledger' });
    const history = renderPage('services');
    fireEvent.click(screen.getByTestId('nightshiftAddService'));
    fireEvent.change(screen.getByTestId('nightshiftServiceForm-name'), {
      target: { value: 'ledger' },
    });
    fireEvent.click(screen.getByTestId('nightshiftServiceFormSave'));
    await waitFor(() => expect(history.location.search).toContain('service=ledger'));
    expect(actions.createService.mutateAsync).toHaveBeenCalledWith({ name: 'ledger' });
    expect(mockAddSuccess).toHaveBeenCalledWith({ title: 'Added ledger' });
  });
});

describe('TeamPage', () => {
  it('shows one Confirm for a suggested team, with Dismiss in a menu; Confirm calls the API', () => {
    renderTeam('/teams/opex');
    expect(screen.queryByTestId('nightshiftTeamAccept')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftTeamConfirm'));
    expect(actions.acceptTeam.mutate).toHaveBeenCalledWith(
      { id: 'opex' },
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
    // Once it is saved, a toast says so.
    actions.acceptTeam.mutate.mock.calls[0][1].onSuccess();
    expect(mockAddSuccess).toHaveBeenCalledWith({ title: 'Confirmed Opex Team' });
    // Dismiss is the cross beside the state, not in a menu.
    fireEvent.click(screen.getByTestId('nightshiftTeamFlyoutDismiss'));
    expect(actions.dismissTeam.mutate).toHaveBeenCalledWith({ id: 'opex' });
  });

  it('has no Accept for an accepted team and no To confirm block: a differing value sits on its field', () => {
    renderTeam('/teams/checkout');
    expect(screen.queryByTestId('nightshiftTeamConfirm')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftToConfirm')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftFieldSuggestion-slack_channel')).toBeInTheDocument();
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

  it('shows each contact field with its freshness; who set it is in Evidence', () => {
    renderTeam('/teams/checkout');
    expect(screen.getByTestId('nightshiftTeamField-slack_channelDot')).toHaveAttribute(
      'data-freshness',
      'differs'
    );
    // Who last set a field is an Evidence row, not a line under the value.
    expect(screen.getByTestId('nightshiftTeamField-slack_channel')).not.toHaveTextContent('Set ');
    expect(screen.getByTestId('nightshiftTeamField-pagerduty')).not.toHaveTextContent('Set ');
    expect(screen.queryByTestId('nightshiftLastSetLine')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftTeamField-pagerdutyDot')).toHaveAttribute(
      'data-freshness',
      'current'
    );
    openEvidence('nightshiftTeamFlyout');
    expect(screen.getByTestId('nightshiftEvidenceRow-set:slack_channel')).toHaveTextContent(
      'set via API by gitops-sync (platform-repo@a1b2c3)'
    );
    expect(screen.getByTestId('nightshiftEvidenceRow-set:pagerduty')).toHaveTextContent(
      'set in the UI by Ana'
    );
  });

  it('has a Services tab of confirmed and known services, a Suggestions tab for the rest, and opens a service in the same flyout', () => {
    const history = renderTeam('/teams/checkout');
    // Services are not on Overview; their tab carries the confirmed and known ones.
    expect(screen.queryByTestId('nightshiftTeamServices')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftTeamFlyoutTab-services')).toHaveTextContent(/^Services/);
    expect(screen.getByTestId('nightshiftTeamFlyoutTabCount-services')).toHaveTextContent('1');
    // Tabs: Overview, Services, Evidence, Suggestions (always last). Knowledge is a header link.
    expect(
      within(screen.getByTestId('nightshiftTeamFlyoutTabs'))
        .getAllByRole('tab')
        .map((tab) => tab.getAttribute('data-test-subj'))
    ).toEqual([
      'nightshiftTeamFlyoutTab-overview',
      'nightshiftTeamFlyoutTab-services',
      'nightshiftTeamFlyoutTab-evidence',
      'nightshiftTeamFlyoutTab-suggestions',
    ]);
    // The suggested service is not here, and there is no Suggested section.
    expect(serviceRows()).toEqual([{ name: 'checkout-api', state: 'confirmed' }]);
    expect(history.location.hash).toBe('#services');
    expect(screen.queryByTestId('nightshiftTeamServicesSection')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('nightshiftTeamServiceRow-checkout-worker')
    ).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId('nightshiftTeamServiceRow-checkout-api')).getByTestId(
        'nightshiftState-confirmed'
      )
    ).toBeInTheDocument();
    // Suggestions: the Slack value and the suggested service, each with Add and Dismiss.
    expect(screen.getByTestId('nightshiftTeamFlyoutTabCount-suggestions')).toHaveTextContent('2');
    openSuggestionsTab('nightshiftTeamFlyout');
    expect(history.location.hash).toBe('#suggestions');
    const worker = screen.getByTestId('nightshiftSuggestionRow-service:checkout-worker');
    // Grouped by what they are about, services first; no "What" column.
    expect(
      within(screen.getByTestId('nightshiftSuggestionsGroup-services')).getByTestId(
        'nightshiftSuggestionRow-service:checkout-worker'
      )
    ).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftSuggestionsTab')).not.toHaveTextContent('What');
    expect(
      within(worker).getByTestId('nightshiftSuggestionAdd-service:checkout-worker')
    ).toBeInTheDocument();
    expect(
      within(worker).getByTestId('nightshiftSuggestionDismiss-service:checkout-worker')
    ).toBeInTheDocument();
    const slack = screen.getByTestId('nightshiftSuggestionsGroup-slack_channel');
    expect(slack).toHaveTextContent('Slack');
    expect(screen.getByTestId('nightshiftSuggestionsGroupCount-slack_channel')).toHaveTextContent(
      '1'
    );
    expect(within(slack).getByTestId('nightshiftSuggestionRow-s1')).toHaveTextContent(
      '#checkout-alerts'
    );
    expect(
      screen
        .getAllByTestId(/^nightshiftSuggestionsGroup-[a-z_]+$/)
        .map((group) => group.getAttribute('data-test-subj'))
    ).toEqual(['nightshiftSuggestionsGroup-services', 'nightshiftSuggestionsGroup-slack_channel']);
    // One suggestion in a group: only the tab-wide Accept all.
    expect(screen.queryByTestId('nightshiftAcceptGroup-services')).not.toBeInTheDocument();
    // A service opens as a child flyout on top of this one.
    openServicesTab();
    fireEvent.click(screen.getByTestId('nightshiftRelated-service:checkout-api'));
    expect(new URLSearchParams(history.location.search).get('service')).toBe('checkout-api');
    expect(new URLSearchParams(history.location.search).get('from')).toBeNull();
  });

  it('the Services tab nudges to the suggested services, and Review opens them in Suggestions', () => {
    const history = renderTeam('/teams/checkout');
    openServicesTab();
    const nudge = screen.getByTestId('nightshiftTeamSuggestedServicesNudge');
    expect(nudge).toHaveTextContent('1 suggested service');
    expect(nudge).not.toHaveTextContent('services');
    fireEvent.click(screen.getByTestId('nightshiftTeamReviewSuggestedServices'));
    expect(history.location.hash).toBe('#suggestions');
    expect(screen.getByTestId('nightshiftSuggestionsGroup-services')).toBeInTheDocument();
  });

  it('a single group has its own Accept all (N) and no second one; a column empty on every row is left out', () => {
    const view = (key: string, seenAt?: string): SuggestionView =>
      ({
        key,
        entity: 'team',
        objectId: 'checkout',
        field: 'services',
        suggested: key,
        seenAt,
        differs: false,
        item: {} as never,
      }) as SuggestionView;
    render(
      <EuiProvider>
        <I18nProvider>
          <Router history={createMemoryHistory()}>
            <SuggestionsTab
              target={{ kind: 'team', id: 'checkout' }}
              suggestions={[view('a'), view('b')]}
              canManage
            />
          </Router>
        </I18nProvider>
      </EuiProvider>
    );
    const accept = screen.getAllByText(/^Accept all/);
    expect(accept).toHaveLength(1);
    expect(screen.getByTestId('nightshiftAcceptAllSuggestions')).toHaveTextContent(
      'Accept all (2)'
    );
    const group = screen.getByTestId('nightshiftSuggestionsGroup-services');
    const headers = within(group)
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent);
    // Named for what is suggested; no When (no row has a time), no Source (none has one).
    expect(headers[0]).toBe('Service');
    expect(headers).not.toContain('When');
    expect(headers).not.toContain('Source');
    expect(screen.getByTestId('nightshiftSuggestionAdd-a')).toHaveAccessibleName('Accept a');
  });

  it('the nudge says when there are no known services yet, in the plural, and hides with none', () => {
    const onReview = jest.fn();
    const { rerender } = render(
      <I18nProvider>
        <SuggestedServicesNudge count={2} hasKnown={false} onReview={onReview} />
      </I18nProvider>
    );
    expect(screen.getByTestId('nightshiftTeamSuggestedServicesNudge')).toHaveTextContent(
      'No known services yet. 2 suggested services to review.'
    );
    fireEvent.click(screen.getByTestId('nightshiftTeamReviewSuggestedServices'));
    expect(onReview).toHaveBeenCalled();
    rerender(
      <I18nProvider>
        <SuggestedServicesNudge count={0} hasKnown={false} onReview={onReview} />
      </I18nProvider>
    );
    expect(screen.queryByTestId('nightshiftTeamSuggestedServicesNudge')).not.toBeInTheDocument();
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
      { name: 'checkout-worker', state: 'known' },
    ]);
    expect(screen.queryByTestId('nightshiftAcceptAllServices')).not.toBeInTheDocument();
  });

  it('Accept and Dismiss on a suggestion call the API; Accept all accepts each', async () => {
    const many = {
      ...checkout,
      suggestions: [],
      services: ['a', 'b', 'c'].map((name) => ({ name, status: 'suggested' as const })),
    };
    (useOwnershipTeam as jest.Mock).mockReturnValue({ data: many, isLoading: false });
    renderTeam('/teams/checkout');
    openSuggestionsTab('nightshiftTeamFlyout');
    fireEvent.click(screen.getByTestId('nightshiftSuggestionAdd-service:a'));
    expect(actions.acceptService.mutateAsync).toHaveBeenCalledWith({ id: 'a', team: 'checkout' });
    fireEvent.click(screen.getByTestId('nightshiftSuggestionDismiss-service:b'));
    expect(actions.dismissService.mutateAsync).toHaveBeenCalledWith({ id: 'b', team: 'checkout' });
    actions.acceptService.mutateAsync.mockClear();
    fireEvent.click(screen.getByTestId('nightshiftAcceptAllSuggestions'));
    await waitFor(() => expect(actions.acceptService.mutateAsync).toHaveBeenCalledTimes(3));
    expect(actions.acceptService.mutateAsync).toHaveBeenNthCalledWith(3, {
      id: 'c',
      team: 'checkout',
    });
  });

  it('lists every suggested service on the Suggestions tab with its count and Accept all', () => {
    const names = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ name: `s${i}`, status: 'suggested' as const }));
    (useOwnershipTeam as jest.Mock).mockReturnValue({
      data: { ...checkout, suggestions: [], services: names(12) },
      isLoading: false,
    });
    renderTeam('/teams/checkout');
    expect(screen.getByTestId('nightshiftTeamFlyoutTabCount-suggestions')).toHaveTextContent('12');
    expect(screen.getByTestId('nightshiftTeamFlyoutTabCount-services')).toHaveTextContent('0');
    openSuggestionsTab('nightshiftTeamFlyout');
    expect(
      screen
        .getByTestId('nightshiftSuggestionsTab')
        .querySelectorAll('[data-test-subj^="nightshiftSuggestionRow-"]')
    ).toHaveLength(12);
    expect(screen.getByTestId('nightshiftAcceptAllSuggestions')).toHaveTextContent(
      'Accept all (12)'
    );
  });

  it('a team with no suggestions says so on its Suggestions tab', () => {
    (useOwnershipTeam as jest.Mock).mockReturnValue({
      data: { ...checkout, suggestions: [], services: [] },
      isLoading: false,
    });
    renderTeam('/teams/checkout');
    openSuggestionsTab('nightshiftTeamFlyout');
    expect(screen.getByTestId('nightshiftSuggestionsEmpty')).toHaveTextContent('No suggestions');
  });

  it('edits a field in place: the pencil opens it, Enter saves only that field', async () => {
    renderTeam('/teams/checkout');
    // No Edit form: not in Actions, not in the header.
    fireEvent.click(screen.getByTestId('nightshiftTeamFlyoutActions'));
    expect(screen.queryByTestId('nightshiftTeamFlyoutAction-edit')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftTeamFlyoutAction-api')).toBeInTheDocument();
    const edit = screen.getByTestId('nightshiftFieldEdit-email');
    expect(edit).toHaveAccessibleName('Edit email');
    fireEvent.click(edit);
    const input = screen.getByTestId('nightshiftTeamEdit-email');
    fireEvent.change(input, { target: { value: 'not an address' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(actions.patchTeam.mutateAsync).not.toHaveBeenCalled();
    expect(screen.getByTestId('nightshiftFieldEditor-email')).toHaveTextContent(
      'Enter an address like'
    );
    fireEvent.change(input, { target: { value: 'checkout@example.com' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(actions.patchTeam.mutateAsync).toHaveBeenCalledWith({
      id: 'checkout',
      body: { email: 'checkout@example.com' },
    });
    await waitFor(() =>
      expect(screen.queryByTestId('nightshiftFieldEditor-email')).not.toBeInTheDocument()
    );
  });

  it('Escape or the cross leaves a field as it was', () => {
    renderTeam('/teams/checkout');
    fireEvent.click(screen.getByTestId('nightshiftFieldEdit-slack_channel'));
    const input = screen.getByTestId('nightshiftTeamEdit-slack_channel');
    expect(input).toHaveValue('#checkout-alerts');
    fireEvent.change(input, { target: { value: '#other' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByTestId('nightshiftFieldEditor-slack_channel')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftFieldEdit-slack_channel'));
    fireEvent.click(screen.getByTestId('nightshiftFieldCancel-slack_channel'));
    expect(actions.patchTeam.mutateAsync).not.toHaveBeenCalled();
  });

  it('renames a team from the pencil beside its name', async () => {
    renderTeam('/teams/checkout');
    fireEvent.click(screen.getByTestId('nightshiftTeamFlyoutRename'));
    const input = screen.getByTestId('nightshiftTeamFlyoutNameInput');
    fireEvent.change(input, { target: { value: 'Checkout Squad' } });
    fireEvent.click(screen.getByTestId('nightshiftTeamFlyoutNameSave'));
    expect(actions.patchTeam.mutateAsync).toHaveBeenCalledWith({
      id: 'checkout',
      body: { name: 'Checkout Squad' },
    });
    await waitFor(() =>
      expect(screen.queryByTestId('nightshiftTeamFlyoutNameInput')).not.toBeInTheDocument()
    );
  });

  it('says when there is no such team', () => {
    renderTeam('/teams/nope');
    expect(screen.getByTestId('nightshiftTeamPageNotFound')).toBeInTheDocument();
  });
});

describe('ServicesList', () => {
  it('has a Learned in dropdown that narrows to what a scan found', () => {
    const scan = {
      kind: 'scan' as const,
      id: 'scan-1',
      label: 'GitHub scan · 9 Dec',
      at: '2026-12-09T10:00:00.000Z',
    };
    (useOwnershipServices as jest.Mock).mockReturnValue({
      data: {
        services: services.map((service) =>
          service.name === 'cart'
            ? { ...service, learned_in: scan, learned_in_changes: [{ ...scan, change: 'created' }] }
            : service
        ),
      },
      isLoading: false,
    });
    const history = renderAt('/services', '/services', ServicesList);
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-learnedIn'));
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-learnedInOption-kind:scan'));
    expect(history.location.search).toBe('?learned_in_kind=scan');
    expect(rowNames('nightshiftServicesTable')).toEqual(['cart']);
  });

  it('lists the known services with their owner and a Confirmed badge', () => {
    renderAt('/services', '/services', ServicesList);
    expect(rowNames('nightshiftServicesTable')).toEqual(['accounting', 'cart', 'payments-api']);
    expect(screen.getByTestId('nightshiftServicesView-known')).toHaveTextContent('Active3');
  });

  it('the old unowned=1 link maps to Owner: No owner', () => {
    renderAt('/services?unowned=1', '/services', ServicesList);
    expect(rowNames('nightshiftServicesTable')).toEqual(['accounting']);
    expect(screen.getByTestId('nightshiftServicesFilter-owner')).toHaveTextContent(
      'Owner: No owner'
    );
  });

  it('the Owner dropdown is Any by default and picks Has owner or No owner, in the URL', () => {
    const history = renderAt('/services', '/services', ServicesList);
    const button = screen.getByTestId('nightshiftServicesFilter-owner');
    expect(button).toHaveTextContent('Owner: Any');
    fireEvent.click(button);
    expect(screen.getByTestId('nightshiftServicesFilter-ownerOption-has')).toHaveTextContent(
      'Has owner'
    );
    expect(screen.getByTestId('nightshiftServicesFilter-ownerOption-none')).toHaveTextContent(
      'No owner'
    );
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-ownerOption-has'));
    expect(history.location.search).toBe('?owner=has');
    expect(rowNames('nightshiftServicesTable')).toEqual(['cart', 'payments-api']);
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-owner'));
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-ownerOption-none'));
    expect(history.location.search).toBe('?owner=none');
    expect(rowNames('nightshiftServicesTable')).toEqual(['accounting']);
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-owner'));
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-ownerOption-__any__'));
    expect(history.location.search).toBe('');
  });

  it('every dropdown reads Name: Any and is highlighted only when off its default', () => {
    renderAt('/services?owner=none', '/services', ServicesList);
    const names = ['team', 'owner', 'telemetry', 'review', 'source'];
    const text = (key: string) => screen.getByTestId(`nightshiftServicesFilter-${key}`);
    expect(text('team')).toHaveTextContent('Team: Any');
    expect(text('telemetry')).toHaveTextContent('Telemetry: Any');
    expect(text('review')).toHaveTextContent('Review: Any');
    expect(text('source')).toHaveTextContent('Source: Any');
    expect(text('owner')).toHaveTextContent('Owner: No owner');
    for (const key of names) {
      expect(text(key).className.includes('hasActiveFilters')).toBe(key === 'owner');
    }
    expect(screen.queryByText('Unowned')).not.toBeInTheDocument();
  });

  it('the toolbar has no chip-style toggle filters and wraps its dropdowns', () => {
    renderAt('/services', '/services', ServicesList);
    expect(document.querySelectorAll('[data-test-subj*="nightshiftServicesToggle"]')).toHaveLength(
      0
    );
    expect(
      screen.getByTestId('nightshiftServicesFilterBar').querySelectorAll('[aria-pressed]')
    ).toHaveLength(0);
    // One filter bar: every button, Source included, is a child of the same single group.
    const bar = screen.getByTestId('nightshiftServicesFilters');
    expect(bar.className).toContain('euiFilterGroup');
    expect(bar.querySelectorAll('.euiFilterGroup')).toHaveLength(0);
    for (const key of ['team', 'owner', 'telemetry', 'review']) {
      expect(bar).toContainElement(screen.getByTestId(`nightshiftServicesFilter-${key}`));
    }
    expect(bar).toContainElement(screen.getByTestId('nightshiftServicesFilter-source'));
    expect(screen.queryByTestId('nightshiftServicesFilter-sourceGroup')).not.toBeInTheDocument();
    expect(
      window.getComputedStyle(screen.getByTestId('nightshiftServicesFilterBar')).flexWrap
    ).toBe('wrap');
  });

  describe('confidence', () => {
    const levelOf = (name: string) =>
      screen.getByTestId(`nightshiftConfidence-${name}`).getAttribute('data-confidence');

    it('shows High, Medium or Low against every row, with the reasons on hover', async () => {
      renderAt('/services', '/services', ServicesList);
      for (const name of rowNames('nightshiftServicesTable')) {
        expect(['high', 'medium', 'low']).toContain(levelOf(name));
        expect(screen.getByTestId(`nightshiftConfidence-${name}`)).toHaveTextContent(
          /High|Medium|Low/
        );
      }
    });

    it('sorts by Confidence, High first, and keeps it in the URL', () => {
      const history = renderAt('/services?sort=confidence:asc', '/services', ServicesList);
      const order = ['high', 'medium', 'low'];
      const levels = rowNames('nightshiftServicesTable').map((name) =>
        order.indexOf(levelOf(name)!)
      );
      expect(levels).toEqual([...levels].sort());
      expect(history.location.search).toBe('?sort=confidence:asc');
    });

    it('the Confidence filter is Any by default, counts each level and sets confidence in the URL', () => {
      const history = renderAt('/services', '/services', ServicesList);
      const all = rowNames('nightshiftServicesTable');
      const button = screen.getByTestId('nightshiftServicesFilter-confidence');
      expect(button).toHaveTextContent('Confidence: Any');
      expect(screen.getByTestId('nightshiftServicesFilters')).toContainElement(button);
      const present = ['high', 'medium', 'low'].find((level) =>
        all.some((name) => levelOf(name) === level)
      )!;
      fireEvent.click(button);
      expect(
        screen.getByTestId(`nightshiftServicesFilter-confidenceOption-${present}`)
      ).toHaveTextContent(String(all.filter((name) => levelOf(name) === present).length));
      fireEvent.click(screen.getByTestId(`nightshiftServicesFilter-confidenceOption-${present}`));
      expect(history.location.search).toBe(`?confidence=${present}`);
      expect(rowNames('nightshiftServicesTable')).toEqual(
        all.filter((name) => levelOf(name) === present)
      );
    });

    it('reads confidence from the URL, several levels at once', () => {
      renderAt('/services?confidence=low,medium', '/services', ServicesList);
      for (const name of rowNames('nightshiftServicesTable')) {
        expect(['low', 'medium']).toContain(levelOf(name));
      }
      expect(screen.getByTestId('nightshiftServicesFilter-confidence')).toHaveTextContent(
        'Confidence'
      );
    });

    it('groups by Confidence in High, Medium, Low order', () => {
      renderAt('/services?group=confidence', '/services', ServicesList);
      const groups = screen.getByTestId('nightshiftServicesGroups');
      expect(groups).toBeInTheDocument();
    });

    it('teams get the column and the filter too', () => {
      const history = renderAt('/teams', '/teams', TeamsList);
      for (const name of rowNames('nightshiftTeamsTable')) {
        expect(
          screen.getByTestId(`nightshiftConfidence-${name.toLowerCase()}`)
        ).toBeInTheDocument();
      }
      fireEvent.click(screen.getByTestId('nightshiftTeamsFilter-confidence'));
      fireEvent.click(screen.getByTestId('nightshiftTeamsFilter-confidenceOption-low'));
      expect(history.location.search).toBe('?confidence=low');
    });
  });

  it('Needs review keeps services with something to confirm', () => {
    const history = renderAt('/services', '/services', ServicesList);
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-review'));
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-reviewOption-1'));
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
      expect(within(table).getAllByTestId('nightshiftState-known')).toHaveLength(2);
      expect(screen.getByTestId('nightshiftSuggestionStripText')).toHaveTextContent(
        '2 suggestions to review'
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
      expect(empty).toHaveTextContent('No services yet');
      expect(empty).toHaveTextContent('We found 2 possible services in');
      expect(screen.getByTestId('nightshiftSuggestionCount-c-rootly')).toHaveTextContent(
        'Rootly 1'
      );
    });

    it('the Team filter lists every team on the Suggestions tab too', () => {
      renderAt('/services?view=suggestions', '/services', ServicesList);
      fireEvent.click(screen.getByTestId('nightshiftServicesFilter-team'));
      const panel = screen.getByTestId('nightshiftServicesFilter-teamPanel');
      // Checkout owns nothing suggested here, and is still offered, with a count of 0.
      expect(
        within(panel).getByTestId('nightshiftServicesFilter-teamOption-checkout')
      ).toHaveTextContent('0');
    });

    it('the Team filter lists teams flat with a state mark, not Active/Discovered headings', () => {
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
      const panel = screen.getByTestId('nightshiftServicesFilter-teamPanel');
      expect(
        within(panel).queryByTestId('nightshiftServicesFilter-teamGroup-active')
      ).not.toBeInTheDocument();
      expect(
        within(panel).queryByTestId('nightshiftServicesFilter-teamGroup-suggested')
      ).not.toBeInTheDocument();
      expect(panel.querySelectorAll('[role="option"] [role="img"]').length).toBeGreaterThan(0);
      expect(
        within(panel).getByTestId('nightshiftServicesFilter-teamMark-opex')
      ).toBeInTheDocument();
    });

    it('the Team filter search finds options without group headings', () => {
      const options = [
        ...Array.from({ length: 8 }, (_, i) => ({
          value: `c${i}`,
          label: `Alpha ${i}`,
          group: 'confirmed' as const,
        })),
        { value: 's', label: 'Zulu', group: 'suggested' as const },
      ];
      render(<FilterDropdown label="Team" options={options} grouped testSubject="tf" />);
      fireEvent.click(screen.getByTestId('tf'));
      fireEvent.change(screen.getByTestId('tfSearch'), { target: { value: 'zul' } });
      expect(screen.getByTestId('tfOption-s')).toBeInTheDocument();
      expect(screen.queryByTestId('tfOption-c0')).not.toBeInTheDocument();
      expect(screen.queryByTestId('tfGroup-suggested')).not.toBeInTheDocument();
    });
  });
});

describe('ServiceFlyout', () => {
  it('opens from the URL with the owner, freshness, last-set line, telemetry and To confirm', () => {
    renderAt('/services?service=payments-api', '/services', ServicesList);
    const flyout = screen.getByTestId('nightshiftServiceFlyout');
    expect(flyout).toHaveTextContent('payments-api');
    expect(screen.getByTestId('nightshiftServiceOwner')).toHaveTextContent('Checkout');
    expect(screen.getByTestId('nightshiftServiceOwnerLink')).toHaveTextContent('owner confirmed');
    expect(screen.getByTestId('nightshiftServiceOwner')).not.toHaveTextContent('Set in the UI');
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
    expect(within(flyout).queryByTestId('nightshiftToConfirm')).not.toBeInTheDocument();
    expect(within(flyout).getByTestId('nightshiftFieldSuggestion-owner')).toBeInTheDocument();
    openEvidence('nightshiftServiceFlyout');
    expect(screen.getByTestId('nightshiftEvidenceRow-source:rootly')).toBeInTheDocument();
  });

  it('links a service to its wiki entries from the header, with the count and a hover', () => {
    mockWikiCount = 3;
    renderAt('/services?service=payments-api', '/services', ServicesList);
    const link = within(screen.getByTestId('nightshiftServiceFlyout')).getByTestId(
      'nightshiftHeaderWikiLink'
    );
    expect(link).toHaveTextContent('3');
    expect(link).toHaveAttribute(
      'href',
      '/app/nightshift/knowledge/wiki?svc=payments-api&view=explore&service=payments-api&node=service%3Apayments-api'
    );
    expect(link).toHaveAttribute(
      'aria-label',
      '3 wiki entries about payments-api. Shows them in the wiki graph.'
    );
    expect(screen.queryByTestId('nightshiftServiceFlyoutTab-knowledge')).not.toBeInTheDocument();
  });

  it('hides the wiki link when there are no entries', () => {
    renderAt('/services?service=payments-api', '/services', ServicesList);
    expect(screen.queryByTestId('nightshiftHeaderWikiLink')).not.toBeInTheDocument();
  });

  it('has no Telemetry row, and says when service.name has not had it', () => {
    renderAt('/services?service=accounting', '/services', ServicesList);
    const flyout = screen.getByTestId('nightshiftServiceFlyout');
    expect(within(flyout).queryByText('Telemetry')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftServiceSeenInData')).toHaveTextContent(
      'Not in service.name in the last 7 days'
    );
  });

  it('Manage with the API shows the API and As code (no Form), and Done goes back', () => {
    renderAt('/services?service=cart', '/services', ServicesList);
    const flyout = screen.getByTestId('nightshiftServiceFlyout');
    expect(
      within(flyout).queryByTestId('nightshiftServiceFlyoutManageWithApi')
    ).not.toBeInTheDocument();
    chooseAction('nightshiftServiceFlyout', 'api');
    expect(screen.queryByTestId('nightshiftServiceEditTab-form')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftApiInstructions')).toHaveTextContent(
      '/internal/ownership/services/cart/_accept'
    );
    fireEvent.click(screen.getByTestId('nightshiftServiceEditTab-code'));
    expect(screen.getByTestId('nightshiftServiceEditYaml')).toHaveTextContent('name: "cart"');
    expect(screen.getByTestId('nightshiftServiceEditCopyYaml')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftServiceEditDone'));
    expect(screen.getByTestId('nightshiftObjectDetails')).toBeInTheDocument();
  });

  it('a team has the same API and As code views', () => {
    renderTeam('/teams?team=checkout');
    chooseAction('nightshiftTeamFlyout', 'code');
    fireEvent.click(screen.getByTestId('nightshiftTeamEditTab-api'));
    expect(screen.getByTestId('nightshiftApiInstructions')).toHaveTextContent(
      '/internal/ownership/teams'
    );
    fireEvent.click(screen.getByTestId('nightshiftTeamEditTab-code'));
    expect(screen.getByTestId('nightshiftTeamEditYaml')).toHaveTextContent('name: "Checkout"');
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

  it('the State cell is only the mark: no Elasticsearch logo beside it', () => {
    renderAt('/services', '/services', ServicesList);
    const row = screen.getByTestId('nightshiftObservedService-ghost').closest('tr')!;
    expect(within(row).queryByTestId('nightshiftStateFromData-ghost')).not.toBeInTheDocument();
    const state = row.querySelectorAll('td')[1];
    expect(state.querySelectorAll('[data-test-subj^="nightshiftState"]')).toHaveLength(1);
  });

  it('has one Telemetry column of signal chips, and no In data or Not in data chips', () => {
    renderAt('/services', '/services', ServicesList);
    const headers = within(screen.getByTestId('nightshiftServicesTable'))
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent);
    expect(headers.filter((name) => name?.startsWith('Telemetry'))).toHaveLength(1);
    expect(screen.queryByText('Not seen')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftServicesToggle-data-in')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftServicesToggle-data-out')).not.toBeInTheDocument();
    expect(screen.queryByText('In data')).not.toBeInTheDocument();
    expect(screen.queryByText('Not in data')).not.toBeInTheDocument();
    const ghost = screen.getByTestId('nightshiftTelemetry-ghost');
    expect(within(ghost).getByTestId('nightshiftTelemetry-ghost-traces')).toHaveTextContent(
      'Traces'
    );
    expect(within(ghost).getByTestId('nightshiftTelemetry-ghost-logs')).toHaveTextContent('Logs');
    expect(within(ghost).queryByText('Metrics')).not.toBeInTheDocument();
    // No signals: a dash.
    expect(screen.getByTestId('nightshiftTelemetry-cart')).toHaveTextContent('—');
  });

  it('the Telemetry dropdown is Any by default and chooses Has telemetry or No telemetry, in the URL', () => {
    const history = renderAt('/services', '/services', ServicesList);
    const button = screen.getByTestId('nightshiftServicesFilter-telemetry');
    expect(button).toHaveTextContent('Telemetry: Any');
    fireEvent.click(button);
    expect(screen.getByTestId('nightshiftServicesFilter-telemetryOption-has')).toHaveTextContent(
      'Has telemetry'
    );
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-telemetryOption-has'));
    expect(history.location.search).toBe('?telemetry=has');
    expect(rowNames('nightshiftServicesTable')).toEqual(['ghost']);
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-telemetry'));
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-telemetryOption-none'));
    expect(history.location.search).toBe('?telemetry=none');
    expect(screen.queryByTestId('nightshiftObservedService-ghost')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftServicesFilter-telemetry')).toHaveTextContent(
      'Telemetry: No telemetry'
    );
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-telemetry'));
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-telemetryOption-__any__'));
    expect(history.location.search).toBe('');
    expect(screen.getByTestId('nightshiftObservedService-ghost')).toBeInTheDocument();
  });

  it('an old ?data=in or ?data=out link maps to the Telemetry filter', () => {
    renderAt('/services?data=in', '/services', ServicesList);
    expect(screen.getByTestId('nightshiftServicesFilter-telemetry')).toHaveTextContent(
      'Telemetry: Has telemetry'
    );
    expect(rowNames('nightshiftServicesTable')).toEqual(['ghost']);
    cleanup();
    renderAt('/services?data=out', '/services', ServicesList);
    expect(screen.getByTestId('nightshiftServicesFilter-telemetry')).toHaveTextContent(
      'Telemetry: No telemetry'
    );
    expect(screen.queryByTestId('nightshiftObservedService-ghost')).not.toBeInTheDocument();
  });

  it('the Source multi-select stays, with Elasticsearch among the sources', () => {
    renderAt('/services', '/services', ServicesList);
    const button = screen.getByTestId('nightshiftServicesFilter-source');
    expect(button).toHaveTextContent('Source: Any');
    fireEvent.click(button);
    const first = screen
      .getByTestId('nightshiftServicesFilter-sourcePanel')
      .querySelector('[role="option"]');
    expect(first).toHaveAttribute(
      'data-test-subj',
      'nightshiftServicesFilter-sourceOption-elasticsearch'
    );
    expect(screen.queryByTestId('nightshiftServicesFilter-sourceClear')).not.toBeInTheDocument();
    expect(screen.queryByText('Match all selected')).not.toBeInTheDocument();
  });

  it('the Seen in cell names each source on hover, and leaves telemetry to its own column', async () => {
    renderAt('/services', '/services', ServicesList);
    fireEvent.mouseOver(screen.getByTestId('nightshiftSeenIn-ghost'));
    expect((await screen.findAllByText(/Elasticsearch data/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Seen in traces/)).not.toBeInTheDocument();
  });

  it('the Telemetry cell says which datasets and when on hover', async () => {
    renderAt('/services', '/services', ServicesList);
    fireEvent.mouseOver(screen.getByTestId('nightshiftTelemetry-ghost-traces'));
    expect(await screen.findByText(/Traces: apm · last seen 5 min ago/)).toBeInTheDocument();
    fireEvent.mouseOver(screen.getByTestId('nightshiftTelemetry-ghost-logs'));
    expect(
      await screen.findByText(/Logs: generic\.otel · last seen 2 min ago/)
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
    expect(traces).toHaveTextContent('Seen in service.name: traces · apm');
    expect(traces).toHaveTextContent('5 min ago');
    const links = within(traces).getAllByTestId('nightshiftEvidenceLink');
    expect(links.map((link) => link.textContent)).toEqual(['Discover', 'APM']);
    expect(links[1]).toHaveAttribute('href', '/app/apm/services/ghost/overview');
    expect(links[0].getAttribute('href')).toContain('/app/discover#/?_g=');
    const logs = screen.getByTestId('nightshiftEvidenceRow-data:logs:generic.otel');
    expect(logs).toHaveTextContent('Seen in service.name: logs · generic.otel');
    expect(logs).toHaveTextContent('2 min ago');
    expect(within(logs).getAllByTestId('nightshiftEvidenceLink')).toHaveLength(1);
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
    // Wiki entries have their own Knowledge tab; the Evidence table leaves them out.
    expect(useOwnershipService).toHaveBeenCalledWith('cart');
    expect(screen.queryByTestId('nightshiftEvidenceRow-wiki:r1:0')).not.toBeInTheDocument();
    cleanup();
    (useOwnershipTeam as jest.Mock).mockReturnValue({
      data: { ...calm, wiki_evidence: wiki },
      isLoading: false,
      isError: false,
    });
    renderTeam('/teams?team=calm');
    openEvidence('nightshiftTeamFlyout');
    expect(screen.queryByTestId('nightshiftEvidenceRow-wiki:r1:0')).not.toBeInTheDocument();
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
    expect(actions.acceptService.mutate).toHaveBeenCalledWith(
      { id: 'found', team: undefined },
      expect.objectContaining({ onSuccess: expect.any(Function) })
    );
    actions.acceptService.mutate.mock.calls[0][1].onSuccess();
    expect(mockAddSuccess).toHaveBeenCalledWith({ title: 'Confirmed found' });
    fireEvent.click(screen.getByTestId('nightshiftServiceFlyoutDismiss'));
    expect(actions.dismissService.mutate).toHaveBeenCalledWith({ id: 'found', team: undefined });
  });

  it('Evidence is a tab: Status first, then where it was found and what sources reported, with links', () => {
    openFlyout(marked);
    expect(screen.queryByTestId('nightshiftEvidence')).not.toBeInTheDocument();
    const tab = screen.getByTestId('nightshiftServiceFlyoutTab-evidence');
    expect(tab).toHaveAttribute('aria-selected', 'false');
    // The mark, one row per source (PagerDuty found it, Rootly reported its owner), the report.
    expect(tab).toHaveTextContent(/^Evidence/);
    expect(screen.getByTestId('nightshiftServiceFlyoutTabCount-evidence')).toHaveTextContent('4');
    fireEvent.click(tab);
    const section = screen.getByTestId('nightshiftEvidence');
    // One table of rows (what was seen, source, when, links), not sections.
    expect(section.querySelectorAll('[data-section]')).toHaveLength(0);
    expect(screen.getByTestId('nightshiftEvidenceRow-source:pagerduty')).toHaveTextContent(
      'Found in PagerDuty'
    );
    expect(screen.getByTestId('nightshiftEvidenceRow-mark')).toHaveTextContent(
      'Found by the PagerDuty import'
    );
    const reported = screen.getByTestId('nightshiftEvidenceRow-rootly|owner|payments');
    expect(reported).toHaveTextContent('Owner: Payments');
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
      'Confirmed by Ana in the UI'
    );
    expect(screen.getByTestId('nightshiftEvidenceRow-mark')).toHaveTextContent('3 days ago');
    expect(screen.queryByTestId('nightshiftServiceFlyoutConfirm')).not.toBeInTheDocument();
  });

  it('shows an owner move as a suggestion icon on Owner, not as a block', () => {
    openFlyout(services[0]);
    expect(screen.queryByTestId('nightshiftToConfirm')).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId('nightshiftKeyFact-owner')).getByTestId(
        'nightshiftFieldSuggestion-owner'
      )
    ).toBeInTheDocument();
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
    expect(screen.getByTestId('nightshiftEvidenceTable')).toBeInTheDocument();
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
    // The number of values is a small badge, not "· 2 values" in the label.
    expect(panel).toHaveTextContent('Team2');
    expect(panel).toHaveTextContent('State2');
    expect(panel).not.toHaveTextContent('values');
    fireEvent.click(screen.getByTestId('nightshiftServicesGroupByOption-state'));
    expect(history.location.search).toContain('group=state');
    expect(window.localStorage.getItem('nightshift.ownership.groupBy.services')).toBe('state');
  });

  it('reads the remembered choice when the URL has none, and the toolbar total stays the real total', () => {
    window.localStorage.setItem('nightshift.ownership.groupBy.services', 'state');
    renderAt('/services', '/services', ServicesList);
    expect(screen.getByTestId('nightshiftServicesGroups')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftServicesView-known')).toHaveTextContent('Active4');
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
    expect(screen.getByTestId('nightshiftServicesFilter-review')).toHaveTextContent('Review: Any');
    expect(rowNames('nightshiftServicesTable')).toEqual(['accounting']);
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-review'));
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-reviewOption-1'));
    expect(screen.getByText('No services match')).toBeInTheDocument();
  });

  it('a suggested owner reads "Suggested owner: Kibana" with one short sentence on hover, and no popover', async () => {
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
    expect(cell).toHaveTextContent('1 suggested owner');
    expect(cell).not.toHaveTextContent('Kibana');
    fireEvent.mouseOver(screen.getByTestId('nightshiftReason-kibanaLabel'));
    expect(await screen.findByText('Suggested owner: Kibana (PagerDuty)')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftReason-kibanaAccept')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftReason-kibanaReview'));
    expect(screen.queryByTestId('nightshiftReason-kibanaPopover')).not.toBeInTheDocument();
    expect(actions.acceptService.mutateAsync).not.toHaveBeenCalled();
  });

  it('a differing owner says what differs in one sentence; Review opens the service on its Suggestions tab', async () => {
    const history = renderAt('/services', '/services', ServicesList);
    const row = screen.getByTestId('nightshiftReason-payments-api');
    expect(row).toHaveTextContent('Owner differs');
    expect(row).not.toHaveTextContent('Payments');
    fireEvent.mouseOver(screen.getByTestId('nightshiftReason-payments-apiLabel'));
    expect(await screen.findByText('Owner differs: Rootly says Payments')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftReason-payments-apiReview'));
    expect(history.location.search).toBe('?service=payments-api&focus=suggestions');
    expect(await screen.findByTestId('nightshiftServiceFlyout')).toBeInTheDocument();
    // Review opens the service on its Suggestions tab, where the owner suggestion is a row.
    expect(await screen.findByTestId('nightshiftServiceFlyoutTab-suggestions')).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(
      within(screen.getByTestId('nightshiftSuggestionsTab')).getByText('Owner')
    ).toBeInTheDocument();
  });

  it('the label is plain text, not a link; only Review is', () => {
    const history = renderAt('/services', '/services', ServicesList);
    const label = screen.getByTestId('nightshiftReason-payments-apiLabel');
    expect(label.tagName).not.toBe('A');
    expect(label.tagName).not.toBe('BUTTON');
    expect(label.className).not.toMatch(/euiLink/);
    expect(window.getComputedStyle(label).textDecoration).not.toMatch(/underline|dotted/);
    fireEvent.click(label);
    expect(history.location.search).toBe('');
    fireEvent.click(screen.getByTestId('nightshiftReason-payments-apiReview'));
    expect(history.location.search).toBe('?service=payments-api&focus=suggestions');
  });

  it('opening a service by name clears the focus param', () => {
    const history = renderAt('/services?service=cart&focus=suggestions', '/services', ServicesList);
    fireEvent.click(screen.getByTestId('nightshiftOpenService-payments-api'));
    expect(history.location.search).toBe('?service=payments-api');
  });

  it('the Review dropdown counts the rows with a reason', () => {
    renderAt('/services', '/services', ServicesList);
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-review'));
    expect(screen.getByTestId('nightshiftServicesFilter-reviewOption-1')).toHaveTextContent(
      'Needs review1'
    );
  });

  it('the Teams list has the same Review dropdown', () => {
    renderAt('/teams', '/teams', TeamsList);
    fireEvent.click(screen.getByTestId('nightshiftTeamsFilter-review'));
    expect(screen.getByTestId('nightshiftTeamsFilter-reviewOption-1')).toHaveTextContent(
      'Needs review1'
    );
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

  it('the owner is one line: a team badge with its mark, and a dot only when it is not current', () => {
    renderAt('/services', '/services', ServicesList);
    // Nobody has reported cart's owner: no dot. payments-api's owner differs from Rootly: a dot.
    const cart = screen.getByTestId('nightshiftOwnerCell-cart');
    expect(within(cart).getByTestId('nightshiftState-confirmed')).toBeInTheDocument();
    expect(within(cart).getByTestId('nightshiftOwnerLink-cart')).toHaveTextContent(
      'owner confirmed'
    );
    expect(within(cart).queryByTestId('nightshiftFreshnessDot')).not.toBeInTheDocument();
    expect(cart.querySelector('.euiBadge')).not.toBeNull();
    const payments = screen.getByTestId('nightshiftOwnerCell-payments-api');
    expect(within(payments).getByTestId('nightshiftFreshnessDot')).toHaveAttribute(
      'data-freshness',
      'differs'
    );
    expect(payments.querySelector('.euiHealth')).toBeNull();
  });
});

describe("Object flyouts: a main flyout, and child flyouts with EUI's own Back", () => {
  const sectionsOf = (flyout: HTMLElement) =>
    Array.from(flyout.querySelectorAll('[data-test-subj="nightshiftObjectSection"]')).map(
      (section) => section.getAttribute('data-section')
    );
  const params = (history: MemoryHistory) => new URLSearchParams(history.location.search);
  // EUI's test build renders flyouts as plain dialogs.
  const objectFlyouts = () =>
    document.querySelectorAll(
      '[data-test-subj="nightshiftTeamFlyout"], [data-test-subj="nightshiftServiceFlyout"]'
    );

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
    expect(objectFlyouts()).toHaveLength(1);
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
    // A team also shows its Automations, under Details. Knowledge is its own tab.
    expect(team).toEqual(['details', 'about', 'related', 'investigations']);
    // A team's services are their own tab; a service's team is its owner, in Details.
    expect(service).toEqual(['details', 'about', 'investigations']);
  });

  it('clicking a service in a team opens it as a child flyout: the team stays under it, no back link of ours', async () => {
    const history = renderTeam('/teams?team=checkout');
    openServicesTab();
    fireEvent.click(screen.getByTestId('nightshiftRelated-service:checkout-api'));
    // The URL names the top-most object only.
    expect(params(history).get('service')).toBe('checkout-api');
    expect(params(history).get('team')).toBeNull();
    expect(params(history).get('from')).toBeNull();
    expect(history.action).toBe('PUSH');
    await waitFor(() => expect(screen.getByTestId('nightshiftServiceFlyout')).toBeInTheDocument());
    // Both are open: the child on top of the main (EUI shows Back between them).
    expect(screen.getByTestId('nightshiftTeamFlyout')).toBeInTheDocument();
    expect(objectFlyouts()).toHaveLength(2);
    expect(screen.getByTestId('nightshiftServiceFlyoutName')).toHaveTextContent('checkout-api');
    expect(screen.queryByTestId('nightshiftFlyoutBack')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftServiceFlyoutBackLink')).not.toBeInTheDocument();
    // Closing clears every param and every flyout.
    fireEvent.click(
      within(screen.getByTestId('nightshiftServiceFlyout')).getByTestId('euiFlyoutCloseButton')
    );
    expect(params(history).get('service')).toBeNull();
    expect(params(history).get('team')).toBeNull();
    await waitFor(() => expect(objectFlyouts()).toHaveLength(0));
  });

  it("the browser's Back button returns to the previous object, dropping the child", async () => {
    const history = renderTeam('/teams?team=checkout');
    openServicesTab();
    fireEvent.click(screen.getByTestId('nightshiftRelated-service:checkout-api'));
    await waitFor(() => expect(screen.getByTestId('nightshiftServiceFlyout')).toBeInTheDocument());
    act(() => history.goBack());
    expect(params(history).get('team')).toBe('checkout');
    expect(params(history).get('from')).toBeNull();
    await waitFor(() =>
      expect(screen.queryByTestId('nightshiftServiceFlyout')).not.toBeInTheDocument()
    );
    expect(screen.getByTestId('nightshiftTeamFlyout')).toBeInTheDocument();
    expect(objectFlyouts()).toHaveLength(1);
  });

  it('a row of the list opens a fresh main flyout, replacing a stack', async () => {
    const history = renderTeam('/teams?team=checkout');
    openServicesTab();
    fireEvent.click(screen.getByTestId('nightshiftRelated-service:checkout-api'));
    await waitFor(() => expect(objectFlyouts()).toHaveLength(2));
    act(() => history.push('/teams?team=opex'));
    await waitFor(() => expect(objectFlyouts()).toHaveLength(1));
    expect(screen.getByTestId('nightshiftTeamFlyoutName')).toHaveTextContent('Opex Team');
  });

  it('a suggested service name opens the service as a child flyout', async () => {
    const history = renderTeam('/teams?team=checkout');
    openSuggestionsTab('nightshiftTeamFlyout');
    fireEvent.click(screen.getByTestId('nightshiftSuggestionOpen-service:checkout-worker'));
    expect(params(history).get('service')).toBe('checkout-worker');
    expect(params(history).get('suggestion')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('nightshiftServiceFlyout')).toBeInTheDocument());
    expect(objectFlyouts()).toHaveLength(2);
    expect(screen.getByTestId('nightshiftTeamFlyout')).toBeInTheDocument();
  });

  it('an old child= link still opens: the child on top of the main, nothing left of the old link', async () => {
    const history = renderTeam('/teams?team=checkout&child=service:payments-api');
    await waitFor(() => expect(screen.getByTestId('nightshiftServiceFlyout')).toBeInTheDocument());
    expect(screen.getByTestId('nightshiftTeamFlyout')).toBeInTheDocument();
    expect(objectFlyouts()).toHaveLength(2);
    expect(screen.queryByTestId('nightshiftFlyoutBack')).not.toBeInTheDocument();
    // Closing clears every param, the old one included.
    fireEvent.click(
      within(screen.getByTestId('nightshiftServiceFlyout')).getByTestId('euiFlyoutCloseButton')
    );
    expect(params(history).get('team')).toBeNull();
    expect(params(history).get('child')).toBeNull();
    expect(params(history).get('from')).toBeNull();
    await waitFor(() => expect(objectFlyouts()).toHaveLength(0));
  });

  it('an old from= link still opens, with the object it came from under it', async () => {
    renderTeam('/teams?service=payments-api&from=team:checkout');
    await waitFor(() => expect(screen.getByTestId('nightshiftServiceFlyout')).toBeInTheDocument());
    expect(screen.getByTestId('nightshiftTeamFlyout')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftFlyoutBack')).not.toBeInTheDocument();
  });

  it("a service's owner link opens the team as a child on the Teams list; on the Services list it goes there", async () => {
    const history = renderAt('/services?service=payments-api', '/services', ServicesList);
    fireEvent.click(
      within(screen.getByTestId('nightshiftServiceOwner')).getByTestId(
        'nightshiftRelated-team:checkout'
      )
    );
    // On the Services list `team` is a filter, so the team opens on the Teams list.
    expect(mockNavigateToUrl).toHaveBeenCalledWith('/app/nightshift/teams?team=checkout');
    expect(params(history).get('child')).toBeNull();
    cleanup();
    const teams = renderTeam('/teams?service=payments-api');
    fireEvent.click(
      within(screen.getByTestId('nightshiftServiceOwner')).getByTestId(
        'nightshiftRelated-team:checkout'
      )
    );
    expect(params(teams).get('team')).toBe('checkout');
    expect(params(teams).get('from')).toBeNull();
    expect(params(teams).get('service')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('nightshiftTeamFlyout')).toBeInTheDocument());
    expect(screen.getByTestId('nightshiftServiceFlyout')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftFlyoutBack')).not.toBeInTheDocument();
  });

  it('has no Open as main and no quick look', async () => {
    renderTeam('/teams?team=checkout&child=service:payments-api');
    await waitFor(() => expect(screen.getByTestId('nightshiftServiceFlyout')).toBeInTheDocument());
    expect(screen.queryByText('Open as main')).not.toBeInTheDocument();
    expect(document.querySelector('[data-flyout-level]')).toBeNull();
    expect(screen.queryByTestId('nightshiftServiceFlyoutQuickLook')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftServiceFlyoutTabs')).toBeInTheDocument();
  });

  it('the source has no session="inherit" flyouts for services, teams or knowledge entries', () => {
    const files = [
      './object_flyout.tsx',
      './suggestion_flyout.tsx',
      './ownership_flyouts.tsx',
      './flyout_stack.tsx',
      './team_flyout.tsx',
      './service_flyout.tsx',
      '../knowledge/wiki/entry_layout.tsx',
      '../knowledge/wiki/tab.tsx',
      '../knowledge/wiki/entry_flyout.tsx',
    ];
    for (const file of files) {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const source = require('fs').readFileSync(require('path').join(__dirname, file), 'utf8');
      expect(source).not.toMatch(/session=["']inherit["']/);
    }
  });
});

describe('A clean header, and Evidence one click away', () => {
  it('the header has the type, the name and the badge; Evidence is a tab with its count, not a header link', () => {
    renderTeam('/teams?team=checkout');
    const header = screen.getByTestId('nightshiftTeamFlyoutHeader');
    const typeLabel = within(header).getByTestId('nightshiftTeamFlyoutTypeLabel');
    expect(typeLabel).toHaveTextContent('Team');
    // The kind's icon sits beside the label, as in the wiki.
    expect(typeLabel.parentElement?.querySelector('[data-euiicon-type]')).not.toBeNull();
    expect(within(header).getByTestId('nightshiftState-confirmed')).toBeInTheDocument();
    expect(
      within(header).queryByTestId('nightshiftTeamFlyoutEvidenceLink')
    ).not.toBeInTheDocument();
    expect(header).not.toHaveTextContent('Evidence ·');
    expect(screen.getByTestId('nightshiftTeamFlyoutTab-evidence')).toHaveTextContent(
      /^Evidence\d+$/
    );
    // The count is a badge beside the label, not part of it.
    expect(screen.getByTestId('nightshiftTeamFlyoutTabCount-evidence')).toHaveTextContent(/^\d+$/);
    expect(within(header).queryByTestId('nightshiftRecordLine')).not.toBeInTheDocument();
    expect(header).not.toHaveTextContent('aliases');
    expect(header).not.toHaveTextContent('seen in');
    // No Edit anywhere: fields are edited in place on Overview.
    expect(screen.queryByTestId('nightshiftTeamFlyoutEdit')).not.toBeInTheDocument();
    // The type line is above the name and outside the heading's name; the name wraps, never cut.
    // The type line is a link to the Teams page, so it is part of the heading's name.
    expect(within(header).getByRole('heading')).toHaveAccessibleName(/Checkout$/);
    expect(within(header).getByTestId('nightshiftTeamFlyoutTypeLink')).toHaveAttribute(
      'href',
      expect.stringContaining('/teams')
    );
    expect(
      within(header)
        .getByTestId('nightshiftTeamFlyoutTypeLabel')
        .compareDocumentPosition(within(header).getByTestId('nightshiftTeamFlyoutName')) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(within(header).getByTestId('nightshiftTeamFlyoutName')).not.toHaveStyle(
      'text-overflow: ellipsis'
    );
    // One row of badges: the state, confidence, the sources as icons, then Updated as text; no
    // "State" or "Confidence" labels.
    const metaRow = within(header).getByTestId('nightshiftTeamFlyoutMetaRow');
    expect(Array.from(metaRow.children).map((item) => item.getAttribute('data-test-subj'))).toEqual(
      [
        'nightshiftTeamFlyoutState',
        'nightshiftTeamFlyoutMeta-confidence',
        'nightshiftTeamFlyoutMeta-sources',
        'nightshiftTeamFlyoutMeta-updated',
      ]
    );
    expect(within(metaRow).getByTestId('nightshiftTeamFlyoutState')).toHaveTextContent(
      /^Confirmed$/
    );
    expect(within(metaRow).getByTestId('nightshiftTeamFlyoutConfidence')).toHaveTextContent(
      /confidence$/
    );
    expect(within(metaRow).getByTestId('nightshiftTeamFlyoutMeta-updated')).toHaveTextContent(
      /^Updated .*ago$/
    );
    fireEvent.click(screen.getByTestId('nightshiftTeamFlyoutActions'));
    expect(screen.queryByTestId('nightshiftTeamFlyoutAction-edit')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftTeamFlyoutAction-api')).toBeInTheDocument();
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
    expect(screen.getByTestId('nightshiftEvidenceRow-source:pagerduty')).toHaveTextContent(
      'Known as Opex Team in PagerDuty'
    );
    expect(screen.getByTestId('nightshiftEvidenceRow-source:rootly')).toHaveTextContent(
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
      await screen.findByText('Discovered · found by the PagerDuty import · not confirmed yet')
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
      /^1 suggested service$/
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
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    });
    // Review never shrinks, so the label can never run over it.
    expect(screen.getByTestId('nightshiftReason-checkoutReview').parentElement).toHaveStyle({
      flex: 'none',
    });
  });

  it('the tooltip is one short sentence, never the list of 39 suggestions', async () => {
    (useOwnershipTeams as jest.Mock).mockReturnValue({
      data: { teams: [withSuggestedServices(39)] },
      isLoading: false,
    });
    renderTeam('/teams');
    fireEvent.mouseOver(screen.getByTestId('nightshiftReason-calmLabel'));
    expect(await screen.findByText('39 suggested services, from PagerDuty')).toBeInTheDocument();
    expect(screen.queryByText('svc-0')).not.toBeInTheDocument();
    expect(screen.queryByText(/svc-1/)).not.toBeInTheDocument();
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      /^39 suggested services, from PagerDuty$/
    );
  });

  it('a mixed team says how many things, from which sources', async () => {
    renderTeam('/teams');
    fireEvent.mouseOver(screen.getByTestId('nightshiftReason-checkoutLabel'));
    expect(
      await screen.findByText('2 things to review, from Rootly and PagerDuty')
    ).toBeInTheDocument();
  });

  it('Review opens the team on its Suggestions tab (focus=suggestions) with the suggested rows', async () => {
    (useOwnershipTeams as jest.Mock).mockReturnValue({
      data: { teams: [withSuggestedServices(12)] },
      isLoading: false,
    });
    (useOwnershipTeam as jest.Mock).mockReturnValue({
      data: withSuggestedServices(12),
      isLoading: false,
      isError: false,
    });
    const history = renderTeam('/teams');
    fireEvent.click(screen.getByTestId('nightshiftReason-calmReview'));
    expect(history.location.search).toBe('?team=calm&focus=suggestions');
    expect(screen.queryByTestId('nightshiftReason-calmPopover')).not.toBeInTheDocument();
    // Review opens the flyout on its Suggestions tab.
    const tab = await screen.findByTestId('nightshiftTeamFlyoutTab-suggestions');
    expect(tab).toHaveAttribute('aria-selected', 'true');
    // Every suggested row is there, with Accept all and per-row Accept.
    expect(
      screen
        .getByTestId('nightshiftSuggestionsTab')
        .querySelectorAll('[data-test-subj^="nightshiftSuggestionRow-"]')
    ).toHaveLength(12);
    expect(screen.getByTestId('nightshiftAcceptAllSuggestions')).toHaveTextContent(
      'Accept all (12)'
    );
    expect(screen.getByTestId('nightshiftSuggestionAdd-service:svc-11')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftSuggestionDismiss-service:svc-11')).toBeInTheDocument();
  });

  it('a team with only a differing value opens on its Suggestions tab', async () => {
    (useOwnershipTeams as jest.Mock).mockReturnValue({
      data: {
        teams: [{ ...checkout, services: [] }],
      },
      isLoading: false,
    });
    (useOwnershipTeam as jest.Mock).mockReturnValue({
      data: { ...checkout, services: [] },
      isLoading: false,
      isError: false,
    });
    const history = renderTeam('/teams');
    fireEvent.click(screen.getByTestId('nightshiftReason-checkoutReview'));
    expect(history.location.search).toBe('?team=checkout&focus=suggestions');
    expect(await screen.findByTestId('nightshiftTeamFlyoutTab-suggestions')).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByTestId('nightshiftSuggestionRow-s1')).toBeInTheDocument();
  });

  it('a shared team link with focus=suggestions opens the same view; closing drops focus', async () => {
    const history = renderTeam('/teams?team=checkout&focus=suggestions');
    expect(await screen.findByTestId('nightshiftTeamFlyoutTab-suggestions')).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByTestId('nightshiftSuggestionsTab')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('euiFlyoutCloseButton'));
    expect(history.location.search).toBe('');
  });

  it('the Services list has the same cell: Review opens the service, with no popover', () => {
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
    const history = renderAt('/services', '/services', ServicesList);
    expect(screen.getByTestId('nightshiftReason-kibanaLabel')).toHaveTextContent(
      '2 suggested owners'
    );
    fireEvent.click(screen.getByTestId('nightshiftReason-kibanaReview'));
    expect(history.location.search).toBe('?service=kibana&focus=suggestions');
    expect(screen.queryByTestId('nightshiftReason-kibanaPopover')).not.toBeInTheDocument();
  });
});

describe('Compact flyouts that read at any width', () => {
  const longName = 'a-service-with-a-very-long-name-that-would-never-fit-on-one-line-in-a-child';

  it("has no table on a flyout's Overview; services are a table on their own tab", async () => {
    renderTeam('/teams?team=checkout');
    expect(screen.getByTestId('nightshiftTeamFlyout').querySelector('table')).toBeNull();
    expect(screen.getByTestId('nightshiftTeamFlyout')).not.toHaveTextContent('Owner freshness');
    openServicesTab();
    expect(screen.getByTestId('nightshiftTeamServices').querySelector('table')).not.toBeNull();
  });

  it('a long service name stays on one line with the full name on hover, its mark before it', () => {
    (useOwnershipTeam as jest.Mock).mockReturnValue({
      data: { ...checkout, services: [{ name: longName, status: 'accepted' }] },
      isLoading: false,
      isError: false,
    });
    renderTeam('/teams?team=checkout');
    openServicesTab();
    const row = screen.getByTestId(`nightshiftTeamServiceRow-${longName}`);
    const link = within(row).getByTestId(`nightshiftRelated-service:${longName}`);
    expect(link).toHaveAttribute('title', longName);
    expect(link).toHaveStyle({ whiteSpace: 'nowrap', textOverflow: 'ellipsis' });
    expect(within(row).getByTestId('nightshiftState-confirmed')).toBeInTheDocument();
    // A dot only when the value is not current; here nobody has reported otherwise.
    expect(within(row).queryByTestId('nightshiftFreshnessDot')).not.toBeInTheDocument();
  });

  it('Accept and Dismiss on a row are small icon buttons with names', () => {
    renderTeam('/teams?team=checkout');
    openSuggestionsTab('nightshiftTeamFlyout');
    expect(
      screen.getByTestId('nightshiftSuggestionAdd-service:checkout-worker')
    ).toHaveAccessibleName('Accept checkout-worker');
    expect(
      screen.getByTestId('nightshiftSuggestionDismiss-service:checkout-worker')
    ).toHaveAccessibleName('Dismiss checkout-worker');
    expect(screen.getByTestId('nightshiftSuggestionAdd-service:checkout-worker')).toHaveTextContent(
      ''
    );
  });

  it('Details lists every team field, with Not set and a pencil on each, labels on one line', () => {
    renderTeam('/teams?team=checkout');
    const details = screen.getByTestId('nightshiftObjectDetails');
    expect(
      within(details)
        .getAllByTestId(/^nightshiftKeyFact-/)
        .map((row) => row.getAttribute('data-test-subj'))
    ).toEqual([
      'nightshiftKeyFact-slack_channel',
      'nightshiftKeyFact-email',
      'nightshiftKeyFact-pagerduty',
      'nightshiftKeyFact-fallback_team',
      'nightshiftKeyFact-aliases',
    ]);
    expect(within(details).getByTestId('nightshiftFieldNotSet-email')).toHaveTextContent('Not set');
    expect(within(details).getByTestId('nightshiftFieldNotSet-fallback_team')).toBeInTheDocument();
    // Every field can be edited in place, set or not, a suggestion beside it or not; no Add links.
    for (const field of ['slack_channel', 'email', 'pagerduty', 'fallback_team', 'aliases']) {
      expect(within(details).getByTestId(`nightshiftFieldEdit-${field}`)).toBeInTheDocument();
    }
    expect(within(details).queryByText('Add')).not.toBeInTheDocument();
  });

  it('the pencil opens the field in place, focused', () => {
    renderTeam('/teams?team=calm');
    fireEvent.click(screen.getByTestId('nightshiftFieldEdit-email'));
    expect(screen.queryByTestId('nightshiftTeamForm')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftTeamEdit-email')).toHaveFocus();
  });

  it('the header has the state and its decision; Confirm only when suggested; Dismiss is in Actions', () => {
    renderTeam('/teams?team=opex');
    const state = screen.getByTestId('nightshiftTeamFlyoutState');
    expect(within(state).getByTestId('nightshiftState-suggested')).toBeInTheDocument();
    // A small tick (and a cross, for a suggested record) right after the state, not a big button.
    const tick = within(state).getByTestId('nightshiftTeamConfirm');
    expect(tick).toHaveTextContent('');
    expect(tick).toHaveAccessibleName('Confirm this team');
    expect(within(state).getByTestId('nightshiftTeamFlyoutDismiss')).toHaveAccessibleName(
      'Dismiss'
    );
    fireEvent.click(screen.getByTestId('nightshiftTeamFlyoutActions'));
    expect(screen.queryByTestId('nightshiftTeamFlyoutAction-edit')).not.toBeInTheDocument();
    cleanup();
    renderTeam('/teams?team=checkout');
    expect(screen.queryByTestId('nightshiftTeamConfirm')).not.toBeInTheDocument();
  });

  it('Accept all on the Suggestions tab accepts each suggestion', async () => {
    renderTeam('/teams?team=checkout');
    openSuggestionsTab('nightshiftTeamFlyout');
    const link = screen.getByTestId('nightshiftAcceptAllSuggestions');
    expect(link).toHaveTextContent('Accept all (2)');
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
    // Team state is the badge mark; the link says owner confirmed and opens Evidence.
    expect(screen.getByTestId('nightshiftServiceOwnerLink')).toHaveTextContent('owner confirmed');
    fireEvent.click(screen.getByTestId('nightshiftServiceOwnerLink'));
    expect(screen.getByTestId('nightshiftServiceFlyoutTab-evidence')).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.queryByTestId('nightshiftServiceOwnerConfirm')).not.toBeInTheDocument();
    expect(within(flyout).queryByTestId('nightshiftServiceRelated')).not.toBeInTheDocument();
    expect(within(flyout).queryByTestId('nightshiftServiceInvestigations')).not.toBeInTheDocument();
  });

  it('an unconfirmed owner reads as a suggestion, and Confirm accepts that link', () => {
    const frontend = {
      id: 'frontend',
      name: 'frontend',
      status: 'suggested' as const,
      seen_in_data: { last_seen: daysAgo(0) },
      owner: { team: 'opex', name: 'Opex Team', status: 'suggested' as const },
    };
    (useOwnershipServices as jest.Mock).mockReturnValue({
      data: { services: [frontend] },
      isLoading: false,
    });
    (useOwnershipService as jest.Mock).mockImplementation((id?: string) => ({
      data: id === 'frontend' ? frontend : undefined,
      isLoading: false,
      isError: false,
    }));
    renderAt('/services?service=frontend', '/services', ServicesList);

    expect(screen.getByTestId('nightshiftServiceOwnerLink')).toHaveAttribute(
      'aria-label',
      'Show why this team is suggested'
    );
    expect(
      within(screen.getByTestId('nightshiftServiceOwnerState')).getByTestId(
        'nightshiftState-suggested'
      )
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftServiceOwnerConfirm'));
    expect(actions.acceptService.mutate).toHaveBeenCalledWith({ id: 'frontend', team: 'opex' });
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
    expect(table).toHaveStyle({ minWidth: '820px' });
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
    } finally {
      restore();
    }
  });

  it('below 720px, the Teams list keeps the name, Confidence, Seen in and To review, with icon buttons', () => {
    const restore = withListWidth(600);
    try {
      renderTeam('/teams?team=checkout');
      const list = screen.getByTestId('nightshiftTeamsList');
      expect(list).toHaveAttribute('data-compact', 'true');
      const headers = within(screen.getByTestId('nightshiftTeamsTable'))
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent);
      expect(headers).toEqual(['Team', 'Confidence', 'Seen in', 'To review']);
      // The page actions are in the header now, not the list.
      expect(screen.queryByTestId('nightshiftAddTeam')).not.toBeInTheDocument();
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
      expect(headers).toEqual(['Service', 'State', 'Confidence', 'To review', '']);
    } finally {
      restore();
    }
  });

  it('the strip is one line with Review at the end', () => {
    renderTeam('/teams');
    const text = screen.getByTestId('nightshiftSuggestionStripText');
    expect(text).toHaveStyle({ whiteSpace: 'nowrap', textOverflow: 'ellipsis' });
    expect(screen.getByTestId('nightshiftSuggestionStripReview')).toBeInTheDocument();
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
    [
      'nightshiftServicesTable',
      'nightshiftServices',
      () => renderAt('/services', '/services', ServicesList),
    ],
  ])('%s: State is a plain text header with no legend and no help icon', (table, prefix, open) => {
    const history = open();
    const header = within(screen.getByTestId(table))
      .getAllByRole('columnheader')
      .find((cell) => within(cell).queryByTestId('nightshiftStateColumnHeader'))!;
    expect(header).toHaveTextContent('State');
    expect(within(header).queryByRole('img')).not.toBeInTheDocument();
    expect(header.querySelector('[data-euiicon-type="checkCircleFill"]')).toBeNull();
    expect(header).not.toHaveTextContent('S…');
    expect(header.querySelector('[data-euiicon-type="question"]')).toBeNull();
    expect(header.querySelector('[data-euiicon-type="questionInCircle"]')).toBeNull();
    // The State column is the key to the marks: there is no separate legend.
    expect(screen.queryByTestId(`${prefix}StateLegend`)).not.toBeInTheDocument();
    fireEvent.click(within(header).getByRole('button'));
    expect(new URLSearchParams((history as any).location.search).get('sort')).toBe('state:asc');
  });

  it('a sort in the URL is applied, kept across a filter, and remembered for next time', () => {
    renderAt('/services?sort=name:desc', '/services', ServicesList);
    expect(rowNames('nightshiftServicesTable')).toEqual(['payments-api', 'cart', 'accounting']);
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-owner'));
    fireEvent.click(screen.getByTestId('nightshiftServicesFilter-ownerOption-none'));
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

describe('State marks instead of pills', () => {
  it('rows show a mark whose name says how it got its state; the flyout header keeps the badge', () => {
    renderTeam('/teams?team=checkout');
    openServicesTab();
    const table = screen.getByTestId('nightshiftTeamsTable');
    expect(table.querySelector('.euiBadge')).toBeNull();
    const header = screen.getByTestId('nightshiftTeamFlyoutHeader');
    expect(within(header).getByTestId('nightshiftState-confirmed')).toHaveTextContent('Confirmed');
    const api = screen.getByTestId('nightshiftTeamServiceRow-checkout-api');
    expect(within(api).getByTestId('nightshiftState-confirmed')).toHaveAccessibleName('Confirmed');
  });

  it('the flyout header shows the state as a small hollow badge with its icon and word', () => {
    renderTeam('/teams?team=opex');
    const header = screen.getByTestId('nightshiftTeamFlyoutHeader');
    const state = within(header).getByTestId('nightshiftState-suggested');
    expect(state).toHaveTextContent('Discovered');
    expect(state).toHaveClass('euiBadge');
    expect(state.querySelector('[data-euiicon-type="dashedCircle"]')).not.toBeNull();
  });

  it('Known has its own name and its own icon, apart from Confirmed and Suggested', () => {
    expect(stateMarkLabel({ state: 'known' })).toBe('Known, seen in data and not confirmed yet');
    const icons = (['confirmed', 'known', 'suggested'] as const).map((state) => {
      cleanup();
      render(
        <EuiProvider>
          <StateMark state={state} />
        </EuiProvider>
      );
      return screen
        .getByTestId(`nightshiftState-${state}`)
        .querySelector('[data-euiicon-type]')!
        .getAttribute('data-euiicon-type');
    });
    expect(new Set(icons).size).toBe(3);
  });

  it('a confirmed mark names who confirmed it', () => {
    expect(
      stateMarkLabel({ state: 'confirmed', lastSet: { by: 'elastic', via: 'ui', at: daysAgo(0) } })
    ).toBe('Confirmed by elastic in the UI');
    expect(stateMarkLabel({ state: 'suggested', sources: ['PagerDuty'] })).toBe(
      'Discovered, found in PagerDuty'
    );
  });
});

describe('Help me update, in the footer', () => {
  beforeEach(() => mockOpenChat.mockClear());

  it('the service flyout has no Ask link in Details; its footer has Help me update with exactly that text', async () => {
    renderAt('/services?service=accounting', '/services', ServicesList);
    expect(screen.queryByTestId('nightshiftObjectAskMissing')).not.toBeInTheDocument();
    const footer = screen.getByTestId('nightshiftServiceFlyoutFooter');
    expect(within(footer).getByTestId('nightshiftObjectHelpUpdate')).toHaveTextContent(
      'Help me update'
    );
    fireEvent.click(within(footer).getByTestId('nightshiftObjectHelpUpdate'));
    fireEvent.click(await screen.findByTestId('nightshiftAgentAction-talk'));
    expect(mockOpenChat).toHaveBeenCalledWith(
      expect.objectContaining({
        autoSendInitialMessage: false,
        initialMessage: 'Help me populate details for accounting',
      })
    );
  });

  it('the team flyout has Help me populate details in its Details section, with the team name', () => {
    renderTeam('/teams?team=checkout');
    expect(screen.queryByTestId('nightshiftObjectAskMissing')).not.toBeInTheDocument();
    fireEvent.click(
      within(screen.getByTestId('nightshiftObjectDetails')).getByTestId(
        'nightshiftObjectHelpUpdate'
      )
    );
    fireEvent.click(screen.getByTestId('nightshiftAgentAction-talk'));
    expect(mockOpenChat.mock.calls[0][0].initialMessage).toBe(
      'Help me populate details for Checkout'
    );
  });

  it('the team flyout footer is Onboard this team: the wiki graph on the team, and the agent started', async () => {
    mockNavigateToApp.mockClear();
    renderTeam('/teams?team=checkout');
    const footer = screen.getByTestId('nightshiftTeamFlyoutFooter');
    expect(within(footer).getByTestId('nightshiftObjectOnboard')).toHaveTextContent(
      'Onboard this team'
    );
    fireEvent.click(within(footer).getByTestId('nightshiftObjectOnboard'));
    fireEvent.click(await screen.findByTestId('nightshiftAgentAction-talk'));
    expect(mockNavigateToApp).toHaveBeenCalledWith('nightshift', {
      path: '/knowledge/wiki?teamFilter=checkout&group=service&view=explore&team=checkout&node=team%3Acheckout',
    });
    expect(mockOpenChat).toHaveBeenCalledWith(
      expect.objectContaining({
        autoSendInitialMessage: false,
        initialMessage: 'Help me onboard Checkout',
      })
    );
  });

  it('the Services and Teams lists no longer offer "Ask Nightshift" lines under the total', () => {
    renderAt('/services?owner=none', '/services', ServicesList);
    expect(screen.queryByTestId('nightshiftAskOwners')).not.toBeInTheDocument();
    cleanup();
    renderTeam('/teams');
    expect(screen.queryByTestId('nightshiftAskContacts')).not.toBeInTheDocument();
  });
});

describe('About: what the wiki stores on a team or service', () => {
  beforeEach(() => mockOpenChat.mockClear());
  afterEach(() => {
    delete checkout.about;
  });

  it('shows the description and the text at once, without repeating the heading or description', () => {
    checkout.about = {
      description: 'Owns the cart and payment flow.',
      content:
        '# Checkout\n\nOwns the cart and payment flow.\n\n## Services owned\n\n- cart\n- payment',
      updated_at: daysAgo(1),
      learned_in: { id: 'c1', label: 'GitHub scan' } as never,
    };
    renderTeam('/teams?team=checkout');
    const about = screen.getByTestId('nightshiftFlyoutAbout');
    expect(within(about).queryByTestId('nightshiftFlyoutAboutLoading')).not.toBeInTheDocument();
    // The description is the body's first paragraph, so it is not shown twice.
    expect(within(about).queryByTestId('nightshiftFlyoutAboutDescription')).not.toBeInTheDocument();
    const content = within(about).getByTestId('nightshiftFlyoutAboutContent');
    expect(content).toHaveTextContent('Owns the cart and payment flow.');
    expect(content).toHaveTextContent('Services owned');
    expect(content.querySelectorAll('h1')).toHaveLength(0);
    expect(within(about).getByTestId('nightshiftFlyoutAboutUpdated')).toBeInTheDocument();
  });

  it('says there is nothing yet only for a record with no About, and offers to write it', async () => {
    renderTeam('/teams?team=checkout');
    const about = screen.getByTestId('nightshiftFlyoutAbout');
    expect(about).toHaveTextContent('The wiki has nothing on this team yet.');
    fireEvent.click(within(about).getByTestId('nightshiftFlyoutAboutHelp'));
    fireEvent.click(await screen.findByTestId('nightshiftAgentAction-talk'));
    expect(mockOpenChat.mock.calls[0][0].initialMessage).toBe(
      'Write the wiki page for the team Checkout'
    );
  });
});

describe('Last updated (i) on every field', () => {
  it('says when a field was last set or reported, and "Never updated" when nothing says', async () => {
    renderTeam('/teams?team=checkout');
    expect(screen.getByTestId('nightshiftFieldUpdated-slack_channel')).toBeInTheDocument();
    fireEvent.mouseOver(screen.getByTestId('nightshiftFieldUpdated-slack_channel'));
    expect(await screen.findByText(/^Last updated/)).toBeInTheDocument();
    fireEvent.mouseOver(screen.getByTestId('nightshiftFieldUpdated-email'));
    expect(await screen.findByText('Never updated')).toBeInTheDocument();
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

describe('Suggestions on the fields they relate to', () => {
  const longEvidence = `${'Searched the data and the repo for this name. '.repeat(14)}See https://github.com/acme/ledger/blob/main/services.yaml`;
  const ledger: ServiceRecord = {
    id: 'ledger',
    name: 'ledger',
    status: 'accepted',
    suggestions: [
      {
        id: 'k1',
        field: 'kind',
        value: 'service',
        source: 'nightshift-agent',
        evidence: longEvidence,
        seen_at: daysAgo(1),
      },
      {
        id: 't1',
        field: 'telemetry_names',
        value: 'ledger',
        source: 'PagerDuty',
        seen_at: daysAgo(2),
      },
      {
        id: 't2',
        field: 'telemetry_names',
        value: 'ledger-api',
        source: 'Rootly',
        seen_at: daysAgo(3),
      },
    ],
  };
  const params = (history: MemoryHistory) => new URLSearchParams(history.location.search);
  const openLedger = () => {
    (useOwnershipServices as jest.Mock).mockReturnValue({
      data: { services: [ledger] },
      isLoading: false,
    });
    (useOwnershipService as jest.Mock).mockImplementation(() => ({
      data: ledger,
      isLoading: false,
      isError: false,
    }));
    return renderAt('/services?service=ledger', '/services', ServicesList);
  };

  it('shows every service field, with Not set and a pencil, and no To confirm block', () => {
    renderAt('/services?service=accounting', '/services', ServicesList);
    const details = screen.getByTestId('nightshiftObjectDetails');
    for (const field of ['owner', 'kind', 'telemetry_names']) {
      expect(within(details).getByTestId(`nightshiftFieldNotSet-${field}`)).toHaveTextContent(
        'Not set'
      );
      expect(within(details).getByTestId(`nightshiftFieldEdit-${field}`)).toBeInTheDocument();
    }
    expect(within(details).getByTestId('nightshiftServiceSeenInData')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftToConfirm')).not.toBeInTheDocument();
  });

  it('shows the suggested value as a tag only on the field it belongs to, with +N more for several', () => {
    openLedger();
    const kind = within(screen.getByTestId('nightshiftKeyFact-kind'));
    expect(kind.getByTestId('nightshiftFieldSuggestion-kind')).toHaveAccessibleName(
      /Kind: Suggested: service/
    );
    expect(kind.queryByTestId('nightshiftFieldSuggestionCount-kind')).not.toBeInTheDocument();
    // The suggestion sits beside the value; the pencil still edits it.
    expect(screen.getByTestId('nightshiftFieldEdit-kind')).toBeInTheDocument();
    const names = within(screen.getByTestId('nightshiftKeyFact-telemetry_names'));
    expect(names.getByTestId('nightshiftFieldSuggestionCount-telemetry_names')).toHaveTextContent(
      '+1 more'
    );
    expect(
      within(screen.getByTestId('nightshiftKeyFact-owner')).queryByTestId(
        'nightshiftFieldSuggestion-owner'
      )
    ).not.toBeInTheDocument();
  });

  it('accepts or dismisses a field suggestion from its tick and cross at once, with a toast', async () => {
    openLedger();
    const kind = within(screen.getByTestId('nightshiftKeyFact-kind'));
    expect(kind.getByTestId('nightshiftFieldSuggestion-kind')).toHaveTextContent('service');
    expect(kind.getByTestId('nightshiftFieldSuggestionAccept-kind')).toHaveAccessibleName(
      'Accept suggestion'
    );
    fireEvent.click(kind.getByTestId('nightshiftFieldSuggestionAccept-kind'));
    await waitFor(() =>
      expect(actions.acceptService.mutateAsync).toHaveBeenCalledWith({
        id: 'ledger',
        suggestion_id: 'k1',
      })
    );
    await waitFor(() =>
      expect(mockAddSuccess).toHaveBeenCalledWith({ title: 'Accepted the kind suggestion' })
    );
    fireEvent.click(kind.getByTestId('nightshiftFieldSuggestionDismiss-kind'));
    await waitFor(() => expect(actions.dismissService.mutateAsync).toHaveBeenCalled());
  });

  it('opens a sub-view of the same flyout with current and suggested, a clamped reason, the real source and its link', async () => {
    const history = openLedger();
    fireEvent.click(screen.getByTestId('nightshiftFieldSuggestion-kind'));
    expect(params(history).get('suggestion')).toBe('k1');
    const flyout = await screen.findByTestId('nightshiftSuggestionView');
    expect(screen.getByTestId('nightshiftSuggestionFlyoutName')).toHaveTextContent(
      'Suggested kind'
    );
    // It is a child flyout of the service's, stacked on it; EUI draws Back, not a link of ours.
    expect(screen.getByTestId('nightshiftSuggestionFlyout')).toContainElement(flyout);
    expect(screen.getByTestId('nightshiftServiceFlyoutTabs')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftSuggestionBack')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftSuggestionCurrent')).toHaveTextContent('Not set');
    expect(screen.getByTestId('nightshiftSuggestionSuggested')).toHaveTextContent('service');
    const reason = screen.getByTestId('nightshiftSuggestionReason');
    expect(reason.textContent!.length).toBeLessThan(430);
    fireEvent.click(screen.getByTestId('nightshiftSuggestionReasonToggle'));
    expect(screen.getByTestId('nightshiftSuggestionReason').textContent!.length).toBeGreaterThan(
      430
    );
    // GitHub is where it was found; the agent only relayed it.
    expect(screen.getByTestId('nightshiftSuggestionSourceName')).toHaveTextContent('GitHub');
    expect(screen.getByTestId('nightshiftSuggestionVia')).toHaveTextContent('via Nightshift agent');
    expect(screen.getByTestId('nightshiftSuggestionSourceLink')).toHaveAttribute(
      'href',
      'https://github.com/acme/ledger/blob/main/services.yaml'
    );
    expect(screen.getByTestId('nightshiftSuggestionSourceLink')).toHaveTextContent(
      'Open in GitHub'
    );
  });

  it('lists several suggestions for a field with the selected one open', async () => {
    const history = openLedger();
    fireEvent.click(screen.getByTestId('nightshiftFieldSuggestion-telemetry_names'));
    await screen.findByTestId('nightshiftSuggestionView');
    expect(screen.getByTestId('nightshiftSuggestionSuggested')).toHaveTextContent('ledger');
    fireEvent.click(screen.getByTestId('nightshiftSuggestionListItem-t2'));
    expect(params(history).get('suggestion')).toBe('t2');
    await waitFor(() =>
      expect(screen.getByTestId('nightshiftSuggestionSuggested')).toHaveTextContent('ledger-api')
    );
  });

  it('Accept calls the route, returns to the object and says so; the browser Back returns too', async () => {
    const history = openLedger();
    fireEvent.click(screen.getByTestId('nightshiftFieldSuggestion-kind'));
    await screen.findByTestId('nightshiftSuggestionView');
    fireEvent.click(screen.getByTestId('nightshiftSuggestionAccept'));
    await waitFor(() =>
      expect(actions.acceptService.mutateAsync).toHaveBeenCalledWith({
        id: 'ledger',
        suggestion_id: 'k1',
      })
    );
    await waitFor(() => expect(params(history).get('suggestion')).toBeNull());
    await waitFor(() =>
      expect(screen.queryByTestId('nightshiftSuggestionFlyout')).not.toBeInTheDocument()
    );
    expect(screen.getByTestId('nightshiftServiceFlyoutTabs')).toBeInTheDocument();
    expect(mockAddSuccess).toHaveBeenCalledWith({ title: 'Accepted the kind suggestion' });
    cleanup();
    const again = openLedger();
    fireEvent.click(screen.getByTestId('nightshiftFieldSuggestion-kind'));
    await screen.findByTestId('nightshiftSuggestionView');
    act(() => again.goBack());
    await waitFor(() =>
      expect(screen.queryByTestId('nightshiftSuggestionView')).not.toBeInTheDocument()
    );
    expect(screen.getByTestId('nightshiftServiceFlyoutTabs')).toBeInTheDocument();
  });

  it('Dismiss calls the dismiss route; a differing value says Keep current', async () => {
    openLedger();
    fireEvent.click(screen.getByTestId('nightshiftFieldSuggestion-kind'));
    await screen.findByTestId('nightshiftSuggestionView');
    fireEvent.click(screen.getByTestId('nightshiftSuggestionDismiss'));
    await waitFor(() =>
      expect(actions.dismissService.mutateAsync).toHaveBeenCalledWith({
        id: 'ledger',
        suggestion_id: 'k1',
      })
    );
    cleanup();
    (useOwnershipServices as jest.Mock).mockReturnValue({ data: { services }, isLoading: false });
    (useOwnershipService as jest.Mock).mockImplementation((id?: string) => ({
      data: services.find((service) => service.name === id),
      isLoading: false,
      isError: false,
    }));
    renderAt('/services?service=payments-api&suggestion=s9', '/services', ServicesList);
    await screen.findByTestId('nightshiftSuggestionView');
    expect(screen.getByTestId('nightshiftSuggestionFlyoutName')).toHaveTextContent(
      'Suggested owner'
    );
    expect(screen.getByTestId('nightshiftSuggestionCurrent')).toHaveTextContent('Checkout');
    expect(screen.getByTestId('nightshiftSuggestionDismiss')).toHaveTextContent('Keep current');
    // The suggested team is a link.
    expect(
      within(screen.getByTestId('nightshiftSuggestionSuggested')).getByTestId(
        'nightshiftRelated-team:payments'
      )
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftSuggestionAccept'));
    await waitFor(() =>
      expect(actions.acceptService.mutateAsync).toHaveBeenCalledWith({
        id: 'payments-api',
        suggestion_id: 's9',
      })
    );
  });

  it('teams get the same: an icon on Slack that opens the same detail and answers the team route', async () => {
    const history = renderTeam('/teams?team=checkout');
    const slack = within(screen.getByTestId('nightshiftKeyFact-slack_channel'));
    fireEvent.click(slack.getByTestId('nightshiftFieldSuggestion-slack_channel'));
    expect(params(history).get('suggestion')).toBe('s1');
    await screen.findByTestId('nightshiftSuggestionView');
    expect(screen.getByTestId('nightshiftSuggestionFlyoutName')).toHaveTextContent(
      'Suggested slack'
    );
    expect(screen.getByTestId('nightshiftSuggestionCurrent')).toHaveTextContent('#checkout-alerts');
    expect(screen.getByTestId('nightshiftSuggestionSuggested')).toHaveTextContent(
      '#checkout-oncall'
    );
    fireEvent.click(screen.getByTestId('nightshiftSuggestionAccept'));
    await waitFor(() =>
      expect(actions.acceptTeam.mutateAsync).toHaveBeenCalledWith({
        id: 'checkout',
        suggestion_id: 's1',
      })
    );
  });

  it('a suggested service is a row on Suggestions; its name opens the service flyout', async () => {
    const history = renderTeam('/teams?team=checkout');
    openSuggestionsTab('nightshiftTeamFlyout');
    const row = within(screen.getByTestId('nightshiftSuggestionRow-service:checkout-worker'));
    // Just Accept and Dismiss trail the row.
    expect(row.getByTestId('nightshiftSuggestionAdd-service:checkout-worker')).toBeInTheDocument();
    expect(
      row.getByTestId('nightshiftSuggestionDismiss-service:checkout-worker')
    ).toBeInTheDocument();
    fireEvent.click(row.getByTestId('nightshiftSuggestionOpen-service:checkout-worker'));
    expect(params(history).get('service')).toBe('checkout-worker');
    expect(params(history).get('suggestion')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('nightshiftServiceFlyout')).toBeInTheDocument());
    fireEvent.click(
      within(screen.getByTestId('nightshiftSuggestionRow-service:checkout-worker')).getByTestId(
        'nightshiftSuggestionDismiss-service:checkout-worker'
      )
    );
    await waitFor(() =>
      expect(actions.dismissService.mutateAsync).toHaveBeenCalledWith({
        id: 'checkout-worker',
        team: 'checkout',
      })
    );
  });
});
