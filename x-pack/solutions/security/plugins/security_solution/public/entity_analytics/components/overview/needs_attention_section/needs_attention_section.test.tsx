/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { SecurityPageName } from '../../../../app/types';
import { TestProviders } from '../../../../common/mock';
import type { TimeRange } from '../../../../../common/entity_analytics/home/constants';
import * as tileHooks from '../../home/needs_attention_tiles/hooks';
import { useEntityAnalyticsReadAccess } from '../../needs_attention/use_entity_analytics_read_access';
import { useNeedsAttentionSignals } from '../../needs_attention/use_needs_attention_signals';
import { EMPTY_ENTITY_FILTERS } from '../../home/entities_grid/common';
import { getEntityAnalyticsOverviewScopeId } from '../../../common/scope_time_ranges';
import { MAX_GRAPH_ENTITIES } from '../use_open_entities_in_graph';
import { NeedsAttentionSection } from './needs_attention_section';

const mockNavigate = jest.fn();
const mockOpenEntityGraphView = jest.fn();
const mockOpenEntityFlyout = jest.fn();
let mockCanOpenGraph = true;
jest.mock('../../../../flyout_v2/use_flyout_api', () => ({
  useFlyoutApi: () => ({
    openEntityFlyout: mockOpenEntityFlyout,
    openEntityGraphView: mockOpenEntityGraphView,
  }),
}));
jest.mock('../use_can_open_overview_graph', () => ({
  useCanOpenOverviewGraph: () => mockCanOpenGraph,
}));
jest.mock('@kbn/security-solution-navigation/links', () => ({
  ...jest.requireActual('@kbn/security-solution-navigation/links'),
  useGetLinkProps:
    () =>
    ({ id, path = '' }: { id: string; path?: string }) => ({
      href: `/${id}${path}`,
      onClick: (event: { preventDefault: () => void }) => {
        event.preventDefault();
        mockNavigate(`/${id}${path}`);
      },
    }),
}));
const mockUseSpaceId = jest.fn();
jest.mock('../../../../common/hooks/use_space_id', () => ({ useSpaceId: () => mockUseSpaceId() }));
jest.mock('../../needs_attention/use_entity_analytics_read_access', () => ({
  useEntityAnalyticsReadAccess: jest.fn(),
}));
jest.mock('../../home/needs_attention_tiles/hooks', () => ({
  useAlertBasedTiles: jest.fn(),
  useAlertBasedTilesDelta: jest.fn(),
  useAlertBasedTilesSeries: jest.fn(),
  useEntitiesWithAnomaliesCount: jest.fn(),
  useEntitiesWithAnomaliesDelta: jest.fn(),
  useEntitiesWithAnomaliesSeries: jest.fn(),
  useNewEntityCount: jest.fn(),
  useNewEntityDelta: jest.fn(),
  useNewEntitySeries: jest.fn(),
  useNewlyHighCriticalCount: jest.fn(),
  useNewlyHighCriticalDelta: jest.fn(),
  useRiskMoversCount: jest.fn(),
  useRiskMoversDelta: jest.fn(),
  useRiskTilesSeries: jest.fn(),
  useTilesLoadTelemetry: jest.fn(),
  useTilesErrorNotice: jest.fn(),
  useTilesTimeoutNotice: jest.fn(),
}));

const hooks = tileHooks as unknown as Record<string, jest.Mock>;

interface SignalData {
  count: number;
  ids: string[];
  error?: Error;
}

interface Signals {
  severe: SignalData;
  watchlisted: SignalData;
  anomalies: SignalData;
  newEntity: SignalData;
  riskMovers: SignalData;
  newlyHighCritical: SignalData;
}

const signal = (ids: string[], error?: Error): SignalData => ({
  count: ids.length,
  ids,
  error,
});

const DEFAULT_SIGNALS: Signals = {
  severe: signal(['a', 'b']),
  watchlisted: signal(['b', 'c']),
  anomalies: signal(['d']),
  newEntity: signal(['a']),
  riskMovers: signal([]),
  newlyHighCritical: signal(['e']),
};

const mockAccess = (access: { alerts?: boolean; anomalies?: boolean; risk?: boolean } = {}) => {
  (useEntityAnalyticsReadAccess as jest.Mock).mockReturnValue({
    readAccess: { alerts: true, anomalies: true, risk: true, cases: true, ...access },
  });
};

