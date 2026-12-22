/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import { EuiEmptyPrompt, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import { toSources } from '../../../../common/indices';
import {
  mobileRequestFailureRateTrendQuery,
  mobileRequestLatencyTrendQuery,
  mobileRequestStatusTrendQuery,
} from '../../../../common/mobile/network';
import { LoadErrorPrompt } from '../../../components/load_error_prompt';
import { MOBILE_NETWORK_EBT_ELEMENTS } from '../../../ebt_constants';
import { useEnvironment } from '../../../hooks/use_environment';
import { useIndices } from '../../../hooks/use_indices';
import { useMobileFilters } from '../../../hooks/use_mobile_filters';
import { MobileToolbar, useMobileFilterState } from '../mobile_overview/mobile_toolbar';
import { useMobileFiltersQuery } from '../mobile_overview/use_mobile_filters_query';
import { useMobileKuery } from '../mobile_overview/use_mobile_kuery';
import { FilterOptionsErrorCallout } from '../mobile_overview/filter_options_error_callout';
import type { MobileKpisState } from '../mobile_overview/use_mobile_kpis';
import { NetworkTrendsPanel } from '../../network/components/network_trends_panel';
import { NETWORK_TREND, type NetworkTrendQueries } from '../../network/utils/network_trend_lens';
import { ConnectionsPanel } from './connections_panel';
import { EndpointsPanel } from './endpoints_panel';
import { MobileHostCoveragePanel } from './mobile_host_coverage_panel';
import { SlowNetworkLoadCallout } from './slow_network_load_callout';
import { useMobileHostCoverage } from '../../../hooks/use_mobile_host_coverage';
import { useMobileNetwork } from './use_mobile_network';
import { useMobileRequestEnvironments } from './use_mobile_request_environments';
import { useMobileRequestFilterOptions } from './use_mobile_request_filter_options';

const FETCH_ERROR_TITLE = i18n.translate('xpack.digitalExperience.mobile.network.fetchErrorTitle', {
  defaultMessage: 'Could not load the network requests',
});

const PARTIAL_ACCESS = i18n.translate('xpack.digitalExperience.mobile.network.partialAccess', {
  defaultMessage:
    "You can't read all of the traces indices, so requests may be missing. Ask an administrator for read access to them.",
});

// The mobile trends count native HTTP clients, not the browser's fetch and XHR.
const TREND_DESCRIPTIONS = {
  [NETWORK_TREND.latency]: i18n.translate(
    'xpack.digitalExperience.mobile.network.trends.latencyDescription',
    {
      defaultMessage:
        'The median, 95th percentile and average duration of the application’s HTTP requests per interval.',
    }
  ),
};

const EMPTY_TITLE = i18n.translate('xpack.digitalExperience.mobile.network.empty.title', {
  defaultMessage: 'No HTTP requests from this application in the selected time range and filters',
});

const EMPTY_BODY = i18n.translate('xpack.digitalExperience.mobile.network.empty.body', {
  defaultMessage: 'Try a wider time range, or clear the filters.',
});

/**
 * The Network tab of a mobile application's page: the toolbar its tabs share, and the application's
 * HTTP requests over the URL's range and filters, as a trend chart and tables.
 */
export function MobileNetworkTab({
  serviceName,
  kpisState,
}: {
  serviceName: string;
  /** Fetched by the page, refreshed alongside the requests. */
  kpisState: MobileKpisState;
}) {
  const { network, isLoading, error, refresh } = useMobileNetwork(serviceName);
  // Read apart, so a slow count leaves the tables available.
  const {
    coverage,
    isLoading: isCoverageLoading,
    error: coverageError,
    refresh: refreshCoverage,
  } = useMobileHostCoverage(serviceName);
  const { clearFiltersButton } = useMobileFilterState('network');
  const { kuery } = useMobileKuery('network');
  // The URL's params of the requests, so a new query or range restarts the slow load notice.
  const { key: requestKey } = useMobileFiltersQuery({ tab: 'network' });
  const {
    options: filterOptions,
    isLoading: areFilterOptionsLoading,
    error: filterOptionsError,
    refresh: refreshFilterOptions,
  } = useMobileRequestFilterOptions(serviceName);
  // Read apart from the filter options, so a filter or KQL change doesn't list them again.
  const {
    environments,
    isLoading: areEnvironmentsLoading,
    error: environmentsError,
    refresh: refreshEnvironments,
  } = useMobileRequestEnvironments(serviceName);
  const retryPickers = () => {
    if (filterOptionsError) {
      refreshFilterOptions();
    }
    if (environmentsError) {
      refreshEnvironments();
    }
  };
  const { environment } = useEnvironment();
  const { indices, isLoading: isIndicesLoading } = useIndices();
  const { filters } = useMobileFilters();
  // A relative time range keeps the same strings on Refresh, so the chart is told to reload.
  const [lastReloadRequestTime, setLastReloadRequestTime] = useState<number>();
  const queries = useMemo<NetworkTrendQueries>(() => {
    const panelFilters = { serviceName, filters };
    // The KQL query runs in the charts' ES|QL, after the indices are read, as Discover's link and the
    // tables apply it: Lens would compile it again with the space's own KQL settings.
    const options = { environment, indices: toSources(indices.traces), kuery };
    return {
      latency: mobileRequestLatencyTrendQuery(panelFilters, options),
      failureRate: mobileRequestFailureRateTrendQuery(panelFilters, options),
      status: mobileRequestStatusTrendQuery(panelFilters, options),
    };
  }, [serviceName, filters, environment, indices, kuery]);
  const { refresh: refreshKpis } = kpisState;
  const refreshAll = () => {
    setLastReloadRequestTime(Date.now());
    refreshKpis();
    refresh();
    refreshCoverage();
    refreshFilterOptions();
    refreshEnvironments();
  };

  const renderContent = () => {
    if (error) {
      return (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceMobileNetworkError"
          retryDataTestSubj="digitalExperienceMobileNetworkRetry"
          retryEbtElement={MOBILE_NETWORK_EBT_ELEMENTS.RETRY}
          title={FETCH_ERROR_TITLE}
          error={error}
          onRetry={refreshAll}
        />
      );
    }
    if (network && network.endpoints.length === 0) {
      return (
        <EuiEmptyPrompt
          data-test-subj="digitalExperienceMobileNetworkEmpty"
          iconType="magnify"
          titleSize="s"
          title={<h2>{EMPTY_TITLE}</h2>}
          body={<p>{EMPTY_BODY}</p>}
          actions={clearFiltersButton}
        />
      );
    }
    return (
      <>
        {/* Waits for the indices, so Lens never reads this cluster alone before the remote ones
            arrive. */}
        {!isIndicesLoading && (
          <>
            <NetworkTrendsPanel
              serviceName={serviceName}
              queries={queries}
              descriptions={TREND_DESCRIPTIONS}
              lastReloadRequestTime={lastReloadRequestTime}
            />
            <EuiSpacer size="m" />
          </>
        )}
        <EndpointsPanel endpoints={network?.endpoints ?? []} isLoading={isLoading} />
        <EuiSpacer size="m" />
        <MobileHostCoveragePanel
          coverage={coverage}
          isLoading={isCoverageLoading}
          hasError={Boolean(coverageError)}
        />
        <EuiSpacer size="m" />
        <ConnectionsPanel connections={network?.connections ?? []} isLoading={isLoading} />
      </>
    );
  };

  return (
    <>
      {/* The page's filters, which the Network tab shares with their values on its requests, and
          its own KQL query on the request spans. */}
      <MobileToolbar
        tab="network"
        filterOptions={filterOptions}
        environments={environments}
        isLoading={isLoading || areFilterOptionsLoading || areEnvironmentsLoading}
        onRefresh={refreshAll}
      />
      <EuiSpacer size="m" />
      {!error && (
        <FilterOptionsErrorCallout
          error={filterOptionsError ?? environmentsError}
          isLoading={areFilterOptionsLoading || areEnvironmentsLoading}
          onRetry={retryPickers}
        />
      )}
      {!error && (
        <SlowNetworkLoadCallout
          isLoading={isLoading}
          requestKey={`${requestKey}:${lastReloadRequestTime ?? ''}`}
        />
      )}
      {/* The tab reads the traces alone, so the summaries' own access doesn't apply. */}
      {!error && network?.isPartial && (
        <>
          <KbnWarningCallout
            data-test-subj="digitalExperienceMobileNetworkPartialAccess"
            size="s"
            title={PARTIAL_ACCESS}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {renderContent()}
    </>
  );
}
