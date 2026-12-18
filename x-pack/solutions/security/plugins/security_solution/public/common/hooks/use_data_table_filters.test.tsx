/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Router } from '@kbn/shared-ux-router';
import { createMemoryHistory } from 'history';
import { act, renderHook } from '@testing-library/react';
import { TableId } from '@kbn/securitysolution-data-table';
import { buildAlertsPagePath } from '@kbn/securitysolution-alerts-page-url';
import { createMockStore, TestProviders } from '../mock';
import { useDataTableFilters } from './use_data_table_filters';
import { useReplaceUrlParams } from '../utils/global_query_string/helpers';

// The real one edits `window.location`, which a memory history does not back.
jest.mock('../utils/global_query_string/helpers', () => ({
  ...jest.requireActual('../utils/global_query_string/helpers'),
  useReplaceUrlParams: jest.fn(),
}));
const replaceUrlParams = jest.fn();

const renderFilters = (tableId: TableId, initialUrl = '/alerts') => {
  const history = createMemoryHistory({ initialEntries: [initialUrl] });
  // Like the real one, it removes a param whose value is null from the URL.
  replaceUrlParams.mockImplementation((params: Record<string, null>) => {
    const search = new URLSearchParams(history.location.search);
    Object.keys(params).forEach((key) => search.delete(key));
    history.replace({ search: search.toString() });
  });
  const view = renderHook(() => useDataTableFilters(tableId), {
    wrapper: ({ children }) => (
      <TestProviders store={createMockStore()}>
        <Router history={history}>{children}</Router>
      </TestProviders>
    ),
  });
  return { history, ...view };
};

describe('useDataTableFilters', () => {
  beforeEach(() => {
    replaceUrlParams.mockClear();
    jest.mocked(useReplaceUrlParams).mockReturnValue(replaceUrlParams);
  });

  describe('showBuildingBlockAlerts on the Alerts page', () => {
    it('is off by default', () => {
      const { result } = renderFilters(TableId.alertsOnAlertsPage);

      expect(result.current.showBuildingBlockAlerts).toBe(false);
    });

    it('is on while the link param is in the URL, so a linked building-block alert is shown', () => {
      const { result } = renderFilters(
        TableId.alertsOnAlertsPage,
        '/alerts?showBuildingBlockAlerts=!t'
      );

      expect(result.current.showBuildingBlockAlerts).toBe(true);
    });

    it('is on for a link the package builds, so the param name cannot drift between the two sides', () => {
      const link = buildAlertsPagePath(['a'], '2026-09-01T00:00:00.000Z', {
        showBuildingBlockAlerts: true,
      });

      const { result } = renderFilters(TableId.alertsOnAlertsPage, `/alerts${link}`);

      expect(result.current.showBuildingBlockAlerts).toBe(true);
    });

    it('goes off when the param leaves the URL and on again when it returns (back and forward)', () => {
      const { result, history } = renderFilters(
        TableId.alertsOnAlertsPage,
        '/alerts?showBuildingBlockAlerts=!t'
      );

      act(() => history.push('/alerts'));
      expect(result.current.showBuildingBlockAlerts).toBe(false);

      act(() => history.goBack());
      expect(result.current.showBuildingBlockAlerts).toBe(true);
    });

    it('lets the user turn it off, which replaces the link’s choice', () => {
      const { result, history } = renderFilters(
        TableId.alertsOnAlertsPage,
        '/alerts?showBuildingBlockAlerts=!t'
      );

      act(() => result.current.setShowBuildingBlockAlerts(false));

      expect(replaceUrlParams).toHaveBeenCalledWith({ showBuildingBlockAlerts: null });
      expect(history.location.search).not.toContain('showBuildingBlockAlerts');
      expect(result.current.showBuildingBlockAlerts).toBe(false);
    });

    it('leaves the URL alone when the user changes it and no link param is present', () => {
      const { result } = renderFilters(TableId.alertsOnAlertsPage);

      act(() => result.current.setShowBuildingBlockAlerts(true));

      expect(replaceUrlParams).not.toHaveBeenCalled();
    });
  });

  it('ignores the link param on other tables', () => {
    const { result } = renderFilters(
      TableId.alertsOnRuleDetailsPage,
      '/alerts?showBuildingBlockAlerts=!t'
    );

    expect(result.current.showBuildingBlockAlerts).toBe(false);
  });
});