const mockSignals = (overrides: Partial<Signals> = {}) => {
  const signals = { ...DEFAULT_SIGNALS, ...overrides };
  const counted = ({ count, ids, error }: SignalData) => ({
    count,
    entityIds: ids,
    hasCount: !error,
    isLoading: false,
    isCountPending: false,
    isTimedOut: false,
    isMissingIndex: false,
    isMissingJobs: false,
    error,
  });

  hooks.useAlertBasedTiles.mockReturnValue({
    severeAlertsCount: signals.severe.count,
    severeAlertsEntityIds: signals.severe.ids,
    watchlistedCount: signals.watchlisted.count,
    watchlistedEntityIds: signals.watchlisted.ids,
    hasCount: true,
    isLoading: false,
    isCountPending: false,
    isTimedOut: false,
    isMissingIndex: false,
  });
  hooks.useEntitiesWithAnomaliesCount.mockReturnValue(counted(signals.anomalies));
  hooks.useNewEntityCount.mockReturnValue(counted(signals.newEntity));
  hooks.useRiskMoversCount.mockReturnValue(counted(signals.riskMovers));
  hooks.useNewlyHighCriticalCount.mockReturnValue(counted(signals.newlyHighCritical));

  const delta = { delta: 1, isDeltaLoading: false, isHistoryMissing: false, reachesBack: true };
  hooks.useAlertBasedTilesDelta.mockReturnValue({
    severeAlertsDelta: 1,
    watchlistedDelta: 1,
    isDeltaLoading: false,
    isHistoryMissing: false,
    reachesBack: true,
  });
  hooks.useEntitiesWithAnomaliesDelta.mockReturnValue(delta);
  hooks.useNewEntityDelta.mockReturnValue(delta);
  hooks.useRiskMoversDelta.mockReturnValue(delta);
  hooks.useNewlyHighCriticalDelta.mockReturnValue(delta);

  const noTrend = { trend: undefined, isTrendLoading: false };
  hooks.useAlertBasedTilesSeries.mockReturnValue({
    alertsTrend: undefined,
    watchlistedTrend: undefined,
    isTrendLoading: false,
  });
  hooks.useEntitiesWithAnomaliesSeries.mockReturnValue(noTrend);
  hooks.useNewEntitySeries.mockReturnValue(noTrend);
  hooks.useRiskTilesSeries.mockReturnValue({
    riskMoversTrend: undefined,
    newlyHighCriticalTrend: undefined,
    isTrendLoading: false,
  });
};

// The Overview page reads the signals once and hands them to the section.
const SectionWithSignals = ({ timeRange }: { timeRange: TimeRange }) => {
  const spaceId = mockUseSpaceId();
  const { readAccess } = useEntityAnalyticsReadAccess();
  const { cards, signalsEntityIds } = useNeedsAttentionSignals({
    page: 'overview',
    spaceId: spaceId ?? 'default',
    timeRange,
    entityFilters: EMPTY_ENTITY_FILTERS,
    readAccess,
    skip: !spaceId,
    withTrends: false,
  });
  const isWaitingForAccess =
    !spaceId ||
    readAccess.alerts === undefined ||
    readAccess.anomalies === undefined ||
    readAccess.risk === undefined;

  return (
    <NeedsAttentionSection
      timeRange={timeRange}
      cards={cards}
      signalsEntityIds={signalsEntityIds}
      isWaitingForAccess={isWaitingForAccess}
    />
  );
};

const renderSection = (timeRange: TimeRange = '24h') =>
  render(
    <TestProviders>
      <SectionWithSignals timeRange={timeRange} />
    </TestProviders>
  );

const getRow = (title: string) => {
  const row = screen.getByText(title).closest('li');
  if (!row) throw new Error(`No row for ${title}`);
  return row;
};

