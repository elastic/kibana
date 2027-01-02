/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { of } from 'rxjs';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import { Router } from '@kbn/shared-ux-router';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { coreMock } from '@kbn/core/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type {
  InvestigationSummary,
  ListInvestigationsResponse,
} from '@kbn/agentic-investigations-plugin/common';
import type {
  InvestigationFacets,
  InvestigationsHistogram,
} from '@kbn/agentic-investigations-plugin/common/investigations/investigation';
import { useAlertZeroInvestigationsCapabilities } from '../../hooks/use_alertzero_investigations_capabilities';
import { InvestigationsPage } from './investigations_page';

const mockSetStatus = jest.fn();
const mockAssign = jest.fn();
const mockCanManage = jest.fn(() => true);

/**
 * Chrome `AppHeader` reads Kibana chrome hooks. The stub renders the title and the primary action
 * (Add data) so the page can be tested without that tree.
 */
jest.mock('@kbn/app-header', () => ({
  AppHeader: ({
    title,
    menu,
  }: {
    title: string;
    menu?: { primaryActionItem?: { label: string; run?: () => void; testId?: string } };
  }) => (
    <header data-test-subj="appHeader">
      <h1>{title}</h1>
      {menu?.primaryActionItem && (
        <button
          type="button"
          onClick={() => menu.primaryActionItem?.run?.()}
          data-test-subj={menu.primaryActionItem.testId}
        >
          {menu.primaryActionItem.label}
        </button>
      )}
    </header>
  ),
}));

jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual('@elastic/eui');
  // jsdom lays nothing out, so the observer reports no size, as on a first render.
  const MockResizeObserver = ({
    children,
  }: {
    children: (ref: (element: HTMLElement | null) => void) => React.ReactNode;
  }) => <>{children(() => {})}</>;
  return { ...actual, EuiResizeObserver: MockResizeObserver };
});
jest.mock('@kbn/agentic-investigations-plugin/public', () => ({
  EscalationModalBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  // Stands in for the shared modal: confirming reports the close, then dismisses the modal.
  LazyConnectedCloseInvestigationModal: ({
    investigation,
    onClose,
    onClosed,
  }: {
    investigation: { conversationId: string };
    onClose: () => void;
    onClosed?: () => void;
  }) => (
    <div data-test-subj="closeModal">
      {investigation.conversationId}
      <button
        type="button"
        data-test-subj="closeModalConfirm"
        onClick={() => {
          onClosed?.();
          onClose();
        }}
      />
    </div>
  ),
  useAssignInvestigation: () => ({ mutateAsync: mockAssign }),
  useCanManageInvestigations: () => mockCanManage(),
  useCurrentUserProfile: () => ({
    data: { uid: 'u_1', user: { username: 'ada', full_name: 'Ada Lovelace' } },
    isLoading: false,
  }),
  useOpenInChat: () => ({ getChatHref: (id: string) => `/chat/${id}`, openChat: jest.fn() }),
  useRetryInvestigation: () => ({ mutateAsync: jest.fn() }),
  useSetInvestigationStatus: () => ({ mutateAsync: mockSetStatus }),
  useStatusSignal: jest.fn(),
  useSuggestUserProfiles: () => ({
    data: [{ uid: 'u_2', enabled: true, user: { username: 'grace' }, data: {} }],
    isFetching: false,
  }),
  useUserProfiles: () => ({ data: [{ uid: 'u_2', user: { username: 'grace' } }] }),
}));
jest.mock('../../hooks/use_alertzero_investigations_capabilities', () => ({
  useAlertZeroInvestigationsCapabilities: jest.fn(),
}));
// Stands in for the shared picker: one button per assignee, wired the way its avatars are.
jest.mock('../../components/connected_assignees/use_queue_assignees', () => ({
  useQueueAssignees:
    ({
      assigneeClick,
    }: {
      assigneeClick: {
        onAssigneeClick: (profile: { uid: string }) => void;
        getAssigneeClickLabel: (name: string, profile: { uid: string }) => string;
      };
    }) =>
    (row: { id: string; assignees: string[] }) =>
      row.assignees.map((uid) => (
        <button
          key={uid}
          type="button"
          aria-label={assigneeClick.getAssigneeClickLabel(uid, { uid })}
          data-test-subj={`assignee-${row.id}-${uid}`}
          onClick={() => assigneeClick.onAssigneeClick({ uid })}
        />
      )),
}));
jest.mock('../../components/scan_failure_callout/scan_failure_callout', () => ({
  ScanFailureCallout: () => null,
}));
jest.mock('../conversations/use_copy_investigation_link', () => ({
  useCopyInvestigationLink: () => jest.fn(() => true),
}));
jest.mock('../conversations/use_investigation_flyout_browser_history', () => ({
  useInvestigationFlyoutBrowserHistory: jest.fn(),
}));

const mockCapabilities = jest.mocked(useAlertZeroInvestigationsCapabilities);

const LIST_URL = '/internal/investigations/investigations';
const FACETS_URL = `${LIST_URL}/_facets`;
const HISTOGRAM_URL = `${LIST_URL}/_histogram`;
const VIEWS_URL = '/internal/investigations/investigation_views';

const investigation = (overrides: Partial<InvestigationSummary>): InvestigationSummary => ({
  id: 'conv-1',
  title: 'Suspicious PowerShell on host-7',
  title_pending: false,
  created_at: '2026-06-01T10:00:00.000Z',
  updated_at: '2026-06-02T10:00:00.000Z',
  agent_id: 'agent-1',
  metadata: { status: 'open', severity: 'high', summary: 'Encoded command ran' },
  in_progress: false,
  subjects: [],
  pending_proposal_count: 2,
  pending_proposals_by_category: { respond: 1, configure: 1 },
  ...overrides,
});

