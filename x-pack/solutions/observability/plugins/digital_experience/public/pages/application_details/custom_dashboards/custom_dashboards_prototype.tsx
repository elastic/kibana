/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Prototype of the spike elastic/rum-dev#119, not for merge: renders the dashboard named by the
// `dashboardId` URL param, scoped to the application, its environment and the page's time range.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EuiEmptyPrompt, EuiSpacer, EuiText } from '@elastic/eui';
import { ENVIRONMENT_ALL_VALUE, getEnvironmentLabel } from '@kbn/apm-types';
import type { DashboardLocatorParams } from '@kbn/dashboard-plugin/common';
import type { DashboardApi, DashboardCreationOptions } from '@kbn/dashboard-plugin/public';
import { DashboardRenderer } from '@kbn/dashboard-plugin/public';
import { DASHBOARD_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import type { Filter } from '@kbn/es-query';
import { i18n } from '@kbn/i18n';
import { useAbortableAsync } from '@kbn/react-hooks';
import { ApplicationTabToolbar } from '../../../components/application_tab_toolbar';
import { useApiClient } from '../../../hooks/use_api_client';
import { useDigitalExperienceParams } from '../../../hooks/use_digital_experience_params';
import { useEnvironment } from '../../../hooks/use_environment';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { useTimeRange } from '../../../hooks/use_time_range';
import { toTimeRangeQuery } from '../../../utils/time_range_query';
import { buildScopeFilters, withScopeFilters } from './scope_filters';

/** The environments of the picker: those of every application in the time range. */
const useEnvironments = (): { environments: string[] | undefined; isLoading: boolean } => {
  const apiClient = useApiClient();
  const { timeRange } = useTimeRange();
  const { value, loading } = useAbortableAsync(
    ({ signal }) =>
      apiClient.fetch('GET /internal/digital_experience/applications', {
        signal,
        params: { query: toTimeRangeQuery(timeRange, undefined) },
      }),
    [apiClient, timeRange]
  );
  return { environments: value?.environments, isLoading: loading };
};

export function CustomDashboardsPrototype({ serviceName }: { serviceName: string }) {
  const { dashboard: dashboardPlugin, share } = useKibanaServices();
  const {
    query: { dashboardId, scopeFilter },
  } = useDigitalExperienceParams('/{serviceName}/custom_dashboards');
  const {
    timeRange: { rangeFrom, rangeTo },
  } = useTimeRange();
  const { environment } = useEnvironment();
  const { environments, isLoading } = useEnvironments();
  const [dashboardApi, setDashboardApi] = useState<DashboardApi>();

  const scopeFilters = useMemo(
    () => buildScopeFilters({ serviceName, environment, serviceNameVariant: scopeFilter }),
    [serviceName, environment, scopeFilter]
  );

  // Read when the dashboard loads, which happens once per `dashboardId`; later changes go through
  // the effects below.
  const scopeFiltersRef = useRef(scopeFilters);
  scopeFiltersRef.current = scopeFilters;
  const timeRangeRef = useRef({ from: rangeFrom, to: rangeTo });
  timeRangeRef.current = { from: rangeFrom, to: rangeTo };
  // The dashboard's own filters, as saved: `setFilters` replaces them, so they are added back.
  const ownFiltersRef = useRef<Filter[]>([]);
  // The dashboard the published API belongs to, so a late cleanup of the previous one can't clear it.
  const publishedForRef = useRef<string>();

  // The page's time range always wins over one saved with the dashboard.
  const getCreationOptions = useCallback(
    (): Promise<DashboardCreationOptions> =>
      Promise.resolve({
        getInitialInput: () => ({ viewMode: 'view', time_range: timeRangeRef.current }),
      }),
    []
  );

  const onApiAvailable = useCallback(
    (api: DashboardApi) => {
      // Before the panels mount, `filters$` holds the dashboard's saved filters only: the filters
      // of its controls are published once they have loaded.
      ownFiltersRef.current = api.filters$.value ?? [];
      // Synchronously, so the panels' first requests are already scoped.
      api.setFilters(withScopeFilters(ownFiltersRef.current, scopeFiltersRef.current));
      api.setTimeRange(timeRangeRef.current);
      publishedForRef.current = dashboardId;
      setDashboardApi(api);
    },
    [dashboardId]
  );

  const onApiCleanup = useCallback(() => {
    if (publishedForRef.current === dashboardId) {
      setDashboardApi(undefined);
    }
  }, [dashboardId]);

  // The dashboard's own query is never replaced: no `setQuery`.
  useEffect(() => {
    dashboardApi?.setFilters(withScopeFilters(ownFiltersRef.current, scopeFilters));
  }, [dashboardApi, scopeFilters]);

  useEffect(() => {
    dashboardApi?.setTimeRange({ from: rangeFrom, to: rangeTo });
  }, [dashboardApi, rangeFrom, rangeTo]);

  // Links panels open their dashboard in the Dashboards app, like drilldowns do. Without a locator
  // they render without a link at all.
  const locator = useMemo(
    () => share.url.locators.get<DashboardLocatorParams>(DASHBOARD_APP_LOCATOR),
    [share]
  );

  const toolbar = (
    <ApplicationTabToolbar
      environments={environments}
      isLoading={isLoading}
      onRefresh={() => dashboardApi?.forceRefresh()}
    />
  );

  if (!dashboardPlugin || !dashboardId) {
    return (
      <>
        <EuiSpacer size="m" />
        {toolbar}
        <EuiEmptyPrompt
          data-test-subj="digitalExperienceCustomDashboardsMissingId"
          iconType="dashboardApp"
          title={
            <h2>
              {i18n.translate(
                'xpack.digitalExperience.customDashboardsPrototype.noDashboardTitle',
                {
                  defaultMessage: 'No dashboard to show',
                }
              )}
            </h2>
          }
          body={
            <p>
              {i18n.translate('xpack.digitalExperience.customDashboardsPrototype.noDashboardBody', {
                defaultMessage:
                  'Add {param} to the URL to render a dashboard scoped to this application.',
                values: { param: '?dashboardId=<id>' },
              })}
            </p>
          }
        />
      </>
    );
  }

  return (
    <>
      <EuiSpacer size="m" />
      {toolbar}
      <EuiSpacer size="s" />
      <EuiText size="xs" color="subdued" data-test-subj="digitalExperienceCustomDashboardsScope">
        {i18n.translate('xpack.digitalExperience.customDashboardsPrototype.scopeInfo', {
          defaultMessage:
            'Panels are filtered to service.name: {serviceName} and environment: {environment}. Panels over data without these fields show no data; panels that ignore global filters are not filtered.',
          values: {
            serviceName,
            environment: getEnvironmentLabel(environment ?? ENVIRONMENT_ALL_VALUE),
          },
        })}
      </EuiText>
      <EuiSpacer size="s" />
      <DashboardRenderer
        key={dashboardId}
        savedObjectId={dashboardId}
        getCreationOptions={getCreationOptions}
        onApiAvailable={onApiAvailable}
        onApiCleanup={onApiCleanup}
        locator={locator}
      />
    </>
  );
}
