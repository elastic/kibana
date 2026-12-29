/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { openAppMenuOverflow } from '@kbn/app-header/test_helpers';
import { SecurityAgentBuilderAttachments } from '../../../common/constants';
import type { TimeRange } from '../../../common/entity_analytics/home/constants';
import { TestProviders } from '../../common/mock';
import { useAgentBuilderAttachment } from '../../agent_builder/hooks/use_agent_builder_attachment';
import { useAgentBuilderAvailability } from '../../agent_builder/hooks/use_agent_builder_availability';
import { useEntityStoreStatus } from '../components/entity_store/hooks/use_entity_store';
import type { SignalCardData } from '../components/home/needs_attention_tiles/data';
import { OVERVIEW_AI_BRIEF_TEST_ID } from '../components/overview/ai_brief/use_overview_ai_brief_action';
import { useEntityAnalyticsReadAccess } from '../components/needs_attention/use_entity_analytics_read_access';
import { useNeedsAttentionSignals } from '../components/needs_attention/use_needs_attention_signals';
import { EntityAnalyticsOverviewPage } from './entity_analytics_overview_page';

jest.mock('../../agent_builder/hooks/use_agent_builder_availability');
jest.mock('../../agent_builder/hooks/use_agent_builder_attachment');
jest.mock('../components/entity_store/hooks/use_entity_store', () => ({
  useEntityStoreStatus: jest.fn(),
}));
jest.mock('../components/needs_attention/use_entity_analytics_read_access');
jest.mock('../components/needs_attention/use_needs_attention_signals');
jest.mock('../../common/hooks/use_space_id', () => ({ useSpaceId: () => 'default' }));
// The other sections have their own tests; this one is about the header's AI brief.
jest.mock('../components/overview/needs_attention_section/needs_attention_section', () => ({
  NeedsAttentionSection: () => null,
}));
jest.mock('../components/overview/riskiest_entities_section/riskiest_entities_section', () => ({
  RiskiestEntitiesSection: () => null,
}));
jest.mock('../components/overview/watchlists_section/watchlists_section', () => ({
  WatchlistsSection: () => null,
}));
const mockUrlState: { timeRange: TimeRange } = { timeRange: '7d' };
jest.mock('../components/home/use_entity_analytics_time_range', () => ({
  useEntityAnalyticsTimeRange: () => ({
    timeRange: mockUrlState.timeRange,
    setTimeRange: jest.fn(),
  }),
}));
jest.mock('../../common/components/link_to', () => ({
  useGetSecuritySolutionUrl: () => () => '/app/security/entity_analytics_management',
}));
jest.mock('../../common/utils/route/spy_routes', () => ({ SpyRoute: () => null }));

const mockOpenAgentBuilderFlyout = jest.fn();

const card = (overrides: Partial<SignalCardData>): SignalCardData => ({
  id: 'entitiesWithAlerts',
  title: 'Severely alerting',
  description: 'Have at least one high- or critical-severity alert',
  filterLabel: 'Entities with alerts',
  value: 3,
  hasCount: true,
  entityIds: ['host:a', 'host:b', 'user:c'],
  ...overrides,
});

const mockSignals = (cards: SignalCardData[], isWaitingForAccess = false) => {
  (useEntityAnalyticsReadAccess as jest.Mock).mockReturnValue({
    readAccess: {
      alerts: true,
      anomalies: true,
      risk: isWaitingForAccess ? undefined : true,
      cases: true,
    },
  });
  (useNeedsAttentionSignals as jest.Mock).mockReturnValue({ cards, signalsEntityIds: {} });
};

const renderPage = () =>
  render(
    <TestProviders>
      <MemoryRouter>
        <EntityAnalyticsOverviewPage />
      </MemoryRouter>
    </TestProviders>
  );

describe('EntityAnalyticsOverviewPage: Generate AI brief', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUrlState.timeRange = '7d';
    (useEntityStoreStatus as jest.Mock).mockReturnValue({
      data: { status: 'running' },
      isLoading: false,
    });
    (useAgentBuilderAvailability as jest.Mock).mockReturnValue({ isAgentBuilderEnabled: true });
    (useAgentBuilderAttachment as jest.Mock).mockReturnValue({
      openAgentBuilderFlyout: mockOpenAgentBuilderFlyout,
    });
    mockSignals([card({})]);
  });

  const lastAttachment = () => {
    const { calls } = (useAgentBuilderAttachment as jest.Mock).mock;
    return calls[calls.length - 1][0];
  };

  it('opens Agent Builder on the selected period and the signals the page shows', async () => {
    mockSignals([
      card({ id: 'entitiesWithAlerts', value: 3, delta: 2 }),
      card({ id: 'riskMovers', title: 'Risk movers', value: 0, entityIds: [] }),
      card({ id: 'entitiesWithAnomalies', title: 'Anomalous', value: 0, isUnavailable: true }),
    ]);
    renderPage();

    fireEvent.click(await screen.findByTestId(OVERVIEW_AI_BRIEF_TEST_ID));

    expect(mockOpenAgentBuilderFlyout).toHaveBeenCalledTimes(1);
    const { attachmentType, attachmentData } = lastAttachment();
    expect(attachmentType).toBe(SecurityAgentBuilderAttachments.entityAnalyticsAiBrief);
    expect(attachmentData).toMatchObject({
      period: '7d',
      focusTileId: undefined,
      entityFilters: undefined,
      tiles: {
        entitiesWithAlerts: { value: 3, delta: 2, entityIds: ['host:a', 'host:b', 'user:c'] },
        riskMovers: { value: 0 },
        // An unreadable signal is passed as such, not as a zero.
        entitiesWithAnomalies: { unavailable: true },
      },
    });
  });

  it('briefs on the new period after the time range changes', () => {
    mockUrlState.timeRange = '30d';
    renderPage();

    expect(lastAttachment().attachmentData.period).toBe('30d');
  });

  it('is disabled until the signal counts have loaded', async () => {
    mockSignals([card({ isLoading: true })]);
    renderPage();

    expect(await screen.findByTestId(OVERVIEW_AI_BRIEF_TEST_ID)).toBeDisabled();
  });

  it('is disabled while the user access is still being checked', async () => {
    mockSignals([card({})], true);
    renderPage();

    expect(await screen.findByTestId(OVERVIEW_AI_BRIEF_TEST_ID)).toBeDisabled();
  });

  it.each(['not_installed', 'stopped', 'installing'])(
    'reads no signals while the entity store is %s',
    (status) => {
      (useEntityStoreStatus as jest.Mock).mockReturnValue({ data: { status }, isLoading: false });
      renderPage();

      const { calls } = (useNeedsAttentionSignals as jest.Mock).mock;
      expect(calls.every(([options]) => options.skip === true)).toBe(true);
    }
  );

  it('is not offered to users who cannot use Agent Builder', async () => {
    (useAgentBuilderAvailability as jest.Mock).mockReturnValue({ isAgentBuilderEnabled: false });
    renderPage();
    // The header's menu has loaded once its overflow opens, so the action would be there by now.
    await openAppMenuOverflow();

    expect(screen.queryByTestId(OVERVIEW_AI_BRIEF_TEST_ID)).not.toBeInTheDocument();
  });
});
