/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { TestProviders } from '../../../../common/mock';
import { useUserPrivileges } from '../../../../common/components/user_privileges';
import { FLYOUT_ORIGIN } from '../../../../common/lib/telemetry';
import type { TimeRange } from '../../../../../common/entity_analytics/home/constants';
import { getEntityAnalyticsOverviewScopeId } from '../../../common/scope_time_ranges';
import { useGetWatchlists } from '../../../api/hooks/use_get_watchlists';
import type { ReadAccess, Row } from '../../home/entities_grid';
import {
  CRITICALITY_FIELD,
  ENTITY_ID_FIELD,
  ENTITY_TYPE_FIELD,
  RISK_SCORE_NORM_FIELD,
  WATCHLISTS_FIELD,
} from '../../home/entities_grid/common';
import { useEntityGridData } from '../../home/entities_grid/hooks/use_entity_grid_data';
import { ALERT_COUNT_FIELD } from '../../home/entities_grid/queries/alerts';
import { RISK_SCORE_CHANGE_FIELD } from '../../home/entities_grid/queries/risk_score_change';
import { RiskiestEntitiesSection } from './riskiest_entities_section';

const mockOpenEntityFlyout = jest.fn();
const mockOpenEntityDetailsAsChild = jest.fn();
const mockOpenEntityGraphView = jest.fn();
let mockCanOpenGraph = true;
const mockInvestigateInTimeline = jest.fn();

jest.mock('../../home/entities_grid/hooks/use_entity_grid_data');
jest.mock('../../../api/hooks/use_get_watchlists');
jest.mock('../../../../common/components/user_privileges');
jest.mock('../../../../flyout_v2/use_flyout_api', () => ({
  useFlyoutApi: () => ({
    openEntityFlyout: mockOpenEntityFlyout,
    openEntityDetailsAsChild: mockOpenEntityDetailsAsChild,
    openEntityGraphView: mockOpenEntityGraphView,
  }),
}));
jest.mock('../use_can_open_overview_graph', () => ({
  useCanOpenOverviewGraph: () => mockCanOpenGraph,
}));
jest.mock('../../../../common/hooks/timeline/use_investigate_in_timeline', () => ({
  useInvestigateInTimeline: () => ({ investigateInTimeline: mockInvestigateInTimeline }),
}));
jest.mock('@kbn/entity-store/public', () => ({
  ...jest.requireActual('@kbn/entity-store/public'),
  useEntityStoreEuidApi: () => ({
    euid: { kql: { getEuidFilterBasedOnDocument: () => 'host.name: "host-1"' } },
    getBuiltInEntityDefinition: () => ({}),
  }),
}));

const mockUseEntityGridData = useEntityGridData as jest.Mock;
const mockUseGetWatchlists = useGetWatchlists as jest.Mock;
const mockUseUserPrivileges = useUserPrivileges as jest.Mock;

const row = (overrides: Row = {}): Row => ({
  [ENTITY_ID_FIELD]: 'host:host-1',
  'entity.name': 'host-1',
  [ENTITY_TYPE_FIELD]: 'host',
  [RISK_SCORE_NORM_FIELD]: 91.5,
  ...overrides,
});

const mockGridData = ({
  rows = [],
  total = rows.length,
  isCountPending = false,
}: {
  rows?: Row[];
  /** `null` is a count that is not available, which is not the same as 0. */
  total?: number | null;
  isCountPending?: boolean;
} = {}) =>
  mockUseEntityGridData.mockReturnValue({
    rows,
    total: total ?? undefined,
    isFetching: false,
    loadState: {
      isRowsPending: false,
      isCountPending,
      isEnrichPending: false,
      hasError: false,
    },
  });

let readAccess: ReadAccess;

const setAccess = (access: ReadAccess = {}) => {
  readAccess = { alerts: true, anomalies: true, risk: true, cases: true, ...access };
};

const renderSection = (timeRange: TimeRange = '7d') =>
  render(
    <TestProviders>
      <RiskiestEntitiesSection timeRange={timeRange} readAccess={readAccess} />
    </TestProviders>
  );

// Opening an entity is an action, not a navigation: the name is a button.
const getEntityButton = (name: string) => screen.getByRole('button', { name });

const getRow = (name: string) => {
  const listItem = getEntityButton(name).closest('li');
  if (!listItem) throw new Error(`No row for ${name}`);
  return listItem;
};

