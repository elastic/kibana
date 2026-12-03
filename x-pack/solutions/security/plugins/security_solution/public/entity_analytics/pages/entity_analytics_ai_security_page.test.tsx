/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TestProviders } from '../../common/mock';
import { useApprovedLists } from '../components/ai_security/hooks/use_approved_lists';
import { useAgentInventory } from '../components/ai_security/hooks/use_agent_inventory';
import {
  mockInventoryRow as row,
  mockPerson,
} from '../components/ai_security/components/test_utils';
import {
  useSessionRecords,
  useSessionsEnabled,
} from '../components/ai_security/hooks/use_session_summaries';
import { useSourceData } from '../components/ai_security/hooks/use_source_data';
import { useSessionAlerts } from '../components/ai_security/sessions/use_session_alerts';
import { EntityAnalyticsAiSecurityPage } from './entity_analytics_ai_security_page';

const mockFlyoutApi = { openAiAgentFlyout: jest.fn(), openAiAgentSessionFlyout: jest.fn() };

jest.mock('@kbn/charts-theme', () => ({ useElasticChartsTheme: () => ({}) }));
jest.mock('@elastic/charts', () => ({
  Chart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Settings: () => null,
  Axis: () => null,
  AreaSeries: () => null,
  Position: { Left: 'left' },
  ScaleType: { Linear: 'linear' },
  CurveType: { CURVE_STEP: 'curveStep' },
}));
jest.mock('../../common/hooks/use_space_id', () => ({ useSpaceId: () => 'gen-demo' }));
jest.mock('../components/ai_security/hooks/use_approved_lists', () => ({
  useApprovedLists: jest.fn(),
}));
jest.mock('../components/ai_security/hooks/use_agent_inventory', () => ({
  useAgentInventory: jest.fn(),
}));
jest.mock('../components/ai_security/hooks/use_detections', () => ({
  useDetections: () => ({
    strip: [
      {
        rule: 'Claude Code Telemetry: Destructive AWS CLI Command',
        severity: 'high',
        alerts: 3,
        rowIds: ['avery-install'],
      },
    ],
    topByRow: new Map([
      [
        'avery-install',
        { rule: 'Claude Code Telemetry: Destructive AWS CLI Command', severity: 'high', alerts: 3 },
      ],
    ]),
  }),
}));
jest.mock('../components/ai_security/hooks/use_session_summaries', () => ({
  useSessionRecords: jest.fn(),
  useSessionsEnabled: jest.fn(),
}));
jest.mock('../components/ai_security/hooks/use_source_data', () => ({
  useSourceData: jest.fn(),
}));
jest.mock('../components/ai_security/sessions/use_session_alerts', () => ({
  useSessionAlerts: jest.fn(),
}));
jest.mock('../../flyout_v2/use_flyout_api', () => ({
  useFlyoutApi: () => mockFlyoutApi,
}));
jest.mock('../api/hooks/use_get_watchlists', () => ({
  useGetWatchlists: () => ({ data: [] }),
}));
jest.mock('../components/ai_security/components/hunt_ai_agents_button', () => ({
  HuntAiAgentsButton: () => null,
}));
jest.mock('../components/ai_security/components/unsanctioned_setup_callout', () => ({
  UnsanctionedSetupCallout: () => null,
}));

const UNSANCTIONED_ID = 'unsanctioned-ai-agents-watchlist-id-gen-demo';
const avery = mockPerson({
  entityId: 'user:avery@okta',
  name: 'Avery Quinn',
  emails: ['avery@example.com'],
});

const rows = [
  row({
    entityId: 'unsanctioned-install',
    hostId: 'laptop',
    watchlistIds: [UNSANCTIONED_ID],
    accounts: [{ emails: ['kim@personal.example'], hasAccountRow: true }],
  }),
  row({
    entityId: 'avery-install',
    hostId: 'runner',
    accounts: [{ person: avery, emails: ['avery@example.com'], hasAccountRow: true }],
  }),
];

const renderPage = ({ tab }: { tab: 'agents' | 'sessions' } = { tab: 'agents' }) => {
  const result = render(
    <TestProviders>
      <MemoryRouter>
        <EntityAnalyticsAiSecurityPage />
      </MemoryRouter>
    </TestProviders>
  );
  if (tab === 'sessions') fireEvent.click(screen.getByTestId('aiSecurityTab-sessions'));
  return result;
};