const LIST: ListInvestigationsResponse = {
  results: [
    investigation({}),
    investigation({
      id: 'conv-2',
      title: 'Closed one',
      impact: {
        created_at: '2026-06-01T10:00:00.000Z',
        entities: [{ id: 'e-1', name: 'host-7' }, { id: 'e-2', name: 'jdoe' }, { id: 'aws-prod' }],
      },
      metadata: { status: 'closed' },
      pending_proposal_count: 0,
      pending_proposals_by_category: {},
    }),
    investigation({
      id: 'conv-3',
      title: 'Still running',
      metadata: { status: 'open', assignees: ['u_2'] },
      in_progress: true,
      pending_proposal_count: 0,
      pending_proposals_by_category: {},
    }),
  ],
  pagination: { total: 46, page: 1, per_page: 10 },
};

const FACETS: InvestigationFacets = {
  total: 46,
  status: { open: 26, in_progress: 0, closed: 20 },
  severity: { low: 5, medium: 10, high: 12, critical: 4, none: 15 },
  assignee: { none: 9, u_1: 7, u_2: 3 },
  proposal_category: { respond: 5 },
  has_pending_proposal: { yes: 7, no: 39 },
  entity: { 'host-7': 4, jdoe: 2 },
};

const HISTOGRAM: InvestigationsHistogram = {
  from: '2026-06-01T00:00:00.000Z',
  to: '2026-06-01T02:00:00.000Z',
  buckets: [
    {
      from: '2026-06-01T00:00:00.000Z',
      to: '2026-06-01T01:00:00.000Z',
      counts: { critical: 3, high: 1, medium: 0, low: 0 },
    },
    {
      from: '2026-06-01T01:00:00.000Z',
      to: '2026-06-01T02:00:00.000Z',
      counts: { critical: 0, high: 0, medium: 2, low: 1 },
    },
  ],
  max: 3,
};

/** The settings the date range picker reads. */
const UI_SETTINGS: Record<string, unknown> = {
  dateFormat: 'MMM D, YYYY @ HH:mm:ss.SSS',
  'dateFormat:tz': 'UTC',
};

const PRESETS = [
  { start: 'now-7d', end: 'now', label: 'Last 7 days', isEditable: false },
  { start: 'now-30d', end: 'now', label: 'Last 30 days', isEditable: false },
];

/** The data plugin parts the date range picker reads: presets and recently used ranges. */
const createDataStart = () => ({
  dateRangePickerPresets: {
    getDefaultPresets: () => PRESETS,
    getPresets$: () => of(PRESETS),
    canPersist: () => false,
    savePreset: jest.fn(),
    deletePreset: jest.fn(),
  },
  query: { timefilter: { history: { get: () => [], get$: () => of([]), add: jest.fn() } } },
});

const setup = ({
  initialEntry = '/',
  withInvestigationsPlugin = true,
}: { initialEntry?: string; withInvestigationsPlugin?: boolean } = {}) => {
  const core = coreMock.createStart();
  core.uiSettings.get.mockImplementation(((key: string, defaultValue?: unknown) =>
    Object.hasOwn(UI_SETTINGS, key)
      ? UI_SETTINGS[key]
      : defaultValue) as typeof core.uiSettings.get);
  const openConversationDetails = jest.fn().mockResolvedValue(jest.fn());
  core.http.get.mockImplementation(((path: string) => {
    if (path === LIST_URL) return Promise.resolve(LIST);
    if (path === FACETS_URL) return Promise.resolve(FACETS);
    if (path === HISTOGRAM_URL) return Promise.resolve(HISTOGRAM);
    if (path.endsWith('/_close_preview')) {
      return Promise.resolve({
        pending_proposal_count: path.includes('conv-1') ? 2 : 0,
        pending_proposals: path.includes('conv-1') ? [{ id: 'p1', action_name: null }] : [],
        requires_discard_reason: path.includes('conv-1'),
        running_proposal_count: 0,
      });
    }
    if (path === VIEWS_URL) {
      return Promise.resolve({
        views: [
          {
            id: 'saved-1',
            name: 'My criticals',
            state: { severity: ['critical'], created_range: 'now-30d' },
            created_at: '2026-06-01T10:00:00.000Z',
            updated_at: '2026-06-01T10:00:00.000Z',
          },
        ],
      });
    }
    return Promise.reject(new Error(`Unexpected GET ${path}`));
  }) as typeof core.http.get);
  const history = createMemoryHistory({ initialEntries: [initialEntry] });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <I18nProvider>
      <KibanaContextProvider
        services={{
          ...core,
          data: createDataStart(),
          agentBuilder: { openConversationDetails },
          agenticInvestigations: withInvestigationsPlugin ? {} : undefined,
        }}
      >
        <QueryClientProvider client={queryClient}>
          <Router history={history}>
            <InvestigationsPage />
          </Router>
        </QueryClientProvider>
      </KibanaContextProvider>
    </I18nProvider>
  );

  return { core, history, openConversationDetails };
};

const listQueries = (core: ReturnType<typeof coreMock.createStart>) =>
  (core.http.get.mock.calls as unknown as Array<[string, { query: Record<string, unknown> }]>)
    .filter(([path]) => path === LIST_URL)
    .map(([, options]) => options.query);

const FILTER_TEST_SUBJECTS = [
  'alertzeroInvestigationsStatusFilter',
  'alertzeroInvestigationsEntityFilter',
  'alertzeroInvestigationsSeverityFilter',
  'alertzeroInvestigationsPendingProposalsFilter',
  'alertzeroInvestigationsAssigneeFilter',
] as const;