describe('RiskiestEntitiesSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCanOpenGraph = true;
    setAccess();
    mockUseUserPrivileges.mockReturnValue({ timelinePrivileges: { read: true } });
    mockUseGetWatchlists.mockReturnValue({
      data: [
        { id: 'wl-1', name: 'Finance' },
        { id: 'wl-2', name: 'Legal' },
      ],
    });
    mockGridData();
  });

  it('lists each entity with its risk score, its change and what makes it stand out', () => {
    mockGridData({
      total: 12,
      rows: [
        row({
          [RISK_SCORE_CHANGE_FIELD]: 3.5,
          [ALERT_COUNT_FIELD]: 4,
          [WATCHLISTS_FIELD]: ['wl-1'],
          [CRITICALITY_FIELD]: 'extreme_impact',
        }),
      ],
    });
    renderSection();

    const entity = getRow('host-1');
    expect(within(entity).getByText('host-1')).toBeInTheDocument();
    expect(within(entity).getByText('91.50')).toBeInTheDocument();
    expect(within(entity).getByText(/\+3\.50/)).toBeInTheDocument();
    // Each fact on its own, in this order; the whole line is the hover title.
    expect(within(entity).getByTitle('4 alerts · Finance · Extreme Impact')).toBeInTheDocument();
    expect(within(entity).getByText('4 alerts')).toBeInTheDocument();
    expect(within(entity).getByText('Finance')).toBeInTheDocument();
    expect(within(entity).getByText('Extreme Impact')).toBeInTheDocument();
    // The count is of all the entities, not only the few shown.
    expect(screen.getByText('12', { selector: 'strong' })).toBeInTheDocument();
  });

  describe('the risk score change', () => {
    it('shows an unchanged score as stable, and leaves the slot empty when there is no history', () => {
      mockGridData({
        rows: [
          row({ [RISK_SCORE_CHANGE_FIELD]: 0 }),
          row({
            [ENTITY_ID_FIELD]: 'user:user-1',
            'entity.name': 'user-1',
            [ENTITY_TYPE_FIELD]: 'user',
            [RISK_SCORE_CHANGE_FIELD]: null,
          }),
        ],
      });
      renderSection();

      expect(within(getRow('host-1')).getByText('0.00 =')).toBeInTheDocument();
      expect(within(getRow('user-1')).queryByText(/0\.00|—/)).not.toBeInTheDocument();
    });
  });

  describe('what an entity stands out for', () => {
    it('leaves out what is not notable and says what the entity is when nothing is', () => {
      mockGridData({
        rows: [
          row({ [ALERT_COUNT_FIELD]: 0, [CRITICALITY_FIELD]: 'medium_impact' }),
          row({
            [ENTITY_ID_FIELD]: 'user:user-1',
            'entity.name': 'user-1',
            [ENTITY_TYPE_FIELD]: 'user',
            [ALERT_COUNT_FIELD]: 1,
          }),
        ],
      });
      renderSection();

      expect(within(getRow('host-1')).getByText('Host')).toBeInTheDocument();
      expect(within(getRow('user-1')).getByText('1 alert')).toBeInTheDocument();
    });

    it('names the first watchlist and lists the others in a tooltip', async () => {
      mockGridData({ rows: [row({ [WATCHLISTS_FIELD]: ['wl-1', 'wl-2'] })] });
      renderSection();

      const entity = getRow('host-1');
      expect(within(entity).getByText('Finance')).toBeInTheDocument();
      expect(within(entity).queryByText('Legal')).toBeNull();

      fireEvent.mouseOver(within(entity).getByText('+1'));

      expect(await screen.findByText('Additional watchlists')).toBeInTheDocument();
      expect(screen.getByText('Legal')).toBeInTheDocument();
    });

    it('does not name a watchlist that no longer exists', () => {
      mockGridData({ rows: [row({ [WATCHLISTS_FIELD]: ['deleted-watchlist'] })] });
      renderSection();

      expect(within(getRow('host-1')).getByText('Host')).toBeInTheDocument();
    });
  });

  describe('opening an entity', () => {
    it('opens its flyout, scoped to the Overview and the selected time range', () => {
      mockGridData({ rows: [row()] });
      renderSection('30d');

      fireEvent.click(getEntityButton('host-1'));

      expect(mockOpenEntityFlyout).toHaveBeenCalledTimes(1);
      expect(mockOpenEntityFlyout).toHaveBeenCalledWith(
        expect.objectContaining({
          entityId: 'host:host-1',
          entityName: 'host-1',
          engineType: 'host',
          scopeId: getEntityAnalyticsOverviewScopeId('30d'),
          origin: FLYOUT_ORIGIN.ENTITY_ANALYTICS_OVERVIEW,
          mode: 'resolved',
        })
      );
    });

    it('investigates it in timeline without opening the flyout', () => {
      mockGridData({ rows: [row()] });
      renderSection();

      // The action only shows on hover, which jsdom can't do: it is found as hidden.
      fireEvent.click(
        screen.getByRole('button', { name: 'Investigate host-1 in timeline', hidden: true })
      );

      expect(mockInvestigateInTimeline).toHaveBeenCalledWith({
        query: { query: 'host.name: "host-1"', language: 'kuery' },
      });
      expect(mockOpenEntityFlyout).not.toHaveBeenCalled();
    });

    it('offers no timeline action to a user who cannot read timelines', () => {
      mockUseUserPrivileges.mockReturnValue({ timelinePrivileges: { read: false } });
      mockGridData({ rows: [row()] });
      renderSection();

      expect(screen.queryByRole('button', { name: /in timeline/, hidden: true })).toBeNull();
      expect(getEntityButton('host-1')).toBeInTheDocument();
    });
  });

  describe('opening the entities in the graph', () => {
    const twoEntities = () =>
      mockGridData({
        rows: [
          row(),
          row({
            [ENTITY_ID_FIELD]: 'user:user-1',
            'entity.name': 'user-1',
            [ENTITY_TYPE_FIELD]: 'user',
          }),
        ],
      });

    it('opens one graph on all the entities shown, scoped to the Overview time range', () => {
      twoEntities();
      renderSection('24h');

      fireEvent.click(screen.getByRole('button', { name: 'Investigate in risk graph' }));

      expect(mockOpenEntityGraphView).toHaveBeenCalledTimes(1);
      expect(mockOpenEntityGraphView).toHaveBeenCalledWith(
        expect.objectContaining({
          entityIds: ['host:host-1', 'user:user-1'],
          scopeId: getEntityAnalyticsOverviewScopeId('24h'),
          entryPoint: 'overview_riskiest_entities',
          mode: 'resolved',
        })
      );
    });

    it('opens the graph on just the entity of a row, without opening its flyout', () => {
      twoEntities();
      renderSection();

      // The action only shows on hover, which jsdom can't do: it is found as hidden.
      fireEvent.click(
        screen.getByRole('button', { name: 'Investigate user-1 in risk graph', hidden: true })
      );

      expect(mockOpenEntityGraphView).toHaveBeenCalledTimes(1);
      const [params] = mockOpenEntityGraphView.mock.calls[0];
      expect(params).toEqual(
        expect.objectContaining({
          entityIds: ['user:user-1'],
          label: 'user-1',
          mode: 'resolved',
          flyoutType: 'user',
        })
      );
      expect(mockOpenEntityDetailsAsChild).not.toHaveBeenCalled();

      // The header of that graph links back to the entity.
      params.onShowOriginatingEntity();
      expect(mockOpenEntityDetailsAsChild).toHaveBeenCalledWith(
        expect.objectContaining({
          entityId: 'user:user-1',
          entityName: 'user-1',
          engineType: 'user',
          scopeId: getEntityAnalyticsOverviewScopeId('7d'),
          origin: FLYOUT_ORIGIN.TOOL_HEADER_TITLE,
          mode: 'resolved',
        })
      );
    });

    it('opens the flyout of an entity clicked in the graph', () => {
      mockGridData({ rows: [row()] });
      renderSection('7d');
      fireEvent.click(screen.getByRole('button', { name: 'Investigate in risk graph' }));

      mockOpenEntityGraphView.mock.calls[0][0].onShowEntity({
        engineType: 'user',
        entityId: 'user:user-9',
        entityName: 'user-9',
        mode: 'resolved',
      });

      expect(mockOpenEntityDetailsAsChild).toHaveBeenCalledWith(
        expect.objectContaining({
          entityId: 'user:user-9',
          scopeId: getEntityAnalyticsOverviewScopeId('7d'),
          origin: FLYOUT_ORIGIN.GRAPH_NODE,
          mode: 'resolved',
        })
      );
    });

    it('offers no graph action when the graph is not available', () => {
      mockCanOpenGraph = false;
      twoEntities();
      renderSection();

      expect(screen.queryByRole('button', { name: /risk graph/, hidden: true })).toBeNull();
      expect(getEntityButton('host-1')).toBeInTheDocument();
    });

    it('offers no header action when there are no entities', () => {
      mockGridData({ rows: [] });
      renderSection();

      expect(screen.queryByRole('button', { name: 'Investigate in risk graph' })).toBeNull();
    });
  });

  describe('data the user cannot read', () => {
    it('does not query nor show the risk change without risk access', () => {
      setAccess({ risk: false });
      mockGridData({ rows: [row({ [RISK_SCORE_CHANGE_FIELD]: 3.5 })] });
      renderSection();

      expect(mockUseEntityGridData.mock.calls[0][0].columnIds).not.toContain(
        RISK_SCORE_CHANGE_FIELD
      );
      expect(screen.queryByText(/\+3\.50/)).toBeNull();
    });

    it('does not query nor claim alerts without alert access', () => {
      setAccess({ alerts: false });
      mockGridData({ rows: [row({ [ALERT_COUNT_FIELD]: 4 })] });
      renderSection();

      expect(mockUseEntityGridData.mock.calls[0][0].columnIds).not.toContain(ALERT_COUNT_FIELD);
      expect(screen.queryByText(/alert/)).toBeNull();
      expect(within(getRow('host-1')).getByText('Host')).toBeInTheDocument();
    });
  });

  describe('the count of entities', () => {
    it('keeps the entities when only the count fails, and does not show it as 0', () => {
      mockGridData({ rows: [row()], total: null });
      renderSection();

      expect(screen.getByText("Couldn't load the entity count")).toBeInTheDocument();
      expect(getEntityButton('host-1')).toBeInTheDocument();
      expect(screen.queryByText('0', { selector: 'strong' })).toBeNull();
    });

    it('says nothing about the count while it is loading', () => {
      mockGridData({ rows: [row()], total: null, isCountPending: true });
      renderSection();

      expect(screen.queryByText("Couldn't load the entity count")).toBeNull();
      expect(screen.queryByText(/critical or high risk/)).toBeNull();
    });
  });
});
