/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { pick } from 'lodash';
import { EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { encodeOverviewFilters } from '../../../common/overview_filters_param';
import {
  decodeTabFacets,
  NETWORK_FILTER_NAMES,
  type NetworkFilterName,
} from '../../../common/tab_facets';
import type { HostTraceCoverage, ApplicationNetworkResponse } from '../../../common/types/network';
import type { FacetConfig } from '../../components/facet_controls';
import { LoadErrorPrompt } from '../../components/load_error_prompt';
import { TabFilterToolbar } from '../../components/tab_filter_toolbar';
import { UnappliedFiltersNote } from '../../components/unapplied_filters_note';
import { NETWORK_EBT_ELEMENTS } from '../../ebt_constants';
import type { ApplicationRequest } from '../../hooks/use_application_data';
import { useApplicationData } from '../../hooks/use_application_data';
import { useDigitalExperienceParams } from '../../hooks/use_digital_experience_params';
import { useLastTabOptions } from '../../hooks/use_last_environments';
import { useOverviewFilters } from '../../hooks/use_overview_filters';
import { NETWORK_SHARED_FILTER_NAMES } from '../../utils/overview_filters_query';
import {
  FILTER_LABELS,
  FILTER_EBT_ELEMENTS,
} from '../application_details/otel_overview/components/overview_filter_labels';
import { HttpRequestsPanel } from './components/http_requests_panel';
import { NetworkTrendsPanel } from './components/network_trends_panel';
import { SlowestResourcesPanel } from './components/slowest_resources_panel';

const FETCH_ERROR_TITLE = i18n.translate('xpack.digitalExperience.network.fetchErrorTitle', {
  defaultMessage: 'Could not load the requests and resources',
});

const REQUEST_ONLY = i18n.translate('xpack.digitalExperience.network.filters.requestOnlyNote', {
  defaultMessage: 'HTTP method and status code filter requests and trends, not static resources.',
});

const NETWORK_FILTERS: FacetConfig<NetworkFilterName> = {
  prefix: 'digitalExperienceNetwork',
  buttonPrefix: 'digitalExperienceNetworkFilter',
  names: NETWORK_FILTER_NAMES,
  pinned: ['statusCode', 'domain', 'method', 'browser', 'country'],
  labels: {
    ...FILTER_LABELS,
    method: i18n.translate('xpack.digitalExperience.network.filters.methodLabel', {
      defaultMessage: 'HTTP method',
    }),
    statusCode: i18n.translate('xpack.digitalExperience.network.filters.statusCodeLabel', {
      defaultMessage: 'Status code',
    }),
    domain: i18n.translate('xpack.digitalExperience.network.filters.domainLabel', {
      defaultMessage: 'Domain',
    }),
    requestUrl: i18n.translate('xpack.digitalExperience.network.filters.requestUrlLabel', {
      defaultMessage: 'Request URL',
    }),
  },
  notes: { method: REQUEST_ONLY, statusCode: REQUEST_ONLY },
  elements: {
    ...FILTER_EBT_ELEMENTS,
    method: NETWORK_EBT_ELEMENTS.METHOD_FILTER,
    statusCode: NETWORK_EBT_ELEMENTS.STATUS_CODE_FILTER,
    domain: NETWORK_EBT_ELEMENTS.DOMAIN_FILTER,
    requestUrl: NETWORK_EBT_ELEMENTS.REQUEST_URL_FILTER,
  },
  actions: NETWORK_EBT_ELEMENTS,
};

const NETWORK_TAB_LABEL = i18n.translate('xpack.digitalExperience.network.tabLabel', {
  defaultMessage: 'Network',
});

const UNAPPLIED_FILTERS_REASON = i18n.translate(
  'xpack.digitalExperience.network.unappliedFiltersReason',
  {
    defaultMessage:
      'HTTP requests carry the URL they request, not the page, device or app version they were sent from.',
  }
);

/** The HTTP request trends, HTTP requests and slowest resources of one EDOT Browser application. */
export function NetworkTab({ serviceName }: { serviceName: string }) {
  const {
    query: { networkFacets },
  } = useDigitalExperienceParams('/{serviceName}/network');
  const { filters: overview } = useOverviewFilters();
  const shared = useMemo(() => pick(overview, NETWORK_SHARED_FILTER_NAMES), [overview]);
  const filters = useMemo(
    () => ({
      ...shared,
      ...decodeTabFacets('network', networkFacets),
    }),
    [shared, networkFacets]
  );
  const sharedParam = encodeOverviewFilters(shared);
  const networkRequest = useCallback<ApplicationRequest<ApplicationNetworkResponse>>(
    (apiClient, { signal, params: { path, query } }) =>
      apiClient.fetch('GET /internal/digital_experience/applications/{serviceName}/network', {
        signal,
        params: {
          path,
          query: {
            ...query,
            ...(sharedParam && { filters: sharedParam }),
            ...(networkFacets && { networkFacets }),
          },
        },
      }),
    [sharedParam, networkFacets]
  );
  const coverageRequest = useCallback<ApplicationRequest<HostTraceCoverage[]>>(
    (apiClient, { signal, params: { path, query } }) =>
      apiClient.fetch(
        'GET /internal/digital_experience/applications/{serviceName}/network/coverage',
        {
          signal,
          params: {
            path,
            query: {
              ...query,
              ...(sharedParam && { filters: sharedParam }),
              ...(networkFacets && { networkFacets }),
            },
          },
        }
      ),
    [sharedParam, networkFacets]
  );
  const { response, isLoading, error, refresh } = useApplicationData(serviceName, networkRequest);
  const {
    response: coverage,
    refresh: refreshCoverage,
    error: coverageError,
    isLoading: coverageLoading,
  } = useApplicationData(serviceName, coverageRequest);
  const options = useLastTabOptions(serviceName, response);
  const resources = response?.slowestResources ?? [];
  // A relative time range keeps the same strings on Refresh, so the chart is told to reload.
  const [lastReloadRequestTime, setLastReloadRequestTime] = useState<number>();
  const onRefresh = useCallback(() => {
    setLastReloadRequestTime(Date.now());
    refresh();
    refreshCoverage();
  }, [refresh, refreshCoverage]);

  return (
    <>
      <EuiSpacer size="m" />
      <TabFilterToolbar<NetworkFilterName>
        tab="network"
        config={NETWORK_FILTERS}
        filters={filters}
        options={error ? undefined : options?.filterOptions}
        environments={options?.environments}
        isLoading={isLoading}
        onRefresh={onRefresh}
      />
      <UnappliedFiltersNote
        tab={NETWORK_TAB_LABEL}
        filters={overview}
        appliedFilters={NETWORK_SHARED_FILTER_NAMES}
        reason={UNAPPLIED_FILTERS_REASON}
        data-test-subj="digitalExperienceNetworkUnappliedFiltersNote"
      />
      {(filters.method?.length || filters.statusCode?.length) && (
        <EuiText
          size="xs"
          color="subdued"
          data-test-subj="digitalExperienceNetworkRequestFilterNote"
        >
          {REQUEST_ONLY}
        </EuiText>
      )}
      <EuiSpacer size="m" />
      {error ? (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceNetworkError"
          retryDataTestSubj="digitalExperienceNetworkRetry"
          retryEbtElement={NETWORK_EBT_ELEMENTS.RETRY}
          title={FETCH_ERROR_TITLE}
          error={error}
          onRetry={onRefresh}
        />
      ) : (
        <>
          <NetworkTrendsPanel
            serviceName={serviceName}
            filters={filters}
            lastReloadRequestTime={lastReloadRequestTime}
          />
          <EuiSpacer size="m" />
          <HttpRequestsPanel
            coverage={coverage}
            coverageLoading={coverageLoading}
            coverageError={Boolean(coverageError)}
            requests={response?.httpRequests ?? []}
            isLoading={isLoading}
          />
          <EuiSpacer size="m" />
          <SlowestResourcesPanel resources={resources} isLoading={isLoading} />
        </>
      )}
    </>
  );
}
