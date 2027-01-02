/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { of, Subject, throwError } from 'rxjs';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ChatEventType } from '@kbn/agent-builder-common';
import type { ChatEvent } from '@kbn/agent-builder-common';
import { RESOLUTION_GROUP_UPDATED_TOOL_EVENT } from '../../../../../common/entity_analytics/tool_events';
import { SecurityPageName } from '../../../../app/types';
import { TestProviders } from '../../../../common/mock';
import { OverviewFooter } from './overview_footer';

const mockSearch = jest.fn();
const mockOpenChat = jest.fn();
const mockActiveConversation$ = new Subject<{ id: string } | null>();
const mockChatEvents$ = new Subject<ChatEvent>();
jest.mock('../../../../common/lib/kibana', () => ({
  ...jest.requireActual('../../../../common/lib/kibana'),
  useKibana: () => ({
    services: {
      data: { search: { search: mockSearch } },
      agentBuilder: {
        openChat: mockOpenChat,
        events: {
          ui: { activeConversation$: mockActiveConversation$.asObservable() },
          getChatEvents$: () => mockChatEvents$.asObservable(),
        },
      },
    },
  }),
}));
jest.mock('@kbn/fleet-plugin/public', () => ({
  // Only the Okta package is found in Fleet; any other source has no package to take a logo from.
  useGetPackageInfoByKeyQuery: (name: string) => ({
    data:
      name === 'entityanalytics_okta' ? { item: { name, version: '1.0.0', icons: [] } } : undefined,
  }),
  PackageIcon: ({ packageName }: { packageName: string }) => <span aria-label={packageName} />,
}));
const mockAgentBuilderAvailability = jest.fn();
jest.mock('../../../../agent_builder/hooks/use_agent_builder_availability', () => ({
  useAgentBuilderAvailability: () => mockAgentBuilderAvailability(),
}));
jest.mock('../../../../common/hooks/use_space_id', () => ({ useSpaceId: () => 'default' }));
jest.mock('@kbn/security-solution-navigation/links', () => ({
  ...jest.requireActual('@kbn/security-solution-navigation/links'),
  useGetLinkProps:
    () =>
    ({ id, path = '' }: { id: string; path?: string }) => ({
      href: `/${id}${path}`,
      onClick: jest.fn(),
    }),
}));

const mockFetchMaintainer = jest.fn();
jest.mock('../../../api/api', () => ({
  useEntityAnalyticsRoutes: () => ({ fetchRiskScoreMaintainer: mockFetchMaintainer }),
}));

const mockRiskPrivileges = jest.fn();
jest.mock('../../../hooks/use_missing_risk_engine_privileges', () => ({
  useMissingRiskEnginePrivileges: () => mockRiskPrivileges(),
}));
const mockEntityEnginePrivileges = jest.fn();
jest.mock('../../entity_store/hooks/use_entity_engine_privileges', () => ({
  useEntityEnginePrivileges: () => mockEntityEnginePrivileges(),
}));
const mockHasResolutionLicense = jest.fn();
jest.mock('../../../../common/hooks/use_has_entity_resolution_license', () => ({
  useHasEntityResolutionLicense: () => mockHasResolutionLicense(),
}));
const mockCanAddIntegrations = jest.fn();
jest.mock('../../../../common/hooks/use_can_add_integrations', () => ({
  useCanAddIntegrations: () => mockCanAddIntegrations(),
}));
jest.mock('../../../../common/hooks/use_add_integrations_url', () => ({
  useAddIntegrationsUrl: () => ({ href: '/integrations', onClick: jest.fn() }),
}));

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const HEALTHY_MAINTAINER = {
  id: 'risk-score',
  taskStatus: 'started',
  interval: '1h',
  lastSuccessTimestamp: minutesAgo(5),
  lastErrorTimestamp: null,
};

const DEFAULT_COUNTS = { records: 120, entities: 100, scored: 80 };

const mockEntityStore = ({
  countsFail = false,
  sourcesFail = false,
  counts = DEFAULT_COUNTS,
  sources = ['entityanalytics_okta', 'endpoint'],
}: {
  countsFail?: boolean;
  sourcesFail?: boolean;
  counts?: typeof DEFAULT_COUNTS;
  sources?: string[];
} = {}) => {
  mockSearch.mockImplementation(({ params }: { params: { aggs: Record<string, unknown> } }) => {
    if ('sources' in params.aggs) {
      return sourcesFail
        ? throwError(() => new Error('sources failed'))
        : of({
            rawResponse: {
              aggregations: { sources: { buckets: sources.map((key) => ({ key, doc_count: 1 })) } },
            },
          });
    }
    return countsFail
      ? throwError(() => new Error('counts failed'))
      : of({
          rawResponse: {
            hits: { total: { value: counts.records } },
            aggregations: {
              entities: { doc_count: counts.entities, scored: { doc_count: counts.scored } },
            },
          },
        });
  });
};

