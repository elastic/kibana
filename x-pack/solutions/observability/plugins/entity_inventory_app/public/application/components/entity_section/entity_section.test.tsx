/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { createMemoryHistory } from 'history';
import type {
  CombinedAlertCounts,
  InventoryType,
  ListResponse,
} from '@kbn/entity-inventory-plugin/common';
import type { EntityInventoryApiClient } from '../../../inventory_api/client';
import {
  HOST_TYPE_FIXTURE,
  K8S_DEPLOYMENT_TYPE_FIXTURE,
} from '../../../__fixtures__/inventory_data';
import { installIntersectionObserverMock } from '../../../__fixtures__/intersection_observer_mock';
import type { IntersectionObserverMockControls } from '../../../__fixtures__/intersection_observer_mock';
import {
  buildScenarioListResponse,
  createScenarioEntityInventoryApiClient,
} from '../../../__fixtures__/inventory_scenarios';
import type {
  AlertCountsScenario,
  FixtureScenario,
} from '../../../__fixtures__/inventory_scenarios';
import { createAppServicesMock, MockEntityInventoryProvider } from '../../../mocks';
import { EntityTablePreferencesProvider } from '../../context/entity_table_preferences_context';
import { ALERT_COUNT_COLUMN_ID } from '../../utils/alert_counts';
import { getActiveAlertsBadgeLabel } from '../entity_table/translations';
import { EntitySection } from './entity_section';
import { ENTITIES_WITH_ALERTS_COUNT_LABEL, getEntityCountValue } from './translations';

// EuiDataGrid's render cost is largely fixed and can exceed the default 5s budget under parallel CI load.
jest.setTimeout(30_000);

const renderSection = ({
  scenario,
  alertCounts,
  onTruncatedChange,
  onMissingAlertCountsChange = jest.fn(),
  entityType = HOST_TYPE_FIXTURE,
  getEntityDetails,
  getEntities: getEntitiesOverride,
}: {
  scenario: FixtureScenario;
  alertCounts?: AlertCountsScenario;
  onTruncatedChange: (truncated: boolean) => void;
  onMissingAlertCountsChange?: (sectionId: string, isMissing: boolean) => void;
  entityType?: InventoryType;
  getEntityDetails?: EntityInventoryApiClient['getEntityDetails'];
  getEntities?: EntityInventoryApiClient['getEntities'];
}) => {
  const scenarioClient = createScenarioEntityInventoryApiClient({ scenario, alertCounts });
  const inventoryApi = {
    ...scenarioClient,
    ...(getEntityDetails && { getEntityDetails }),
    ...(getEntitiesOverride && { getEntities: getEntitiesOverride }),
  };
  // Installed before `render` so a request made on mount is counted, and calls through.
  const getEntities = jest.spyOn(inventoryApi, 'getEntities');
  const history = createMemoryHistory();
  const section = (
    <I18nProvider>
      <EuiProvider>
        <EntityTablePreferencesProvider>
          <MockEntityInventoryProvider
            entityCategory="hosts"
            services={createAppServicesMock({ inventoryApi })}
            history={history}
          >
            <EntitySection
              entityType={entityType}
              onTruncatedChange={onTruncatedChange}
              onMissingAlertCountsChange={onMissingAlertCountsChange}
            />
          </MockEntityInventoryProvider>
        </EntityTablePreferencesProvider>
      </EuiProvider>
    </I18nProvider>
  );
  const { rerender, unmount } = render(section);
  return { rerenderSection: () => rerender(section), unmount, getEntities };
};

