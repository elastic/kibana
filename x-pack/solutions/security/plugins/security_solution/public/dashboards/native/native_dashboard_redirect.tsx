/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { EuiFlexGroup, EuiFlexItem, EuiLoadingSpinner } from '@elastic/eui';
import { DASHBOARD_APP_ID, DASHBOARD_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import type { DashboardLocatorParams } from '@kbn/dashboard-plugin/common';
import type { Filter, Query } from '@kbn/es-query';
import type { RisonValue } from '@kbn/rison';

import { INITIALIZATION_FLOW_INIT_SECURITY_DASHBOARDS } from '../../../common/api/initialization';
import type { SecurityManagedDashboard } from '../../../common/managed_dashboards';
import { getSecurityManagedDashboardId } from '../../../common/managed_dashboards';
import { useSecuritySolutionInitialization } from '../../common/components/initialization/use_security_solution_initialization';
import { URL_PARAM_KEY } from '../../common/hooks/constants';
import { useSpaceId } from '../../common/hooks/use_space_id';
import { useKibana } from '../../common/lib/kibana';
import { getObjectFromQueryString } from '../../common/utils/global_query_string/helpers';
import type { DashboardTarget } from './use_security_dashboards_url';
import { getNativeDashboardPath } from './use_security_dashboards_url';

type GlobalUrlState = Pick<DashboardLocatorParams, 'time_range' | 'query' | 'filters'>;

const isRecord = (value: RisonValue | null): value is Record<string, RisonValue> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const getString = (record: Record<string, RisonValue>, key: string): string | undefined => {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
};

/**
 * Reads Security's global time range, query and filters from a URL query string, so a
 * redirect can carry them to the native Dashboards app.
 */
export const getGlobalStateFromUrl = (search: string): GlobalUrlState => {
  const state: GlobalUrlState = {};

  const timerangeParam = getObjectFromQueryString<RisonValue>(URL_PARAM_KEY.timerange, search);
  const global = isRecord(timerangeParam) ? timerangeParam.global : null;
  const timerange = isRecord(global) ? global[URL_PARAM_KEY.timerange] : null;
  if (isRecord(timerange)) {
    const isRelative = getString(timerange, 'kind') === 'relative';
    const from = getString(timerange, isRelative ? 'fromStr' : 'from');
    const to = getString(timerange, isRelative ? 'toStr' : 'to');
    if (from && to) {
      state.time_range = { from, to };
    }
  }

  const query = getObjectFromQueryString<RisonValue>(URL_PARAM_KEY.appQuery, search);
  if (isRecord(query) && getString(query, 'query')) {
    state.query = query as Query;
  }

  const filters = getObjectFromQueryString<RisonValue>(URL_PARAM_KEY.filters, search);
  if (Array.isArray(filters) && filters.length > 0) {
    state.filters = filters as Filter[];
  }

  return state;
};

const RedirectSpinner = () => (
  <EuiFlexGroup justifyContent="center" alignItems="center" css={{ minHeight: '50vh' }}>
    <EuiFlexItem grow={false}>
      <EuiLoadingSpinner size="xl" data-test-subj="nativeDashboardRedirect" />
    </EuiFlexItem>
  </EuiFlexGroup>
);

/**
 * Replaces the current Security page with a page of the native Dashboards app, carrying the
 * global time range, query and filters of the current URL.
 */
export const NativeDashboardRedirect = React.memo(({ target }: { target: DashboardTarget }) => {
  const { search } = useLocation();
  const { application, share } = useKibana().services;
  const hasRedirected = useRef(false);

  useEffect(() => {
    // Redirect once, with the state of the URL the user landed on
    if (hasRedirected.current) {
      return;
    }
    hasRedirected.current = true;

    const locator = share?.url.locators.get<DashboardLocatorParams>(DASHBOARD_APP_LOCATOR);

    if (target.page === 'list' || !locator) {
      application.navigateToApp(DASHBOARD_APP_ID, {
        path: getNativeDashboardPath(target),
        replace: true,
      });
      return;
    }

    locator.navigate(
      {
        ...getGlobalStateFromUrl(search),
        ...(target.page === 'view' ? { dashboardId: target.dashboardId } : {}),
      },
      { replace: true }
    );
  }, [application, search, share, target]);

  return <RedirectSpinner />;
});
NativeDashboardRedirect.displayName = 'NativeDashboardRedirect';

/**
 * Replaces a retired Security View with its `[Elastic Security]` managed dashboard. Waits for
 * the initialization flow that installs the dashboards, so a new space doesn't land on a missing
 * dashboard, and falls back to the dashboards list when the dashboard isn't available.
 */
export const ManagedDashboardRedirect = React.memo(
  ({ dashboard }: { dashboard: SecurityManagedDashboard }) => {
    const spaceId = useSpaceId();
    const { [INITIALIZATION_FLOW_INIT_SECURITY_DASHBOARDS]: initialization } =
      useSecuritySolutionInitialization([INITIALIZATION_FLOW_INIT_SECURITY_DASHBOARDS]);

    if (spaceId === undefined || initialization.loading) {
      return <RedirectSpinner />;
    }

    const dashboardId = getSecurityManagedDashboardId(dashboard, spaceId);
    const isInstalled =
      initialization.result?.status === 'ready' &&
      initialization.result.payload.dashboard_ids.includes(dashboardId);

    return (
      <NativeDashboardRedirect
        target={isInstalled ? { page: 'view', dashboardId } : { page: 'list' }}
      />
    );
  }
);
ManagedDashboardRedirect.displayName = 'ManagedDashboardRedirect';
