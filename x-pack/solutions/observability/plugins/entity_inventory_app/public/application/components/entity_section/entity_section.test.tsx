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
import type { InventoryType } from '@kbn/entity-inventory-plugin/common';
import type { EntityInventoryApiClient } from '../../../inventory_api/client';
import {
  HOST_TYPE_FIXTURE,
  K8S_DEPLOYMENT_TYPE_FIXTURE,
} from '../../../__fixtures__/inventory_data';
import { installIntersectionObserverMock } from '../../../__fixtures__/intersection_observer_mock';
import type { IntersectionObserverMockControls } from '../../../__fixtures__/intersection_observer_mock';
import { createScenarioEntityInventoryApiClient } from '../../../__fixtures__/inventory_scenarios';
import type { FixtureScenario } from '../../../__fixtures__/inventory_scenarios';
import { createAppServicesMock, MockEntityInventoryProvider } from '../../../mocks';
import { EntityTablePreferencesProvider } from '../../context/entity_table_preferences_context';
import { EntitySection } from './entity_section';

// EuiDataGrid's render cost is largely fixed and can exceed the default 5s budget under parallel CI load.
jest.setTimeout(30_000);

const renderSection = ({
  scenario,
  onTruncatedChange,
  entityType = HOST_TYPE_FIXTURE,
  getEntityDetails,
}: {
  scenario: FixtureScenario;
  onTruncatedChange: (truncated: boolean) => void;
  entityType?: InventoryType;
  getEntityDetails?: EntityInventoryApiClient['getEntityDetails'];
}) => {
  const scenarioClient = createScenarioEntityInventoryApiClient({ scenario });
  const inventoryApi = getEntityDetails ? { ...scenarioClient, getEntityDetails } : scenarioClient;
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
            <EntitySection entityType={entityType} onTruncatedChange={onTruncatedChange} />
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
      expect(getEntities).not.toHaveBeenCalled();
    });

    it('requests its list once when it comes near the viewport, and shows the count', async () => {
      const { getEntities } = renderSection({ scenario: 'normal', onTruncatedChange: jest.fn() });
      expect(getEntities).not.toHaveBeenCalled();

      act(() => observer.setIntersecting(screen.getByTestId('entityInventoryTypeSection'), true));

      expect(await screen.findByTestId('entityInventoryTable')).toBeInTheDocument();
      expect(screen.getByTestId('entityInventoryTypeSectionCount')).toBeInTheDocument();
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