describe('NeedsAttentionSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseSpaceId.mockReturnValue('default');
    mockAccess();
    mockCanOpenGraph = true;
    mockSignals();
  });

  it('shows each signal with its count and change, and how many different entities match one', () => {
    renderSection();

    const severe = getRow('Severely alerting');
    expect(within(severe).getByText('2')).toBeInTheDocument();
    expect(within(severe).getByText('↑ 1')).toBeInTheDocument();
    // A screen reader hears the signed change, not the arrow.
    expect(within(severe).getByText('Up 1 compared with the previous period')).toBeInTheDocument();
    expect(within(getRow('Newly high-risk')).getByText('1')).toBeInTheDocument();
    // a, b, c, d and e: the entities in more than one signal are counted once.
    expect(screen.getByText('5', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByText(/entities match a signal in the selected period/)).toBeInTheDocument();
  });

  it('runs no sparkline query, which the rows do not show', () => {
    renderSection();

    expect(hooks.useAlertBasedTilesSeries).toHaveBeenCalled();
    expect(hooks.useAlertBasedTilesSeries.mock.calls.every(([options]) => options.skip)).toBe(true);
    expect(hooks.useRiskTilesSeries.mock.calls.every(([options]) => options.skip)).toBe(true);
  });

  describe('opening All entities', () => {
    it('opens it filtered by the signal, with the time range carried over', () => {
      renderSection('7d');

      fireEvent.click(within(getRow('Newly high-risk')).getByRole('link'));

      expect(mockNavigate).toHaveBeenCalledTimes(1);
      const url = new URL(mockNavigate.mock.calls[0][0], 'http://localhost');
      expect(url.pathname).toBe(`/${SecurityPageName.entityAnalyticsHomePage}`);
      expect(url.searchParams.get('eaActiveTile')).toBe('newlyHighCritical');
      expect(url.searchParams.get('eaTimeRange')).toBe('7d');
    });

    it('opens it without a signal filter from Browse all entities', () => {
      renderSection('30d');

      fireEvent.click(screen.getByRole('link', { name: 'Browse all entities' }));

      const url = new URL(mockNavigate.mock.calls[0][0], 'http://localhost');
      expect(url.searchParams.get('eaActiveTile')).toBeNull();
      expect(url.searchParams.get('eaTimeRange')).toBe('30d');
    });

    it('does not open it for a signal with no entities, which has nothing to filter by', () => {
      renderSection();

      fireEvent.click(screen.getByText('Risk movers'));

      expect(mockNavigate).not.toHaveBeenCalled();
      expect(within(getRow('Risk movers')).getByText('0')).toBeInTheDocument();
      expect(within(getRow('Risk movers')).queryByRole('link')).toBeNull();
    });
  });

  describe('investigating a signal in the graph', () => {
    // The action only shows on hover, which jsdom can't do: it is found as hidden.
    const graphActionQuery = { name: 'Investigate in risk graph', hidden: true };
    const getGraphAction = (title: string) =>
      within(getRow(title)).getByRole('button', graphActionQuery);
    const queryGraphAction = (title: string) =>
      within(getRow(title)).queryByRole('button', graphActionQuery);

    it('opens one graph on the entities of the signal, scoped to the Overview time range', () => {
      renderSection('7d');

      fireEvent.click(getGraphAction('Severely alerting'));

      expect(mockOpenEntityGraphView).toHaveBeenCalledTimes(1);
      expect(mockOpenEntityGraphView).toHaveBeenCalledWith(
        expect.objectContaining({
          entityIds: ['a', 'b'],
          scopeId: getEntityAnalyticsOverviewScopeId('7d'),
          entryPoint: 'overview_needs_attention',
          mode: 'resolved',
        })
      );
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('opens the graph on the first entities only when the signal has more than the graph takes', () => {
      const ids = Array.from({ length: MAX_GRAPH_ENTITIES + 20 }, (_, index) => `entity-${index}`);
      mockSignals({ severe: signal(ids) });
      renderSection();

      fireEvent.click(getGraphAction('Severely alerting'));

      const [params] = mockOpenEntityGraphView.mock.calls[0];
      expect(params.entityIds).toEqual(ids.slice(0, MAX_GRAPH_ENTITIES));
    });

    it('offers no action on a signal with no entities', () => {
      renderSection();

      expect(queryGraphAction('Risk movers')).toBeNull();
      expect(queryGraphAction('Newly high-risk')).toBeInTheDocument();
    });

    it('offers no action when the graph is not available', () => {
      mockCanOpenGraph = false;
      renderSection();

      expect(screen.queryByRole('button', graphActionQuery)).toBeNull();
      expect(within(getRow('Severely alerting')).getByRole('link')).toBeInTheDocument();
    });
  });

  describe('signals whose change can not be shown', () => {
    it('says there is not enough history and keeps the count', () => {
      hooks.useNewEntityDelta.mockReturnValue({
        delta: undefined,
        isDeltaLoading: false,
        isHistoryMissing: true,
        reachesBack: false,
      });
      renderSection();

      const row = getRow('New & alerting');
      expect(within(row).getByText('Not enough history')).toBeInTheDocument();
      expect(within(row).getByText('1')).toBeInTheDocument();
      expect(within(getRow('Severely alerting')).queryByText('Not enough history')).toBeNull();
    });

    it('says the comparison is unavailable when it fails, and keeps the count', () => {
      hooks.useNewEntityDelta.mockReturnValue({
        delta: undefined,
        isDeltaLoading: false,
        isHistoryMissing: false,
        reachesBack: true,
        failure: 'delta',
      });
      renderSection();

      const row = getRow('New & alerting');
      expect(within(row).getByText('Comparison unavailable')).toBeInTheDocument();
      expect(within(row).getByText('1')).toBeInTheDocument();
    });
  });

  describe('gating', () => {
    const countHooks = () => ({
      alerts: hooks.useAlertBasedTiles,
      anomalies: hooks.useEntitiesWithAnomaliesCount,
      newEntity: hooks.useNewEntityCount,
      riskMovers: hooks.useRiskMoversCount,
      newlyHighCritical: hooks.useNewlyHighCriticalCount,
    });
    const isAlwaysSkipped = (hook: jest.Mock) =>
      hook.mock.calls.length > 0 && hook.mock.calls.every(([options]) => options.skip);

    it('runs no alerts, anomalies or risk query before their access is known', () => {
      mockAccess({ alerts: undefined, anomalies: undefined, risk: undefined });
      renderSection();

      const { alerts, anomalies, riskMovers, newlyHighCritical } = countHooks();
      [alerts, anomalies, riskMovers, newlyHighCritical].forEach((hook) =>
        expect(isAlwaysSkipped(hook)).toBe(true)
      );
    });

    it('runs no query before the space is known', () => {
      mockUseSpaceId.mockReturnValue(undefined);
      renderSection();

      Object.values(countHooks()).forEach((hook) => expect(isAlwaysSkipped(hook)).toBe(true));
      expect(screen.queryByText(/entities? match/)).toBeNull();
    });

    it.each([
      [
        'alerts',
        { alerts: false },
        'Requires read access to alerts',
        ['Severely alerting', 'Watchlisted & alerting'],
      ],
      [
        'risk',
        { risk: false },
        'Requires read access to risk scores',
        ['Newly high-risk', 'Risk movers'],
      ],
    ])(
      'says %s access is missing on exactly the signals that need it',
      (_, access, note, titles) => {
        mockAccess(access);
        renderSection();

        titles.forEach((title) => {
          const row = getRow(title);
          expect(within(row).getByText(note)).toBeInTheDocument();
          expect(within(row).getByText('N/A')).toBeInTheDocument();
        });
        expect(within(getRow('New & alerting')).queryByText(/Requires read access/)).toBeNull();
      }
    );
  });

  describe('signals that can not be counted', () => {
    it('says which access is missing on exactly those rows, and counts only the other signals', () => {
      mockAccess({ anomalies: false });
      mockSignals({ anomalies: signal([], new Error('skipped')) });
      renderSection();

      const row = getRow('Anomalous');
      // The note is an icon with a tooltip: in jsdom EUI's icon mock renders its label as text.
      // The description stays: the note says why there is no count, it does not replace it.
      expect(within(row).getByText('Flagged by at least one ML anomaly')).toBeInTheDocument();
      const missingAccess = within(row).getByText('Requires read access to ML anomalies');
      expect(missingAccess).toBeInTheDocument();
      expect(within(row).getByText('N/A')).toBeInTheDocument();
      expect(within(getRow('Severely alerting')).queryByText(/Requires read access/)).toBeNull();
      // The anomalous entity d can't be counted; a, b, c and e still are.
      expect(screen.getByText('4', { selector: 'strong' })).toBeInTheDocument();

      fireEvent.click(missingAccess);
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('says there is no data for a signal that settles without a count or a reason, and counts the others', () => {
      // For example the entity index can't be resolved: the query never runs and nothing fails.
      hooks.useNewEntityCount.mockReturnValue({
        count: 0,
        entityIds: [],
        hasCount: false,
        isLoading: false,
        isCountPending: false,
        isTimedOut: false,
      });
      renderSection();

      const row = getRow('New & alerting');
      expect(within(row).getByText('No data available')).toBeInTheDocument();
      expect(within(row).getByText('N/A')).toBeInTheDocument();
      expect(screen.getByText('5', { selector: 'strong' })).toBeInTheDocument();
    });

    it('keeps the other signals when one fails to load', () => {
      mockSignals({ newEntity: signal([], new Error('boom')) });
      renderSection();

      expect(within(getRow('New & alerting')).getByText("Couldn't load data")).toBeInTheDocument();
      expect(within(getRow('Severely alerting')).getByText('2')).toBeInTheDocument();
    });

    it('does not claim a count when no signal could be counted', () => {
      mockAccess({ alerts: false, anomalies: false, risk: false });
      mockSignals({
        severe: signal([], new Error('x')),
        watchlisted: signal([], new Error('x')),
        anomalies: signal([], new Error('x')),
        newEntity: signal([], new Error('x')),
        riskMovers: signal([], new Error('x')),
        newlyHighCritical: signal([], new Error('x')),
      });
      renderSection();

      expect(screen.getByText('No signal could be counted')).toBeInTheDocument();
    });
  });

  it('waits, rather than calling signals unavailable, while an access check is still loading', () => {
    mockAccess({ anomalies: undefined });
    hooks.useNewEntityCount.mockReturnValue({
      count: 0,
      entityIds: [],
      hasCount: false,
      isLoading: false,
      isCountPending: false,
      isTimedOut: false,
    });
    renderSection();

    expect(screen.queryByText('N/A')).toBeNull();
    expect(screen.queryByText('No data available')).toBeNull();
    expect(screen.queryByText(/entities? match/)).toBeNull();
  });
});