describe('EntitySection', () => {
  describe('source problems of the metric trends', () => {
    it('lists a failed details query in the section-header warning tooltip when the list has no problems', async () => {
      const fixtureClient = createScenarioEntityInventoryApiClient();
      const getEntityDetails: EntityInventoryApiClient['getEntityDetails'] = async (
        type,
        request,
        options
      ) => ({
        ...(await fixtureClient.getEntityDetails(type, request, options)),
        queries: [
          {
            indexPattern: 'metrics-kubernetes.state_deployment-*',
            engine: 'TS',
            esql: 'TS metrics-kubernetes.state_deployment-*',
            params: [],
            rowCount: 0,
            took: null,
            documentsFound: null,
            valuesLoaded: null,
            rowsEmitted: null,
            cpuNanos: null,
            driverNanos: null,
            bytesRead: null,
            shards: null,
            isPartial: null,
            error: { kind: 'failed', status: 500, reason: 'circuit_breaking_exception' },
          },
        ],
      });
      renderSection({
        scenario: 'normal',
        onTruncatedChange: jest.fn(),
        entityType: K8S_DEPLOYMENT_TYPE_FIXTURE,
        getEntityDetails,
      });

      const section = await screen.findByTestId('entityInventoryTypeSection');
      expect(await within(section).findByTestId('entityInventoryTable')).toBeInTheDocument();
      fireEvent.mouseOver(
        await within(section).findByTestId('entityInventoryListWarningsIndicator')
      );
      const tooltip = await screen.findByRole('tooltip');

      expect(
        within(tooltip)
          .getAllByRole('listitem')
          .map(({ textContent }) => textContent)
      ).toEqual(['metrics-kubernetes.state_deployment-* (500): circuit_breaking_exception']);
    });
  });

  describe('alert counts', () => {
    const counts = (byEntityId: Record<string, number>): CombinedAlertCounts => ({
      byEntityId,
      inMaintenanceByEntityId: {},
      errors: [],
    });

    const getHostList = (): ListResponse => {
      const list = buildScenarioListResponse('host', 'normal');
      if (!list) {
        throw new Error('Missing host fixture');
      }
      return list;
    };

    const renderWithCounts = (
      list: ListResponse,
      alertCounts: CombinedAlertCounts,
      alertCountsBySystem?: ListResponse['alertCountsBySystem']
    ) =>
      renderSection({
        scenario: 'normal',
        onTruncatedChange: jest.fn(),
        getEntities: async () => ({ ...list, alertCounts, alertCountsBySystem }),
      });

    const getCell = (rowIndex: number, columnId: string) =>
      document.querySelector(
        `[data-gridcell-row-index="${rowIndex}"][data-gridcell-column-id="${columnId}"]`
      );

    const list = getHostList();
    const [first, second] = [list.rows[5], list.rows[7]];
    const [firstId, secondId] = [String(first['entity.id']), String(second['entity.id'])];

    it('shows the one alert count of the response, whatever the errors of each alert system', async () => {
      renderWithCounts(list, counts({ [firstId]: 5, [secondId]: 4 }), {
        classic: { query: null, errors: [] },
        v2: {
          query: null,
          errors: [{ indexPattern: '.rule-events', kind: 'failed', status: 500, reason: 'failed' }],
        },
      });

      expect(await screen.findByTestId('entityInventoryTable')).toBeInTheDocument();
      expect(getCell(0, ALERT_COUNT_COLUMN_ID)).toHaveTextContent(getActiveAlertsBadgeLabel(5));
      expect(getCell(0, 'host.name')).toHaveTextContent(String(first['host.name']));
      expect(getCell(1, ALERT_COUNT_COLUMN_ID)).toHaveTextContent(getActiveAlertsBadgeLabel(4));
      expect(getCell(1, 'host.name')).toHaveTextContent(String(second['host.name']));
    });

    it('shows the alert counts of each entity, and sorts by them', async () => {
      renderWithCounts(list, counts({ [firstId]: 2, [secondId]: 4 }));

      expect(await screen.findByTestId('entityInventoryTable')).toBeInTheDocument();
      expect(getCell(0, ALERT_COUNT_COLUMN_ID)).toHaveTextContent(getActiveAlertsBadgeLabel(4));
      expect(getCell(0, 'host.name')).toHaveTextContent(String(second['host.name']));
      expect(getCell(1, ALERT_COUNT_COLUMN_ID)).toHaveTextContent(getActiveAlertsBadgeLabel(2));
      expect(getCell(1, 'host.name')).toHaveTextContent(String(first['host.name']));
      expect(getCell(2, ALERT_COUNT_COLUMN_ID)).toHaveTextContent(getActiveAlertsBadgeLabel(0));
    });

    describe('entities with alerts count in the header', () => {
      const countError = (kind: 'partial' | 'failed') => ({
        indexPattern: '.alerts-*',
        kind,
        status: null,
        reason: kind,
      });

      const findAlertCountBadge = () => screen.findByTestId('entityInventoryTypeSectionAlertCount');

      it('counts the listed entities that have at least one active alert', async () => {
        renderWithCounts(list, counts({ [firstId]: 5, [secondId]: 0, 'host:not-listed': 2 }));

        expect(await findAlertCountBadge()).toHaveTextContent(
          getEntityCountValue({ count: 1, truncated: false })
        );
        expect(screen.getByText(ENTITIES_WITH_ALERTS_COUNT_LABEL)).toBeInTheDocument();
      });

      it('shows the count in a danger badge when an entity has alerts', async () => {
        renderWithCounts(list, counts({ [firstId]: 2 }));
        expect((await findAlertCountBadge()).className).toContain('euiBadge-danger');
      });

      it('shows a hollow badge when no listed entity has an alert', async () => {
        renderWithCounts(list, counts({ [firstId]: 0, [secondId]: 0 }));
        expect((await findAlertCountBadge()).className).toContain('euiBadge-hollow');
      });

      it('separates the entity count from the count with alerts', async () => {
        renderWithCounts(list, counts({ [firstId]: 1 }));
        await findAlertCountBadge();

        expect(screen.getByTestId('entityInventoryTypeSectionCountDivider')).toBeInTheDocument();
      });

      it('shows no divider when the count with alerts is left out', async () => {
        renderWithCounts(list, { ...counts({ [firstId]: 1 }), errors: [countError('failed')] });
        await screen.findByTestId('entityInventoryTypeSectionCount');

        expect(
          screen.queryByTestId('entityInventoryTypeSectionCountDivider')
        ).not.toBeInTheDocument();
      });

      it('marks the count as a lower bound when the list is truncated', async () => {
        renderWithCounts({ ...list, truncated: true }, counts({ [firstId]: 1, [secondId]: 3 }));

        expect(await findAlertCountBadge()).toHaveTextContent(
          getEntityCountValue({ count: 2, truncated: true })
        );
      });

      it('marks the count as a lower bound when the alert counts may be incomplete', async () => {
        renderWithCounts(list, {
          ...counts({ [firstId]: 1 }),
          errors: [countError('partial')],
        });

        expect(await findAlertCountBadge()).toHaveTextContent(
          getEntityCountValue({ count: 1, truncated: true })
        );
      });

      it('shows no count when the alert counts failed', async () => {
        renderWithCounts(list, { ...counts({ [firstId]: 1 }), errors: [countError('failed')] });

        expect(await screen.findByTestId('entityInventoryTypeSectionCount')).toBeInTheDocument();
        expect(
          screen.queryByTestId('entityInventoryTypeSectionAlertCount')
        ).not.toBeInTheDocument();
        expect(screen.queryByText(ENTITIES_WITH_ALERTS_COUNT_LABEL)).not.toBeInTheDocument();
      });

      it('shows no count when the response has no alert counts', async () => {
        renderSection({
          scenario: 'normal',
          onTruncatedChange: jest.fn(),
          getEntities: async () => ({ ...list, alertCounts: undefined }),
        });

        expect(await screen.findByTestId('entityInventoryTypeSectionCount')).toBeInTheDocument();
        expect(
          screen.queryByTestId('entityInventoryTypeSectionAlertCount')
        ).not.toBeInTheDocument();
        expect(screen.queryByText(ENTITIES_WITH_ALERTS_COUNT_LABEL)).not.toBeInTheDocument();
      });
    });
  });

  describe('missing alert counts reporting', () => {
    it('reports its missing alert counts once, and not again on every render of the page', async () => {
      const onMissingAlertCountsChange = jest.fn();
      const { rerenderSection } = renderSection({
        scenario: 'normal',
        alertCounts: 'v2Failed',
        onTruncatedChange: jest.fn(),
        onMissingAlertCountsChange,
      });

      await waitFor(() => expect(onMissingAlertCountsChange).toHaveBeenCalledWith('host', true));
      rerenderSection();

      expect(onMissingAlertCountsChange).toHaveBeenCalledTimes(1);
    });

    it('takes its missing alert counts back when the section leaves the page', async () => {
      const onMissingAlertCountsChange = jest.fn();
      const { unmount } = renderSection({
        scenario: 'normal',
        alertCounts: 'v2Failed',
        onTruncatedChange: jest.fn(),
        onMissingAlertCountsChange,
      });
      await waitFor(() => expect(onMissingAlertCountsChange).toHaveBeenCalledWith('host', true));

      unmount();

      expect(onMissingAlertCountsChange).toHaveBeenLastCalledWith('host', false);
    });

    it('reports missing alert counts when the classic counts failed', async () => {
      const onMissingAlertCountsChange = jest.fn();
      renderSection({
        scenario: 'normal',
        alertCounts: 'classicFailed',
        onTruncatedChange: jest.fn(),
        onMissingAlertCountsChange,
      });

      await waitFor(() => expect(onMissingAlertCountsChange).toHaveBeenCalledWith('host', true));
    });

    it.each(['classicOnly', 'bothSystems'] as const)(
      'reports nothing when the alert counts are %s',
      async (alertCounts) => {
        const onMissingAlertCountsChange = jest.fn();
        renderSection({
          scenario: 'normal',
          alertCounts,
          onTruncatedChange: jest.fn(),
          onMissingAlertCountsChange,
        });

        expect(await screen.findByTestId('entityInventoryTable')).toBeInTheDocument();
        expect(onMissingAlertCountsChange).not.toHaveBeenCalled();
      }
    );
  });

  describe('truncation reporting', () => {
    it('reports the truncated list once, and not again on every render of the page', async () => {
      const onTruncatedChange = jest.fn();
      const { rerenderSection } = renderSection({
        scenario: 'truncated',
        onTruncatedChange,
      });

      await waitFor(() => expect(onTruncatedChange).toHaveBeenLastCalledWith(true));
      const callsWhenSettled = onTruncatedChange.mock.calls.length;

      // The page re-renders whenever another section reports its own truncation. This one has
      // nothing new to say, so it must stay quiet: a report per render is the loop, because every
      // report sets state on the page that renders this section.
      rerenderSection();
      rerenderSection();

      expect(onTruncatedChange).toHaveBeenCalledTimes(callsWhenSettled);
      expect(onTruncatedChange).toHaveBeenLastCalledWith(true);
    });

    it('takes its truncation back when the section leaves the page', async () => {
      const onTruncatedChange = jest.fn();
      const { unmount } = renderSection({ scenario: 'truncated', onTruncatedChange });

      await waitFor(() => expect(onTruncatedChange).toHaveBeenLastCalledWith(true));

      unmount();

      expect(onTruncatedChange).toHaveBeenLastCalledWith(false);
    });

    it('reports no truncation for a list that came back whole', async () => {
      const onTruncatedChange = jest.fn();
      renderSection({ scenario: 'normal', onTruncatedChange });

      expect(await screen.findByTestId('entityInventoryTable')).toBeInTheDocument();
      expect(onTruncatedChange).not.toHaveBeenCalled();
    });
  });
  describe('loading when near the viewport', () => {
    let observer: IntersectionObserverMockControls;

    beforeEach(() => {
      observer = installIntersectionObserverMock();
    });

    afterEach(() => {
      observer.restore();
    });

    it('does not request its list, and shows the skeleton with no count, until it is near the viewport', async () => {
      const { getEntities } = renderSection({ scenario: 'normal', onTruncatedChange: jest.fn() });

      expect(getEntities).not.toHaveBeenCalled();
      expect(await screen.findByTestId('entityInventoryTableSkeleton')).toBeInTheDocument();
      expect(screen.queryByTestId('entityInventoryTypeSectionCount')).not.toBeInTheDocument();
      expect(screen.queryByTestId('entityInventoryTypeSectionAlertCount')).not.toBeInTheDocument();
      expect(getEntities).not.toHaveBeenCalled();
    });

    it('requests its list once when it comes near the viewport, and shows the count', async () => {
      const { getEntities } = renderSection({ scenario: 'normal', onTruncatedChange: jest.fn() });
      expect(getEntities).not.toHaveBeenCalled();

      act(() => observer.setIntersecting(screen.getByTestId('entityInventoryTypeSection'), true));

      expect(await screen.findByTestId('entityInventoryTable')).toBeInTheDocument();
      expect(screen.getByTestId('entityInventoryTypeSectionCount')).toBeInTheDocument();
      expect(screen.getByTestId('entityInventoryTypeSectionAlertCount')).toBeInTheDocument();
      expect(getEntities).toHaveBeenCalledTimes(1);
    });

    it('keeps its list, without another request, when it scrolls out of range and back', async () => {
      const { getEntities } = renderSection({ scenario: 'normal', onTruncatedChange: jest.fn() });
      expect(getEntities).not.toHaveBeenCalled();
      const section = screen.getByTestId('entityInventoryTypeSection');
      act(() => observer.setIntersecting(section, true));
      expect(await screen.findByTestId('entityInventoryTable')).toBeInTheDocument();

      act(() => observer.setIntersecting(section, false));
      act(() => observer.setIntersecting(section, true));

      expect(screen.getByTestId('entityInventoryTable')).toBeInTheDocument();
      expect(getEntities).toHaveBeenCalledTimes(1);
    });

    it('reports no truncation while it has not loaded, and reports it once it has', async () => {
      const onTruncatedChange = jest.fn();
      const { getEntities } = renderSection({ scenario: 'truncated', onTruncatedChange });

      // No request was made, so there is nothing that could report truncation yet.
      expect(getEntities).not.toHaveBeenCalled();
      expect(onTruncatedChange).not.toHaveBeenCalled();

      act(() => observer.setIntersecting(screen.getByTestId('entityInventoryTypeSection'), true));

      await waitFor(() => expect(onTruncatedChange).toHaveBeenLastCalledWith(true));
      expect(getEntities).toHaveBeenCalledTimes(1);
    });
  });
});