describe('InvestigationsPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCanManage.mockReturnValue(true);
    mockCapabilities.mockReturnValue({
      showEscalations: true,
      manageEscalations: true,
      readInvestigations: true,
      manageInvestigations: true,
      canAccessAgentBuilder: true,
    });
  });

  it('says investigations are unavailable without the Agentic Investigations plugin', () => {
    const { core } = setup({ withInvestigationsPlugin: false });

    expect(screen.getByTestId('alertzeroInvestigationsUnavailable')).toBeInTheDocument();
    expect(core.http.get).not.toHaveBeenCalled();
  });

  it('asks for the Read privilege without it, and requests nothing', () => {
    mockCapabilities.mockReturnValue({
      showEscalations: false,
      manageEscalations: false,
      readInvestigations: false,
      manageInvestigations: false,
      canAccessAgentBuilder: true,
    });
    const { core } = setup();

    expect(screen.getByTestId('alertzeroInvestigationsPrivilegesGate')).toBeInTheDocument();
    expect(core.http.get).not.toHaveBeenCalled();
  });

  it('lists one row per investigation with its description, proposals and count line', async () => {
    setup();

    const title = await screen.findByTestId('alertzeroInvestigationTitle-conv-1');
    expect(title).toHaveTextContent('Suspicious PowerShell on host-7');
    expect(screen.getByText('Encoded command ran')).toBeInTheDocument();
    expect(screen.getByTestId('alertzeroInvestigationSeverity-conv-1')).toHaveTextContent('High');
    expect(screen.getByTestId('alertzeroInvestigationPending-conv-1-respond')).toHaveTextContent(
      'Respond: 1'
    );
    expect(screen.getByTestId('alertzeroInvestigationPending-conv-1-configure')).toHaveTextContent(
      'Configure: 1'
    );
    expect(screen.getByTestId('alertzeroInvestigationsShowing')).toHaveTextContent(
      'Showing 1-3 of 46 investigations'
    );
  });

  it('has no Status column and no per-row status control', async () => {
    setup();

    await screen.findByTestId('alertzeroInvestigationTitle-conv-1');
    expect(screen.queryByRole('columnheader', { name: 'Status' })).toBeNull();
    expect(screen.queryByTestId('alertzeroInvestigationStatus-conv-1')).toBeNull();
    expect(screen.queryByTestId('alertzeroInvestigationStatus-conv-2')).toBeNull();
  });

  it('does not open the Add data modal on its own', async () => {
    setup();

    await screen.findByTestId('alertzeroInvestigationTitle-conv-1');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('requests open investigations, last updated first, by default', async () => {
    const { core } = setup();

    await screen.findByTestId('alertzeroInvestigationTitle-conv-1');
    expect(listQueries(core)[0]).toMatchObject({
      status: ['open'],
      sort_field: 'updated_at',
      sort_order: 'desc',
    });
    expect(listQueries(core)[0]).not.toHaveProperty('in_progress');
    expect(listQueries(core).flatMap(({ status }) => status ?? [])).not.toContain('in_progress');
  });

  it('offers only Open and Closed in the Status filter, with Open selected', async () => {
    setup();
    await screen.findByTestId('alertzeroInvestigationTitle-conv-1');

    fireEvent.click(screen.getByTestId('alertzeroInvestigationsStatusFilter'));

    const open = await screen.findByTestId('alertzeroInvestigationsStatusFilterOption-open');
    expect(open).toHaveAttribute('aria-checked', 'true');
    expect(open).toHaveTextContent('Open');
    expect(screen.getByTestId('alertzeroInvestigationsStatusFilterOption-closed')).toHaveAttribute(
      'aria-checked',
      'false'
    );
    expect(
      screen.queryByTestId('alertzeroInvestigationsStatusFilterOption-in_progress')
    ).toBeNull();
  });

  it('requests every status for status=all', async () => {
    const { core } = setup({ initialEntry: '/?status=all' });

    await screen.findByTestId('alertzeroInvestigationTitle-conv-1');
    expect(listQueries(core)[0]).not.toHaveProperty('status');
  });

  it('searches investigations, descriptions and impacted entities', async () => {
    const { core, history } = setup({ initialEntry: '/?page=2' });

    const search = await screen.findByPlaceholderText(
      'Search investigations, description, or entities'
    );
    fireEvent.change(search, { target: { value: '  host-7 ' } });
    fireEvent.keyUp(search, { key: 'Enter' });

    expect(history.location.search).toBe('?query=host-7');
    await waitFor(() => expect(listQueries(core).at(-1)).toMatchObject({ query: 'host-7' }));
  });

  it('requests the queue the URL describes', async () => {
    const { core } = setup({
      initialEntry: '/?severity=critical&assignee=me&sort_field=created_at&sort_order=asc&page=2',
    });

    await screen.findByTestId('alertzeroInvestigationTitle-conv-1');
    expect(listQueries(core)[0]).toMatchObject({
      severity: ['critical'],
      assignee: ['u_1'],
      sort_field: 'created_at',
      sort_order: 'asc',
      page: 2,
      per_page: 10,
    });
  });

  describe('views', () => {
    it('opens a built-in view by writing its filters to the URL, and refetches', async () => {
      const { core, history } = setup();
      await screen.findByTestId('alertzeroInvestigationTitle-conv-1');

      fireEvent.click(screen.getByTestId('alertzeroInvestigationView-needs_review'));

      // Open is the default status, so the URL leaves it out.
      expect(history.location.search).toBe('?has_pending_proposal=true');
      await waitFor(() =>
        expect(listQueries(core).at(-1)).toMatchObject({
          status: ['open'],
          has_pending_proposal: true,
        })
      );
      expect(screen.getByTestId('alertzeroInvestigationView-needs_review')).toHaveAttribute(
        'aria-current',
        'true'
      );
    });

    it('opens a saved view', async () => {
      const { history } = setup();

      fireEvent.click(await screen.findByTestId('alertzeroInvestigationView-saved-1'));

      const params = new URLSearchParams(history.location.search);
      expect(params.getAll('severity')).toEqual(['critical']);
      expect(params.get('created_from')).toBe('now-30d');
    });

    it('lists the presets then the saved views, with no controls to manage them', async () => {
      setup();

      const saved = await screen.findByTestId('alertzeroInvestigationView-saved-1');
      expect(saved).toHaveTextContent('My criticals');
      const viewIds = within(screen.getByTestId('alertzeroInvestigationViews'))
        .getAllByRole('link')
        .map((link) => link.getAttribute('data-test-subj'));
      expect(viewIds).toEqual([
        'alertzeroInvestigationView-needs_review',
        'alertzeroInvestigationView-high_and_critical',
        'alertzeroInvestigationView-assigned_to_me',
        'alertzeroInvestigationView-unassigned',
        'alertzeroInvestigationView-saved-1',
      ]);
      // Renaming and deleting views is left to the platform's saved views management.
      expect(screen.queryByTestId('alertzeroInvestigationViewsManage')).toBeNull();
      expect(screen.queryByTestId('alertzeroInvestigationViewsAdd')).toBeNull();
      expect(screen.queryByTestId('alertzeroInvestigationViewEdit-saved-1')).toBeNull();
      expect(screen.queryByTestId('alertzeroInvestigationViewDelete-saved-1')).toBeNull();
      expect(
        within(screen.getByTestId('alertzeroInvestigationViews')).queryAllByRole('button')
      ).toHaveLength(0);
    });

    it('saves the current queue as a view from the toolbar', async () => {
      const { core } = setup({ initialEntry: '/?severity=high' });
      core.http.post.mockResolvedValue({});
      await screen.findByTestId('alertzeroInvestigationTitle-conv-1');
      expect(screen.queryByTestId('alertzeroViewModal')).toBeNull();

      fireEvent.click(screen.getByTestId('alertzeroInvestigationsSaveView'));
      const modal = await screen.findByTestId('alertzeroViewModal');
      fireEvent.change(within(modal).getByTestId('alertzeroViewModalName'), {
        target: { value: ' High ones ' },
      });
      fireEvent.click(within(modal).getByTestId('alertzeroViewModalSave'));

      await waitFor(() => expect(core.http.post).toHaveBeenCalledTimes(1));
      const [url, options] = core.http.post.mock.calls[0] as unknown as [string, { body: string }];
      expect(url).toBe(VIEWS_URL);
      expect(JSON.parse(options.body)).toEqual({
        name: 'High ones',
        state: {
          status: ['open'],
          severity: ['high'],
          created_range: 'now-7d',
          sort_field: 'updated_at',
          sort_order: 'desc',
        },
      });
      await waitFor(() => expect(screen.queryByTestId('alertzeroViewModal')).toBeNull());
    });
  });

  describe('opening the details', () => {
    it('opens the details flyout for the clicked title through the URL', async () => {
      const { history, openConversationDetails } = setup({ initialEntry: '/?severity=high' });

      fireEvent.click(await screen.findByTestId('alertzeroInvestigationTitle-conv-1'));

      expect(history.location.search).toBe('?severity=high&selectedConversationId=conv-1');
      await waitFor(() =>
        expect(openConversationDetails).toHaveBeenCalledWith(
          expect.objectContaining({ conversationId: 'conv-1' })
        )
      );
    });

    it('opens the details flyout for a click anywhere on the row', async () => {
      const { history, openConversationDetails } = setup();

      // The Created cell holds no control of its own.
      fireEvent.click(await screen.findByTestId('alertzeroInvestigationCreated-conv-2'));

      expect(history.location.search).toBe('?selectedConversationId=conv-2');
      await waitFor(() =>
        expect(openConversationDetails).toHaveBeenCalledWith(
          expect.objectContaining({ conversationId: 'conv-2' })
        )
      );
    });

    it('does not open the details for a click on a control in the row', async () => {
      const { history } = setup();

      fireEvent.click(await screen.findByTestId('alertzeroInvestigationMenu-conv-1'));

      expect(history.location.search).toBe('');
    });
  });

  describe('row menu', () => {
    it('copies the link to the investigation', async () => {
      const { core } = setup();

      fireEvent.click(await screen.findByTestId('alertzeroInvestigationMenu-conv-1'));
      fireEvent.click(await screen.findByTestId('alertzeroInvestigationCopyLink-conv-1'));

      expect(core.notifications.toasts.addSuccess).toHaveBeenCalledTimes(1);
    });

    it('says Add to case is not available yet', async () => {
      const { core } = setup();

      fireEvent.click(await screen.findByTestId('alertzeroInvestigationMenu-conv-1'));
      fireEvent.click(await screen.findByTestId('alertzeroInvestigationAddToCase-conv-1'));

      expect(core.notifications.toasts.addInfo).toHaveBeenCalledTimes(1);
    });

    it('offers neither Open details nor Reopen', async () => {
      setup();

      fireEvent.click(await screen.findByTestId('alertzeroInvestigationMenu-conv-2'));
      const copyLink = await screen.findByTestId('alertzeroInvestigationCopyLink-conv-2');

      // Copy link and Add to case only: a closed row is reopened from the bulk Change status menu.
      expect(copyLink.parentElement?.children).toHaveLength(2);
      expect(screen.getByTestId('alertzeroInvestigationAddToCase-conv-2')).toBeInTheDocument();
      expect(screen.queryByTestId('alertzeroInvestigationClose-conv-2')).toBeNull();
      expect(screen.queryByTestId('alertzeroInvestigationToggleStatus-conv-2')).toBeNull();
      expect(screen.queryByTestId('alertzeroInvestigationOpenDetails-conv-2')).toBeNull();
    });

    it('asks for confirmation through the shared modal before closing', async () => {
      setup();

      fireEvent.click(await screen.findByTestId('alertzeroInvestigationMenu-conv-1'));
      fireEvent.click(await screen.findByTestId('alertzeroInvestigationClose-conv-1'));

      expect(await screen.findByTestId('closeModal')).toHaveTextContent('conv-1');
      expect(mockSetStatus).not.toHaveBeenCalled();
    });

    it('reports a close in one toast that can undo it', async () => {
      const { core } = setup();

      fireEvent.click(await screen.findByTestId('alertzeroInvestigationMenu-conv-3'));
      fireEvent.click(await screen.findByTestId('alertzeroInvestigationClose-conv-3'));
      fireEvent.click(await screen.findByTestId('closeModalConfirm'));

      expect(core.notifications.toasts.addSuccess).toHaveBeenCalledTimes(1);
      expect(core.notifications.toasts.addSuccess).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Investigation closed: Still running',
          toastLifeTimeMs: 6000,
        })
      );
      await waitFor(() => expect(screen.queryByTestId('closeModal')).toBeNull());
    });

    it('offers only Copy link to a user who cannot manage investigations', async () => {
      mockCanManage.mockReturnValue(false);
      setup();

      fireEvent.click(await screen.findByTestId('alertzeroInvestigationMenu-conv-1'));

      expect(
        await screen.findByTestId('alertzeroInvestigationCopyLink-conv-1')
      ).toBeInTheDocument();
      expect(screen.queryByTestId('alertzeroInvestigationClose-conv-1')).toBeNull();
      expect(screen.queryByRole('checkbox')).toBeNull();
    });
  });

  describe('investigating rows', () => {
    it('marks a running investigation in Last updated only, and waits for a first result', async () => {
      setup();

      const title = await screen.findByTestId('alertzeroInvestigationTitle-conv-3');
      expect(title.closest('td')).not.toHaveTextContent('Investigating');
      // No first result yet, so there is no update time to show before the label.
      expect(screen.getByTestId('alertzeroInvestigationUpdated-conv-3')).toHaveTextContent(
        /^Investigating$/
      );
      expect(screen.getByTestId('alertzeroInvestigationRunStatus-conv-3')).toHaveTextContent(
        'Investigating'
      );
      // Not yet rated, so it has no severity to filter by.
      expect(screen.getByTestId('alertzeroInvestigationSeverity-conv-3')).toHaveTextContent('—');
    });

    it('leaves the other rows as they are', async () => {
      setup();

      await screen.findByTestId('alertzeroInvestigationTitle-conv-1');
      expect(screen.queryByTestId('alertzeroInvestigationRunStatus-conv-1')).toBeNull();
      expect(screen.getByTestId('alertzeroInvestigationUpdated-conv-1')).not.toHaveTextContent(
        'Investigating'
      );
      expect(screen.getByTestId('alertzeroInvestigationSeverity-conv-1')).toHaveTextContent('High');
    });
  });

  describe('filtering by what a row shows', () => {
    it('adds the severity of a row to the selected ones', async () => {
      const { core, history } = setup({ initialEntry: '/?severity=low&severity=medium&page=2' });

      const badge = await screen.findByTestId('alertzeroInvestigationSeverity-conv-1');
      expect(badge).toHaveAccessibleName('Filter by severity: High');
      fireEvent.click(badge);

      expect(history.location.search).toBe('?severity=low&severity=medium&severity=high');
      await waitFor(() =>
        expect(listQueries(core).at(-1)).toMatchObject({ severity: ['low', 'medium', 'high'] })
      );
    });

    it('removes the severity filter on a second click, keeping the other severities', async () => {
      const { history } = setup({ initialEntry: '/?severity=low&severity=high' });

      const badge = await screen.findByTestId('alertzeroInvestigationSeverity-conv-1');
      expect(badge).toHaveAccessibleName('Remove filter: High');
      fireEvent.click(badge);

      expect(history.location.search).toBe('?severity=low');
    });

    it('filters by severity for a user who cannot manage investigations too', async () => {
      mockCanManage.mockReturnValue(false);
      const { history } = setup();

      fireEvent.click(await screen.findByTestId('alertzeroInvestigationSeverity-conv-1'));

      expect(history.location.search).toBe('?severity=high');
    });

    it('shows pending proposals as plain text, not as filters', async () => {
      setup({ initialEntry: '/?has_pending_proposal=false' });

      const line = await screen.findByTestId('alertzeroInvestigationPending-conv-1-respond');
      expect(line).toHaveTextContent('Respond: 1');
      expect(line.closest('button')).toBeNull();
      expect(screen.queryByRole('button', { name: /pending proposals: respond/i })).toBeNull();
    });

    it('filters by a clicked assignee', async () => {
      const { history } = setup();

      const avatar = await screen.findByTestId('assignee-conv-3-u_2');
      expect(avatar).toHaveAccessibleName('Filter by assignee: u_2');
      fireEvent.click(avatar);

      expect(history.location.search).toBe('?assignee=u_2');
    });

    it('removes the assignee filter on a second click', async () => {
      const { history } = setup({ initialEntry: '/?assignee=u_2' });

      const avatar = await screen.findByTestId('assignee-conv-3-u_2');
      expect(avatar).toHaveAccessibleName('Remove filter: u_2');
      fireEvent.click(avatar);

      expect(history.location.search).toBe('');
    });

    it('adds a clicked entity to the entity filter and removes it on a second click', async () => {
      const { core, history } = setup({ initialEntry: '/?entity=jdoe&page=2' });

      const badge = await screen.findByTestId('alertzeroInvestigationScope-conv-2-0');
      expect(badge).toHaveAccessibleName('Filter by entity: host-7');
      fireEvent.click(badge);

      expect(history.location.search).toBe('?entity=jdoe&entity=host-7');
      await waitFor(() =>
        expect(listQueries(core).at(-1)).toMatchObject({ entity: ['jdoe', 'host-7'] })
      );
      await waitFor(() =>
        expect(screen.getByTestId('alertzeroInvestigationScope-conv-2-0')).toHaveAccessibleName(
          'Remove filter: host-7'
        )
      );

      fireEvent.click(screen.getByTestId('alertzeroInvestigationScope-conv-2-0'));
      expect(history.location.search).toBe('?entity=jdoe');
    });
  });

  describe('toolbar filters', () => {
    const toolbarFilterIds = () =>
      within(screen.getByTestId('alertzeroInvestigationsToolbar'))
        .getAllByRole('button')
        .map((button) => button.getAttribute('data-test-subj'))
        .filter((id): id is (typeof FILTER_TEST_SUBJECTS)[number] =>
          FILTER_TEST_SUBJECTS.some((filter) => filter === id)
        );

    it('shows every filter, in order', async () => {
      setup();
      await screen.findByTestId('alertzeroInvestigationTitle-conv-1');

      expect(toolbarFilterIds()).toEqual(FILTER_TEST_SUBJECTS);
      expect(screen.getByTestId('alertzeroInvestigationsSaveView')).toHaveTextContent('Save view');
    });

    it('filters by the entities picked in the Scope filter, with their counts', async () => {
      const { core, history } = setup();
      await screen.findByTestId('alertzeroInvestigationTitle-conv-1');

      fireEvent.click(screen.getByTestId('alertzeroInvestigationsEntityFilter'));
      const option = await screen.findByTestId('alertzeroInvestigationsEntityFilterOption-host-7');
      expect(option).toHaveTextContent('host-7');
      expect(option).toHaveTextContent('4');
      fireEvent.click(option);

      expect(history.location.search).toBe('?entity=host-7');
      await waitFor(() => expect(listQueries(core).at(-1)).toMatchObject({ entity: ['host-7'] }));
      const facetsQueries = (
        core.http.get.mock.calls as unknown as Array<[string, { query: Record<string, unknown> }]>
      ).filter(([path]) => path === FACETS_URL);
      expect(facetsQueries.at(-1)?.[1].query).toMatchObject({ entity: ['host-7'] });
    });

    describe('on a small screen', () => {
      const { innerWidth } = window;
      beforeEach(() => {
        window.innerWidth = 500;
      });
      afterEach(() => {
        window.innerWidth = innerWidth;
      });

      it('keeps every filter and shows Save view as an icon, like the search bar', async () => {
        setup();
        await screen.findByTestId('alertzeroInvestigationTitle-conv-1');

        expect(toolbarFilterIds()).toEqual(FILTER_TEST_SUBJECTS);
        const saveView = screen.getByTestId('alertzeroInvestigationsSaveView');
        expect(saveView).toHaveAccessibleName('Save view');
        expect(saveView).not.toHaveTextContent('Save view');
      });
    });
  });

  describe('investigations count', () => {
    it('requests the counts with the filters of the list', async () => {
      const { core } = setup({ initialEntry: '/?severity=critical' });

      await screen.findByTestId('alertzeroInvestigationsHeatmapCell-critical-0');
      const [, options] = (
        core.http.get.mock.calls as unknown as Array<[string, { query: Record<string, unknown> }]>
      ).find(([path]) => path === HISTOGRAM_URL)!;
      expect(options.query).toMatchObject({
        status: ['open'],
        severity: ['critical'],
        buckets: 48,
      });
    });

    it('narrows the date range to a clicked cell', async () => {
      const { history } = setup();

      fireEvent.click(await screen.findByTestId('alertzeroInvestigationsHeatmapCell-medium-1'));

      expect(new URLSearchParams(history.location.search).get('created_from')).toBe(
        '2026-06-01T01:00:00.000Z'
      );
      expect(new URLSearchParams(history.location.search).get('created_to')).toBe(
        '2026-06-01T02:00:00.000Z'
      );
    });
  });

  describe('time window controls', () => {
    const DAY =
      '/?created_from=2026-06-10T00:00:00.000Z&created_to=2026-06-11T00:00:00.000Z&page=2';
    const rangeOf = (search: string) => {
      const params = new URLSearchParams(search);
      return [params.get('created_from'), params.get('created_to'), params.get('page')];
    };

    it('offers Previous, Zoom out and Next, but no Zoom in', async () => {
      setup({ initialEntry: DAY });

      const group = await screen.findByTestId('dateRangePickerTimeWindowButtons');
      expect(
        within(group)
          .getAllByRole('button')
          .map((button) => button.getAttribute('data-test-subj'))
      ).toEqual([
        'dateRangePickerPreviousButton',
        'dateRangePickerZoomOutButton',
        'dateRangePickerNextButton',
      ]);
      expect(screen.queryByTestId('dateRangePickerZoomInButton')).toBeNull();
    });

    it('moves to the previous window', async () => {
      const { history } = setup({ initialEntry: DAY });

      fireEvent.click(await screen.findByTestId('dateRangePickerPreviousButton'));

      await waitFor(() =>
        expect(rangeOf(history.location.search)).toEqual([
          '2026-06-08T23:59:59.999Z',
          '2026-06-09T23:59:59.999Z',
          null,
        ])
      );
    });

    it('moves to the next window', async () => {
      const { history } = setup({ initialEntry: DAY });

      fireEvent.click(await screen.findByTestId('dateRangePickerNextButton'));

      await waitFor(() =>
        expect(rangeOf(history.location.search)).toEqual([
          '2026-06-11T00:00:00.001Z',
          '2026-06-12T00:00:00.001Z',
          null,
        ])
      );
    });

    it('zooms out by a quarter of the window on each side', async () => {
      const { core, history } = setup({ initialEntry: DAY });

      fireEvent.click(await screen.findByTestId('dateRangePickerZoomOutButton'));

      await waitFor(() =>
        expect(rangeOf(history.location.search)).toEqual([
          '2026-06-09T18:00:00.000Z',
          '2026-06-11T06:00:00.000Z',
          null,
        ])
      );
      await waitFor(() =>
        expect(listQueries(core).at(-1)).toMatchObject({
          created_after: '2026-06-09T18:00:00.000Z',
        })
      );
    });
  });

  describe('bulk actions', () => {
    const selectRow = async (id: string) => {
      await screen.findByTestId(`alertzeroInvestigationTitle-${id}`);
      fireEvent.click(screen.getByTestId(`checkboxSelectRow-${id}`));
    };
    const selectPage = async () => {
      await screen.findByTestId('alertzeroInvestigationTitle-conv-1');
      fireEvent.click(screen.getByTestId('checkboxSelectAll'));
    };
    const openBulkMenu = async (item: string) => {
      fireEvent.click(screen.getByTestId('alertzeroInvestigationsBulkActions'));
      fireEvent.click(await screen.findByTestId(item));
    };

    it('shows the selection beside the count line only while rows are selected', async () => {
      setup();
      await screen.findByTestId('alertzeroInvestigationTitle-conv-1');
      expect(screen.queryByTestId('alertzeroInvestigationsBulkActions')).toBeNull();

      await selectRow('conv-1');
      expect(screen.getByTestId('alertzeroInvestigationsBulkActions')).toHaveTextContent(
        '1 selected'
      );
      expect(
        screen.getByTestId('alertzeroInvestigationsShowing').parentElement?.parentElement
      ).toContainElement(screen.getByTestId('alertzeroInvestigationsBulkActions'));

      fireEvent.click(screen.getByTestId('alertzeroInvestigationsBulkClear'));
      expect(screen.queryByTestId('alertzeroInvestigationsBulkActions')).toBeNull();
      expect(screen.getByTestId('checkboxSelectRow-conv-1')).not.toBeChecked();
    });

    it('selects the whole page and clears the selection when a filter changes', async () => {
      setup();

      await selectPage();
      expect(screen.getByTestId('alertzeroInvestigationsBulkActions')).toHaveTextContent(
        '3 selected'
      );

      fireEvent.click(screen.getByTestId('alertzeroInvestigationSeverity-conv-1'));
      await waitFor(() =>
        expect(screen.queryByTestId('alertzeroInvestigationsBulkActions')).toBeNull()
      );
    });

    it('names the bulk menus Change status, Change severity and Assign', async () => {
      setup();

      await selectRow('conv-1');
      fireEvent.click(screen.getByTestId('alertzeroInvestigationsBulkActions'));

      expect(await screen.findByTestId('alertzeroInvestigationsBulkStatus')).toHaveTextContent(
        'Change status'
      );
      expect(screen.getByTestId('alertzeroInvestigationsBulkSeverity')).toHaveTextContent(
        'Change severity'
      );
      expect(screen.getByTestId('alertzeroInvestigationsBulkAssign')).toHaveTextContent('Assign');
    });

    it('offers Open and Closed as the statuses to change to', async () => {
      setup();

      await selectRow('conv-1');
      await openBulkMenu('alertzeroInvestigationsBulkStatus');

      expect(await screen.findByTestId('alertzeroInvestigationsBulkStatus-open')).toHaveTextContent(
        'Open'
      );
      expect(screen.getByTestId('alertzeroInvestigationsBulkStatus-closed')).toHaveTextContent(
        'Closed'
      );
      expect(screen.queryByTestId('alertzeroInvestigationsBulkStatus-in_progress')).toBeNull();
    });

    it('sets a severity on every selected row and reports the failures, keeping them selected', async () => {
      const { core } = setup();
      core.http.put.mockImplementation(((path: string) =>
        path.includes('conv-2')
          ? Promise.reject(new Error('nope'))
          : Promise.resolve({})) as typeof core.http.put);

      await selectPage();
      await openBulkMenu('alertzeroInvestigationsBulkSeverity');
      fireEvent.click(await screen.findByTestId('alertzeroInvestigationsBulkSeverity-high'));

      await waitFor(() =>
        expect(core.notifications.toasts.addWarning).toHaveBeenCalledWith(
          expect.objectContaining({ title: '2 succeeded, 1 failed' })
        )
      );
      // conv-1 is already high, so it is not written again.
      expect(core.http.put.mock.calls.map(([path]) => path)).toEqual([
        `${LIST_URL}/conv-2/severity`,
        `${LIST_URL}/conv-3/severity`,
      ]);
      await waitFor(() =>
        expect(screen.getByTestId('alertzeroInvestigationsBulkActions')).toHaveTextContent(
          '1 selected'
        )
      );
      expect(screen.getByTestId('checkboxSelectRow-conv-2')).toBeChecked();
    });

    it('reports one success toast when every row succeeds, and clears the selection', async () => {
      const { core } = setup();
      core.http.put.mockResolvedValue({});

      await selectPage();
      await openBulkMenu('alertzeroInvestigationsBulkSeverity');
      fireEvent.click(await screen.findByTestId('alertzeroInvestigationsBulkSeverity-critical'));

      await waitFor(() =>
        expect(core.notifications.toasts.addSuccess).toHaveBeenCalledWith(
          expect.objectContaining({ title: '3 succeeded, 0 failed' })
        )
      );
      expect(core.notifications.toasts.addSuccess).toHaveBeenCalledTimes(1);
      expect(core.http.put).toHaveBeenCalledWith(`${LIST_URL}/conv-1/severity`, {
        version: '1',
        body: JSON.stringify({ severity: 'critical' }),
      });
      await waitFor(() =>
        expect(screen.queryByTestId('alertzeroInvestigationsBulkActions')).toBeNull()
      );
    });

    it('closes the rows that need no decline reason and skips the ones that do', async () => {
      mockSetStatus.mockResolvedValue({});
      const { core } = setup();

      await selectPage();
      await openBulkMenu('alertzeroInvestigationsBulkStatus');
      fireEvent.click(await screen.findByTestId('alertzeroInvestigationsBulkStatus-closed'));

      await waitFor(() =>
        expect(core.notifications.toasts.addWarning).toHaveBeenCalledWith(
          expect.objectContaining({
            title: '2 succeeded, 0 failed',
            text: expect.stringContaining('1 investigation was not closed'),
          })
        )
      );
      // conv-2 is closed already; conv-1 needs a reason; only conv-3 is closed.
      expect(core.notifications.toasts.addSuccess).toHaveBeenCalledTimes(1);
      expect(core.notifications.toasts.addSuccess).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Investigation closed: Still running',
          toastLifeTimeMs: 6000,
        })
      );
      expect(mockSetStatus).toHaveBeenCalledTimes(1);
      expect(mockSetStatus).toHaveBeenCalledWith({
        investigationId: 'conv-3',
        body: { status: 'closed', expected_proposal_ids: [] },
      });
      expect(screen.queryByTestId('closeModal')).toBeNull();
      await waitFor(() => expect(screen.getByTestId('checkboxSelectRow-conv-1')).toBeChecked());
      expect(screen.getByTestId('checkboxSelectRow-conv-3')).not.toBeChecked();
    });

    it('reports a bulk close that closed every row in one toast that can undo it', async () => {
      mockSetStatus.mockResolvedValue({});
      const { core } = setup();
      core.http.get.mockImplementation(((path: string) =>
        path.endsWith('/_close_preview')
          ? Promise.resolve({
              pending_proposal_count: 0,
              pending_proposals: [],
              requires_discard_reason: false,
              running_proposal_count: 0,
            })
          : Promise.resolve(
              path === LIST_URL ? LIST : path === FACETS_URL ? FACETS : HISTOGRAM
            )) as typeof core.http.get);

      await selectRow('conv-1');
      fireEvent.click(screen.getByTestId('checkboxSelectRow-conv-3'));
      await openBulkMenu('alertzeroInvestigationsBulkStatus');
      fireEvent.click(await screen.findByTestId('alertzeroInvestigationsBulkStatus-closed'));

      await waitFor(() =>
        expect(core.notifications.toasts.addSuccess).toHaveBeenCalledWith(
          expect.objectContaining({ title: '2 investigations closed', toastLifeTimeMs: 6000 })
        )
      );
      expect(core.notifications.toasts.addSuccess).toHaveBeenCalledTimes(1);
      expect(core.notifications.toasts.addWarning).not.toHaveBeenCalled();
    });

    it('reopens the selected closed rows', async () => {
      mockSetStatus.mockResolvedValue({});
      const { core } = setup();

      await selectRow('conv-2');
      await openBulkMenu('alertzeroInvestigationsBulkStatus');
      fireEvent.click(await screen.findByTestId('alertzeroInvestigationsBulkStatus-open'));

      await waitFor(() =>
        expect(mockSetStatus).toHaveBeenCalledWith({
          investigationId: 'conv-2',
          body: { status: 'open' },
        })
      );
      expect(mockSetStatus).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(listQueries(core).length).toBeGreaterThan(1));
    });

    it('sets the chosen users as the assignees of every selected row', async () => {
      mockAssign.mockResolvedValue({});
      const { core } = setup();

      await selectRow('conv-1');
      fireEvent.click(screen.getByTestId('checkboxSelectRow-conv-3'));
      await openBulkMenu('alertzeroInvestigationsBulkAssign');
      expect(await screen.findByTestId('alertzeroInvestigationsBulkAssignApply')).toBeDisabled();
      fireEvent.click(await screen.findByText('grace'));
      fireEvent.click(screen.getByTestId('alertzeroInvestigationsBulkAssignApply'));

      await waitFor(() => expect(mockAssign).toHaveBeenCalledTimes(2));
      expect(mockAssign).toHaveBeenCalledWith({ investigationId: 'conv-1', assignees: ['u_2'] });
      expect(mockAssign).toHaveBeenCalledWith({ investigationId: 'conv-3', assignees: ['u_2'] });
      await waitFor(() =>
        expect(core.notifications.toasts.addSuccess).toHaveBeenCalledWith(
          expect.objectContaining({ title: '2 succeeded, 0 failed' })
        )
      );
    });

    it('offers no selection to a user who cannot manage investigations', async () => {
      mockCanManage.mockReturnValue(false);
      setup();

      await screen.findByTestId('alertzeroInvestigationTitle-conv-1');
      expect(screen.queryByTestId('checkboxSelectAll')).toBeNull();
      expect(screen.queryByTestId('checkboxSelectRow-conv-1')).toBeNull();
    });
  });
});