const sessionRecord = {
  id: 's1',
  vendorSessionId: 's1',
  sources: ['endpoint', 'claude_code'],
  start: '2026-11-27T10:00:00.000Z',
  end: '2026-11-27T10:05:00.000Z',
  agentId: 'avery-install',
  agentName: 'claude_code',
  models: [],
  requests: 0,
  hostId: 'runner',
  hostName: 'ci-build-01',
  userName: 'ec2-user',
  processEntityId: 'root-1',
  headless: true,
  permissionPromptsOff: true,
  prompts: 2,
  toolCalls: 5,
  commands: 3,
  commandNames: ['aws'],
};
const sessionAlert = {
  id: 'alert-1',
  timestamp: '2026-11-27T10:01:00.000Z',
  ancestry: [],
  agentIds: ['avery-install'],
  sourceIds: [],
  sessionId: 's1',
  workflowStatus: 'open',
  severity: 'medium',
  riskScore: 47,
  ruleName: 'Claude Code Telemetry: Permission Mode Changed to Bypass',
  evidence: 'default → bypassPermissions',
};

const mockInventory = (overrides: Record<string, unknown>) =>
  (useAgentInventory as jest.Mock).mockReturnValue({
    rows: rows.map((agentRow) =>
      agentRow.entityId === 'avery-install'
        ? {
            ...agentRow,
            sessionStats: {
              sessions: 4,
              launches: 0,
              sources: ['endpoint', 'claude_code'],
              unattendedSessions: 1,
              machines: [{ hostId: 'runner', hostName: 'ci-build-01' }],
            },
          }
        : agentRow
    ),
    storeOnlyCount: 0,
    detectionCounts: [],
    storeInstalled: true,
    storeHasAgents: true,
    sessionsState: 'ready',
    isLoading: false,
    isError: false,
    alertsUnavailable: false,
    ...overrides,
  });

const mockApproved = (lists: { tools: Set<string>; domains: Set<string> } | undefined) =>
  (useApprovedLists as jest.Mock).mockReturnValue({
    lists,
    isLoading: false,
    setUp: { mutate: jest.fn(), isLoading: false },
    turnOn: { mutate: jest.fn(), isLoading: false },
    setTool: { mutate: jest.fn() },
    setDomain: { mutate: jest.fn() },
  });

const shownRowIds = () =>
  screen
    .getAllByTestId(/^aiAgentsTableRow-/)
    .map((element) => element.getAttribute('data-test-subj'));