const cell = (name: string) => screen.getByRole('group', { name });

const renderFooter = () => render(<OverviewFooter />, { wrapper: TestProviders });

describe('OverviewFooter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockEntityStore();
    mockFetchMaintainer.mockResolvedValue(HEALTHY_MAINTAINER);
    mockRiskPrivileges.mockReturnValue({ isLoading: false, hasAllRequiredPrivileges: true });
    mockEntityEnginePrivileges.mockReturnValue({
      data: { has_all_required: true, has_write_permissions: true },
    });
    mockAgentBuilderAvailability.mockReturnValue({
      isAgentBuilderEnabled: true,
      hasValidAgentBuilderLicense: true,
    });
    mockHasResolutionLicense.mockReturnValue(true);
    mockCanAddIntegrations.mockReturnValue(true);
  });

  it('shows the current data status in four cells, each with a shortcut to where it can be configured', async () => {
    renderFooter();

    expect(await screen.findByText('80 of 100 entities scored')).toBeInTheDocument();
    expect(screen.getByText('120 records → 100 entities')).toBeInTheDocument();
    expect(await screen.findByText('Ran 5 minutes ago')).toBeInTheDocument();
    // A source with a Fleet package shows its logo; any other one shows its initials.
    expect(screen.getByLabelText('entityanalytics_okta')).toBeInTheDocument();
    expect(screen.getByLabelText('Endpoint')).toBeInTheDocument();

    const hrefOf = (cellName: string, linkName: string) =>
      within(cell(cellName)).getByRole('link', { name: linkName }).getAttribute('href');
    const management = SecurityPageName.entityAnalyticsManagement;
    expect(hrefOf('Risk scoring', 'Configure risk scoring')).toBe(`/${management}/risk_score`);
    expect(hrefOf('Entity resolution', 'Resolve in settings')).toBe(
      `/${management}/entity_resolution`
    );
    expect(hrefOf('Risk engine', 'Check engine status')).toBe(`/${management}/status`);
    expect(hrefOf('Data sources', 'Add integrations')).toBe('/integrations');
  });

  describe('Risk scoring and Entity resolution cells', () => {
    it('says there are no entities yet instead of "0 of 0"', async () => {
      mockEntityStore({ counts: { records: 0, entities: 0, scored: 0 } });
      renderFooter();

      await waitFor(() => expect(screen.getAllByText('No entities yet')).toHaveLength(2));
    });

    it('uses the singular form when there is a single record and entity', async () => {
      mockEntityStore({ counts: { records: 1, entities: 1, scored: 1 } });
      renderFooter();

      expect(await screen.findByText('1 of 1 entity scored')).toBeInTheDocument();
      expect(screen.getByText('1 record → 1 entity')).toBeInTheDocument();
    });

    it('refreshes the counts when entities are linked in the chat', async () => {
      renderFooter();
      expect(await screen.findByText('80 of 100 entities scored')).toBeInTheDocument();

      mockEntityStore({ counts: { records: 120, entities: 99, scored: 80 } });
      act(() => {
        mockActiveConversation$.next({ id: 'conversation-1' });
        mockChatEvents$.next({
          type: ChatEventType.toolUi,
          data: {
            tool_id: 'security.link_entities',
            tool_call_id: 'call-1',
            custom_event: RESOLUTION_GROUP_UPDATED_TOOL_EVENT,
            data: {},
          },
        } as unknown as ChatEvent);
      });

      expect(await screen.findByText('80 of 99 entities scored')).toBeInTheDocument();
    });

    it('marks both as unavailable when the counts query fails, while the other cells still load', async () => {
      mockEntityStore({ countsFail: true });
      renderFooter();

      expect(await screen.findByText('Ran 5 minutes ago')).toBeInTheDocument();
      expect(within(cell('Risk scoring')).getByText('Unavailable')).toBeInTheDocument();
      expect(within(cell('Entity resolution')).getByText('Unavailable')).toBeInTheDocument();
    });
  });

  describe('Entity resolution cell', () => {
    it('offers resolving entities in the chat next to the settings shortcut', async () => {
      renderFooter();

      await screen.findByText('80 of 100 entities scored');
      const resolution = within(cell('Entity resolution'));
      expect(resolution.getByRole('link', { name: 'Resolve in settings' })).toBeInTheDocument();
      fireEvent.click(resolution.getByRole('button', { name: 'Resolve with AI' }));

      expect(mockOpenChat).toHaveBeenCalledWith(
        expect.objectContaining({ newConversation: true, autoSendInitialMessage: true })
      );
    });

    it('is hidden without the entity resolution license', async () => {
      mockHasResolutionLicense.mockReturnValue(false);
      renderFooter();

      await screen.findByText('80 of 100 entities scored');
      expect(screen.queryByRole('group', { name: 'Entity resolution' })).not.toBeInTheDocument();
    });
  });

  describe('Risk engine cell', () => {
    it.each([
      ['failed', { lastErrorTimestamp: minutesAgo(2) }, 'Last run failed 2 minutes ago'],
      [
        'ran with errors',
        {
          lastSuccessTimestamp: minutesAgo(2),
          lastErrorTimestamp: minutesAgo(2),
          lastRunFailure: { kind: 'partial', failures: ['host'] },
        },
        'Last run had errors 2 minutes ago',
      ],
      ['stale', { lastSuccessTimestamp: minutesAgo(180) }, 'Last ran 3 hours ago'],
      ['never run', { lastSuccessTimestamp: null }, "Hasn't run yet"],
      ['stopped', { taskStatus: 'stopped' }, 'Not running'],
    ])('shows an engine that %s', async (_name, overrides, text) => {
      mockFetchMaintainer.mockResolvedValue({ ...HEALTHY_MAINTAINER, ...overrides });
      renderFooter();

      expect(await screen.findByText(text)).toBeInTheDocument();
    });

    it('moves a running engine on to stale while the page stays open', async () => {
      jest.useFakeTimers({ advanceTimers: true });
      try {
        // 119 minutes without a success is still within two intervals of a 1h engine.
        mockFetchMaintainer.mockResolvedValue({
          ...HEALTHY_MAINTAINER,
          lastSuccessTimestamp: minutesAgo(119),
        });
        renderFooter();
        expect(await screen.findByText('Ran 2 hours ago')).toBeInTheDocument();

        act(() => {
          jest.advanceTimersByTime(2 * 60_000);
        });

        expect(await screen.findByText('Last ran 2 hours ago')).toBeInTheDocument();
      } finally {
        jest.useRealTimers();
      }
    });

    it('shows an engine that was never installed as not running', async () => {
      mockFetchMaintainer.mockResolvedValue(undefined);
      renderFooter();

      expect(await screen.findByText('Not running')).toBeInTheDocument();
    });
  });

  describe('Data sources cell', () => {
    it('folds data sources past the fourth into a "+N" badge', async () => {
      mockEntityStore({ sources: ['a_one', 'b_two', 'c_three', 'd_four', 'e_five', 'f_six'] });
      renderFooter();

      expect(await screen.findByText('+2')).toBeInTheDocument();
    });

    it('says there are no data sources when there are none', async () => {
      mockEntityStore({ sources: [] });
      renderFooter();

      expect(await screen.findByText('No data sources')).toBeInTheDocument();
    });

    it('is shown as unavailable, never as zero, when its query fails while the other cells still load', async () => {
      mockEntityStore({ sourcesFail: true });
      renderFooter();

      expect(await screen.findByText('80 of 100 entities scored')).toBeInTheDocument();
      expect(await screen.findByText('Ran 5 minutes ago')).toBeInTheDocument();
      expect(within(cell('Data sources')).getByText('Unavailable')).toBeInTheDocument();
    });
  });

  describe('privileges', () => {
    it('only offers the shortcuts the user can use today', async () => {
      mockRiskPrivileges.mockReturnValue({ isLoading: false, hasAllRequiredPrivileges: false });
      mockEntityEnginePrivileges.mockReturnValue({
        data: { has_all_required: false, has_write_permissions: false },
      });
      mockCanAddIntegrations.mockReturnValue(false);
      renderFooter();

      await screen.findByText('80 of 100 entities scored');
      expect(within(cell('Risk scoring')).queryByRole('link')).not.toBeInTheDocument();
      expect(within(cell('Risk engine')).queryByRole('link')).not.toBeInTheDocument();
      expect(within(cell('Data sources')).queryByRole('link')).not.toBeInTheDocument();
      const resolution = within(cell('Entity resolution'));
      expect(resolution.queryByRole('link')).not.toBeInTheDocument();
      expect(resolution.queryByRole('button')).not.toBeInTheDocument();
    });

    it('only offers the settings shortcut for resolution when Agent Builder is not available', async () => {
      mockAgentBuilderAvailability.mockReturnValue({
        isAgentBuilderEnabled: false,
        hasValidAgentBuilderLicense: true,
      });
      renderFooter();

      await screen.findByText('80 of 100 entities scored');
      const resolution = within(cell('Entity resolution'));
      expect(resolution.getByRole('link', { name: 'Resolve in settings' })).toBeInTheDocument();
      expect(resolution.queryByRole('button', { name: 'Resolve with AI' })).not.toBeInTheDocument();
    });
  });
});