describe('EntityAnalyticsAiSecurityPage', () => {
  beforeEach(() => {
    mockFlyoutApi.openAiAgentFlyout.mockClear();
    mockFlyoutApi.openAiAgentSessionFlyout.mockClear();
    mockInventory({});
    mockApproved(undefined);
    (useSessionsEnabled as jest.Mock).mockReturnValue(true);
    (useSessionRecords as jest.Mock).mockReturnValue({
      data: { missing: false, data: [sessionRecord] },
      isLoading: false,
      isError: false,
      isSuccess: true,
    });
    (useSessionAlerts as jest.Mock).mockReturnValue({ data: [sessionAlert] });
    (useSourceData as jest.Mock).mockReturnValue({
      data: new Map([
        ['endpoint', true],
        ['claude_code', true],
        ['cursor', true],
      ]),
    });
  });

  it('filters the table from a tile, and clears the filter on a second click', () => {
    renderPage();
    expect(shownRowIds()).toHaveLength(2);
    const tile = screen.getByTestId('eaFaceliftSignalCard-unsanctioned');
    fireEvent.click(tile);
    expect(shownRowIds()).toEqual(['aiAgentsTableRow-unsanctioned-install']);
    expect(screen.getByTestId('aiSecurityAgentsShown')).toHaveTextContent('Showing 1 of 2 agents');
    fireEvent.click(tile);
    expect(shownRowIds()).toHaveLength(2);
  });

  it("finds an install by the person's name", () => {
    renderPage();
    fireEvent.change(screen.getByTestId('aiSecuritySearch'), { target: { value: 'avery' } });
    expect(shownRowIds()).toEqual(['aiAgentsTableRow-avery-install']);
  });

  it('lists the detections of the last 7 days, and a click filters the table to their agents', () => {
    renderPage();
    const strip = screen.getByTestId('aiSecurityDetectionsStrip');
    expect(strip).toHaveTextContent('Destructive AWS CLI Command');
    expect(strip).toHaveTextContent('3 alerts on 1 agent');
    expect(shownRowIds()).toHaveLength(2);
    fireEvent.click(
      screen.getByTestId('aiSecurityDetection-Claude Code Telemetry: Destructive AWS CLI Command')
    );
    expect(shownRowIds()).toEqual(['aiAgentsTableRow-avery-install']);
    expect(screen.getByTestId('aiAgentsTableTopDetection')).toHaveTextContent(
      'Destructive AWS CLI Command'
    );
  });

  it('shows the three integrations on Agents only when a source sends nothing', () => {
    renderPage();
    expect(screen.queryByTestId('aiSecurityIntegrationCards')).not.toBeInTheDocument();
    cleanup();
    (useSourceData as jest.Mock).mockReturnValue({
      data: new Map([
        ['endpoint', false],
        ['claude_code', true],
        ['cursor', false],
      ]),
    });
    renderPage();
    const cards = screen.getByTestId('aiSecurityIntegrationCards');
    expect(within(cards).getByTestId('aiSecurityIntegrationCard-endpoint')).toHaveTextContent(
      'No data from this source in the last 30 days'
    );
    expect(within(cards).getByTestId('aiSecurityIntegrationCard-claude_code')).toHaveTextContent(
      'Sending data to this space'
    );
    expect(within(cards).getByTestId('aiSecurityIntegrationCard-cursor')).toHaveTextContent(
      'Cursor'
    );
  });

  it('has no Group by control on Agents', () => {
    renderPage();
    expect(screen.queryByTestId('group-selector-dropdown')).not.toBeInTheDocument();
    expect(screen.getByTestId('aiSecuritySearch')).toHaveAttribute(
      'placeholder',
      'Search agent, machine, person, account or watchlist'
    );
  });

  it('opens on Agents, with Sessions second', () => {
    renderPage();
    const tabs = screen.getByTestId('aiSecurityTabs').querySelectorAll('[role="tab"]');
    expect(tabs[0]).toHaveAttribute('data-test-subj', 'aiSecurityTab-agents');
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveAttribute('data-test-subj', 'aiSecurityTab-sessions');
  });

  it('lists every session, with the detection that fired and what matched, and marks the prompts off', () => {
    renderPage({ tab: 'sessions' });
    expect(screen.getByTestId('aiSecurityTab-sessions')).toHaveTextContent('Sessions1');
    expect(screen.getByTestId('aiSecuritySessionsDescription')).toHaveTextContent(
      'Every session in the last 30 days'
    );
    expect(screen.getByTestId('aiSecuritySessionsShown')).toHaveTextContent(
      '1 session, 1 with an alert'
    );
    expect(screen.getByTestId('aiSecuritySessionsWhy')).toHaveTextContent(
      'Permission Mode Changed to Bypass'
    );
    expect(screen.getByTestId('aiSecuritySessionsWhy')).toHaveAttribute(
      'title',
      'Claude Code Telemetry: Permission Mode Changed to Bypass'
    );
    expect(screen.getByTestId('aiSecuritySessionsEvidence')).toHaveTextContent(
      'default → bypassPermissions'
    );
    expect(screen.getByTestId('aiSecurityDetectionSeverity')).toHaveTextContent('Medium');
    expect(screen.getByTestId('aiSecuritySessionPromptsOff')).toBeInTheDocument();
    expect(screen.getByTestId(`aiSecuritySessionsRow-s1`)).toHaveTextContent('ci-build-01');
  });

  it('lists a session no alert fired in, and says so', () => {
    (useSessionAlerts as jest.Mock).mockReturnValue({ data: [] });
    renderPage({ tab: 'sessions' });
    expect(screen.getByTestId('aiSecuritySessionsShown')).toHaveTextContent(
      '1 session, 0 with an alert'
    );
    expect(screen.getByTestId('aiSecuritySessionsRow-s1')).toHaveTextContent(
      'No alert fired in this session'
    );
  });

  it('says sessions are off only when the setting is off, and not when a read fails or the index is missing', () => {
    (useSessionsEnabled as jest.Mock).mockReturnValue(false);
    const { unmount } = renderPage({ tab: 'sessions' });
    expect(screen.getByTestId('aiSecuritySessionsOff')).toHaveTextContent(
      'AI agent sessions are off'
    );
    unmount();

    (useSessionsEnabled as jest.Mock).mockReturnValue(true);
    (useSessionRecords as jest.Mock).mockReturnValue({
      data: { missing: true, data: [] },
      isLoading: false,
      isError: false,
    });
    const second = renderPage({ tab: 'sessions' });
    expect(screen.queryByTestId('aiSecuritySessionsOff')).not.toBeInTheDocument();
    expect(screen.getByTestId('aiSecuritySessionsMissing')).toHaveTextContent(
      'No sessions written yet'
    );
    second.unmount();

    (useSessionRecords as jest.Mock).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
    });
    renderPage({ tab: 'sessions' });
    expect(screen.queryByTestId('aiSecuritySessionsOff')).not.toBeInTheDocument();
    expect(screen.getByText('Sessions could not be loaded')).toBeInTheDocument();
  });

  it('shows Sessions (30d) and Machines on an agent from its session summary', () => {
    renderPage();
    const averyRow = screen.getByTestId('aiAgentsTableRow-avery-install');
    expect(within(averyRow).getByTestId('aiAgentsTableSessions')).toHaveTextContent(/^4$/);
    expect(within(averyRow).getByTestId('aiAgentsTableMachines')).toHaveTextContent(/^1$/);
  });

  it('says Approved tools not set, and shows no approved status, until the lists are set up', () => {
    renderPage();
    expect(screen.getByTestId('aiSecurityApprovedToolsNotSet')).toHaveTextContent(
      'Approved tools not set'
    );
    expect(screen.queryByTestId('aiAgentsTableNotApprovedBadge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('aiAgentsTablePersonalAccountBadge')).not.toBeInTheDocument();
  });

  it('badges the agents outside the approved lists, and the Unsanctioned tile counts them, with no store', () => {
    mockInventory({
      storeInstalled: false,
      storeHasAgents: false,
      rows: [
        row({ entityId: 'a1', agentName: 'claude_code', accountEmails: ['avery@example.org'] }),
        row({ entityId: 'a2', agentName: 'cursor', accountEmails: ['kim@example.org'] }),
        row({ entityId: 'a3', agentName: 'claude_code', accountEmails: ['sam@example.net'] }),
        row({ entityId: 'a4', agentName: 'claude_code', accountEmails: [] }),
      ],
    });
    mockApproved({ tools: new Set(['claude_code']), domains: new Set(['example.org']) });
    renderPage();
    expect(
      within(screen.getByTestId('aiAgentsTableRow-a2')).getByTestId('aiAgentsTableNotApprovedBadge')
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('aiAgentsTableRow-a3')).getByTestId(
        'aiAgentsTablePersonalAccountBadge'
      )
    ).toBeInTheDocument();
    const noEmail = within(screen.getByTestId('aiAgentsTableRow-a4'));
    expect(noEmail.queryByTestId('aiAgentsTablePersonalAccountBadge')).not.toBeInTheDocument();
    expect(noEmail.queryByTestId('aiAgentsTableNotApprovedBadge')).not.toBeInTheDocument();
    const tile = screen.getByTestId('eaFaceliftSignalCard-unsanctioned');
    expect(tile).toHaveTextContent('2');
    fireEvent.click(tile);
    expect(shownRowIds()).toEqual(['aiAgentsTableRow-a2', 'aiAgentsTableRow-a3']);
  });

  it('says why Agents is empty', () => {
    mockInventory({ rows: [] });
    renderPage();
    expect(screen.getByTestId('aiSecurityAgentsEmpty')).toHaveTextContent(
      'Agents come from Elastic Defend on your machines'
    );
  });

  it('says the sessions are off, and not that there are no agents, when the setting is off', () => {
    mockInventory({ rows: [], sessionsState: 'off' });
    renderPage();
    expect(screen.getByTestId('aiSecurityAgentsSessionsState')).toHaveTextContent(
      'AI agent sessions are off'
    );
    expect(screen.queryByTestId('aiSecurityAgentsEmpty')).not.toBeInTheDocument();
  });

  describe('where Entity Store is not installed', () => {
    beforeEach(() => mockInventory({ storeInstalled: false, storeHasAgents: false }));

    it('shows the agents, with one line on what the store adds and no tile or column that needs it', () => {
      renderPage();
      expect(shownRowIds()).toHaveLength(2);
      expect(screen.getByTestId('aiSecurityStoreAdds')).toHaveTextContent(
        'Turn on Entity Store to add each agent’s risk, watchlists and the person it works for.'
      );
      expect(screen.getByTestId('eaFaceliftSignalCard-suspiciousActivity')).toBeInTheDocument();
      expect(screen.queryByTestId('eaFaceliftSignalCard-unsanctioned')).not.toBeInTheDocument();
      expect(screen.queryByTestId('eaFaceliftSignalCard-personWatchlists')).not.toBeInTheDocument();
      expect(screen.queryByText('Watchlists')).not.toBeInTheDocument();
      expect(screen.queryByText('Agent risk')).not.toBeInTheDocument();
    });

    it('does not say the account was reported by Elastic Defend, which only means the store has no row', () => {
      mockInventory({
        storeInstalled: false,
        storeHasAgents: false,
        rows: [
          row({
            entityId: 'no-row',
            accounts: [{ emails: ['kim@example.org'], hasAccountRow: false }],
          }),
        ],
      });
      renderPage();
      expect(screen.queryByTestId('aiAgentsTableReportedByDefend')).not.toBeInTheDocument();
    });
  });

  describe('where Entity Store holds users and no agents', () => {
    beforeEach(() => mockInventory({ storeInstalled: true, storeHasAgents: false }));

    it('shows no watchlist or risk column and no tile that needs agent rows, and does not tell the customer to turn the store on', () => {
      renderPage();
      expect(shownRowIds()).toHaveLength(2);
      expect(screen.queryByTestId('aiSecurityStoreAdds')).not.toBeInTheDocument();
      expect(screen.getByTestId('eaFaceliftSignalCard-suspiciousActivity')).toBeInTheDocument();
      expect(screen.queryByTestId('eaFaceliftSignalCard-unsanctioned')).not.toBeInTheDocument();
      expect(screen.queryByTestId('eaFaceliftSignalCard-personWatchlists')).not.toBeInTheDocument();
      expect(screen.queryByText('Watchlists')).not.toBeInTheDocument();
      expect(screen.queryByText('Agent risk')).not.toBeInTheDocument();
    });

    it("shows the person found from the requester's user row", () => {
      mockInventory({
        storeInstalled: true,
        storeHasAgents: false,
        rows: [
          row({
            entityId: 'with-person',
            accounts: [
              {
                emails: ['kim@example.org'],
                hasAccountRow: true,
                person: {
                  entityId: 'user:kim@okta',
                  name: 'Kim Lee',
                  emails: [],
                  watchlistIds: [],
                },
              },
            ],
          }),
        ],
      });
      renderPage();
      expect(screen.getByTestId('aiAgentsTableSignedInAs')).toHaveTextContent('Kim Lee');
    });

    it('shows the unsanctioned tile once the approved lists are set up, since it needs no agent row', () => {
      mockApproved({ tools: new Set(['claude_code']), domains: new Set(['example.org']) });
      renderPage();
      expect(screen.getByTestId('eaFaceliftSignalCard-unsanctioned')).toBeInTheDocument();
    });
  });

  it('lists a session whose vendor sent no account, says so, and opens it on its own', () => {
    (useSessionRecords as jest.Mock).mockReturnValue({
      data: {
        missing: false,
        data: [
          {
            ...sessionRecord,
            id: 's-api-key',
            vendorSessionId: 's-api-key',
            sources: ['claude_code'],
            agentId: undefined,
            hostId: undefined,
            hostName: undefined,
            processEntityId: undefined,
          },
        ],
      },
      isLoading: false,
      isError: false,
    });
    (useSessionAlerts as jest.Mock).mockReturnValue({ data: [] });
    renderPage({ tab: 'sessions' });
    const sessionRow = screen.getByTestId('aiSecuritySessionsRow-s-api-key');
    expect(within(sessionRow).getByTestId('aiSecuritySessionNoAccount')).toHaveTextContent(
      'Account not reported by the vendor'
    );
    expect(within(sessionRow).getByTestId('aiSecuritySessionNoPrompt')).toHaveTextContent(
      'Prompt text not sent by the vendor'
    );
    fireEvent.click(within(sessionRow).getByTestId('aiSecuritySessionsOpen'));
    expect(mockFlyoutApi.openAiAgentSessionFlyout).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 's-api-key' })
    );
    expect(mockFlyoutApi.openAiAgentFlyout).not.toHaveBeenCalled();
  });
});
