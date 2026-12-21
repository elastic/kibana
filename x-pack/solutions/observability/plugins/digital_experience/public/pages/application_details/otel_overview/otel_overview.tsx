/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiSpacer } from '@elastic/eui';
import { omit } from 'lodash';
import { i18n } from '@kbn/i18n';
import { APPLICATION_SOURCE } from '../../../../common/application_source';
import { NO_WEB_VITALS } from '../../../../common/core_web_vitals';
import { toggleFilterValue } from '../../../../common/filter_values';
import type {
  OverviewFilterName,
  OverviewFilters,
  OverviewPercentile,
  OverviewPercentileParam,
  OverviewSearchParams,
} from '../../../../common/overview_filters';
import { PAGE_FILTER_NAMES } from '../../../../common/overview_filters';
import { encodeOverviewFilters } from '../../../../common/overview_filters_param';
import type {
  ApplicationEntryPagesResponse,
  ApplicationOverview,
  ApplicationOverviewKpisResponse,
  ApplicationOverviewResponse,
  OverviewDiscoverQueries,
} from '../../../../common/types/overview';
import type { HistogramBuckets } from '../../../../common/types/applications';
import type { ApplicationUsageResponse } from '../../../../common/types/usage';
import { LoadErrorPrompt } from '../../../components/load_error_prompt';
import { APPLICATION_OVERVIEW_EBT_ELEMENTS, ERRORS_EBT_ELEMENTS } from '../../../ebt_constants';
import type { ApplicationData, ApplicationRequest } from '../../../hooks/use_application_data';
import { useApplicationData } from '../../../hooks/use_application_data';
import { useApplicationLinks } from '../../../hooks/use_application_links';
import { useEnvironment } from '../../../hooks/use_environment';
import { useFilterFlyout } from '../../../hooks/use_filter_flyout';
import { useFormatters } from '../../../hooks/use_formatters';
import type { OverviewAlertContext } from '../../alerts/create_alert_context';
import { useOverviewFilters } from '../../../hooks/use_overview_filters';
import {
  useOverviewKuery,
  useOverviewPercentile,
  useOverviewSearchParams,
} from '../../../hooks/use_overview_search';
import { useQueryParam } from '../../../hooks/use_query_param';
import { useTimeRange } from '../../../hooks/use_time_range';
import type { TimeRangeSelect } from '../../../utils/brush_time_range';
import { withOverviewFilters } from '../../../utils/with_overview_filters';
import { JsErrorsPanel } from '../../errors/components/js_errors_panel';
import { ERRORS_FETCH_ERROR_TITLE } from '../../errors/errors_tab';
import type { ApplicationErrors } from '../../errors/hooks/use_application_errors';
import { useApplicationErrors } from '../../errors/hooks/use_application_errors';
import { AllFiltersFlyout } from './components/all_filters_flyout';
import { AudienceMapPanel } from './components/audience_map_panel';
import { BreakdownsPanel } from './components/breakdowns_panel';
import { SelectedPageFiltersProvider } from '../../../components/page_filter_support';
import { CoreWebVitalsPanel } from './components/core_web_vitals_panel';
import { FrustrationPanel } from './components/frustration_panel';
import { EventsCoverageCallout } from './components/events_coverage_callout';
import { OverviewFilterPills } from './components/overview_filters';
import { OverviewKpis } from './components/overview_kpis';
import { OverviewToolbar } from './components/overview_toolbar';
import { SegmentsPanel } from './components/segments_panel';
import { SessionsTrend } from './components/sessions_trend_chart';
import { OverviewTrends } from './components/overview_trends';
import { TopClicksPanel } from './components/top_clicks_panel';
import type { PageSegmentSelection } from './components/page_segments';
import { TopPagesPanel } from './components/top_pages_panel';
import { pageFilterPatch } from './page_filter_patch';
import { VersionComparisonFlyout } from './components/version_comparison_flyout';
import { VersionsPanel } from './components/versions_panel';
import { ApplicationSloChips } from '../../slos/application_slo_chips';
import type { DigitalExperienceSlo } from '../../slos/slo_items';
import { useApplicationSlos } from '../../slos/use_application_slos';
import {
  useOverviewDiscoverHrefs,
  type OverviewDiscoverHrefs,
} from './hooks/use_overview_discover_hrefs';
import { VitalsTrendPanel } from './components/vitals_trend_panel';
import { usePickerOptions } from './hooks/use_picker_options';
import { useTrendSource } from './hooks/use_trend_source';
import { EMPTY_USAGE, usageRequestOf } from './utils/usage_request';
import { versionsRequestOf } from './utils/versions_request';

/** The filters the Sessions tab has no filter for. */
const DEVICE_FILTER_NAMES = ['device'] as const;

const FETCH_ERROR_TITLE = i18n.translate('xpack.digitalExperience.overview.fetchErrorTitle', {
  defaultMessage: 'Could not load the Overview',
});

const KPIS_FETCH_ERROR_TITLE = i18n.translate(
  'xpack.digitalExperience.overview.kpisFetchErrorTitle',
  { defaultMessage: 'Could not load the KPIs' }
);

const TREND_SOURCE_ERROR_TITLE = i18n.translate(
  'xpack.digitalExperience.overview.trendSourceErrorTitle',
  { defaultMessage: 'Could not load the sessions and Web Vitals trends' }
);

const VERSIONS_FETCH_ERROR_TITLE = i18n.translate(
  'xpack.digitalExperience.overview.versionsFetchErrorTitle',
  { defaultMessage: 'Could not load the versions' }
);

const USAGE_FETCH_ERROR_TITLE = i18n.translate(
  'xpack.digitalExperience.overview.usageFetchErrorTitle',
  { defaultMessage: 'Could not load the pages, browsers and clicks' }
);

/**
 * The least width of the panels that share a row, which then stack: measured in the page, not in
 * the window, so a flyout beside the page does not leave them overflowing.
 */
const SIDE_PANEL_CSS = { minInlineSize: 320 };
const WIDE_PANEL_CSS = { minInlineSize: 400 };

/** The most frequent error groups on the Overview; the Errors tab lists the rest. */
const TOP_ERRORS_ROWS = 5;

/** The request for the Overview narrowed by `searchParams`; a change of them is a new request. */
const overviewRequestOf = (
  searchParams: OverviewSearchParams,
  percentile: OverviewPercentileParam | undefined,
  timeZone: string
): ApplicationRequest<ApplicationOverviewResponse> => {
  return (apiClient, options) => {
    return apiClient.fetch(
      'GET /internal/digital_experience/applications/{serviceName}/overview',
      withOverviewFilters(options, searchParams, { percentile, timeZone })
    );
  };
};

/** The request for the KPI row, against the previous period, narrowed by `searchParams`. */
const kpisRequestOf = (
  searchParams: OverviewSearchParams,
  percentile: OverviewPercentileParam | undefined
): ApplicationRequest<ApplicationOverviewKpisResponse> => {
  return (apiClient, options) => {
    return apiClient.fetch(
      'GET /internal/digital_experience/applications/{serviceName}/overview/kpis',
      withOverviewFilters(options, searchParams, { percentile })
    );
  };
};

/** The request for the pages sessions started on, narrowed by `searchParams`. */
const entryPagesRequestOf = (
  searchParams: OverviewSearchParams
): ApplicationRequest<ApplicationEntryPagesResponse> => {
  return (apiClient, options) => {
    return apiClient.fetch(
      'GET /internal/digital_experience/applications/{serviceName}/overview/entry-pages',
      withOverviewFilters(options, searchParams)
    );
  };
};

/** Shown while loading: no metric is a measured zero. */
const emptyOverview = (
  serviceName: string,
  percentile: OverviewPercentile
): Omit<ApplicationOverview, 'trendHistogram'> => ({
  serviceName,
  percentile,
  pageLoads: { count: 0 },
  loadTime: { percentileMs: null },
  webVitals: NO_WEB_VITALS,
  trend: [],
});

/** The Core Web Vitals and trends of one Overview, empty while it loads. */
function OverviewPanels({
  overview,
  trendHistogram,
  percentile,
  onPercentileChange,
  discoverHrefs,
  isLoading,
  onTimeRangeSelect,
  sessionsTrend,
  alertContext,
}: {
  overview: Omit<ApplicationOverview, 'trendHistogram'>;
  /** `undefined` until the first response. */
  trendHistogram: HistogramBuckets | undefined;
  /** The percentile asked for, which the panels name before its response arrives. */
  percentile: OverviewPercentile;
  onPercentileChange: (percentile: OverviewPercentile) => void;
  /** Where the trends open their events in Discover. */
  discoverHrefs: OverviewDiscoverHrefs;
  isLoading: boolean;
  onTimeRangeSelect: TimeRangeSelect;
  /** A row under the trends, with a query of its own. */
  sessionsTrend: ReactNode;
  alertContext: OverviewAlertContext;
}) {
  return (
    <>
      {/* Side by side while the page is wide enough, whatever the window: a flyout beside it narrows it. */}
      <EuiFlexGroup gutterSize="m" alignItems="stretch" wrap>
        <EuiFlexItem grow={2} css={SIDE_PANEL_CSS}>
          <CoreWebVitalsPanel
            webVitals={overview.webVitals}
            isLoading={isLoading}
            alertContext={alertContext}
          />
        </EuiFlexItem>
        <EuiFlexItem grow={5} css={WIDE_PANEL_CSS}>
          <OverviewTrends
            points={overview.trend}
            trendFromSummaries={overview.trendFromSummaries}
            histogram={trendHistogram}
            pageLoads={overview.pageLoads.count}
            loadTimePercentileMs={overview.loadTime.percentileMs}
            apdexThresholdMs={overview.apdexThreshold?.thresholdMs}
            percentile={percentile}
            onPercentileChange={onPercentileChange}
            discoverHrefs={discoverHrefs}
            isLoading={isLoading}
            onTimeRangeSelect={onTimeRangeSelect}
          >
            {sessionsTrend}
          </OverviewTrends>
        </EuiFlexItem>
      </EuiFlexGroup>
    </>
  );
}

/** The panels below the trends, where a failed request replaces only its own panels. */
function UsageAndErrorsPanels({
  serviceName,
  usage: { response, isLoading, error, refresh },
  entryPages,
  topErrors,
  filters,
  alertContext,
  slos,
  isDrilldownBroader,
  onSelectFilter,
  onFilterToPage,
}: {
  serviceName: string;
  usage: ApplicationData<ApplicationUsageResponse>;
  entryPages: ApplicationData<ApplicationEntryPagesResponse>;
  topErrors: ApplicationErrors;
  /** The Overview's filters, to show which rows are selected. */
  filters: OverviewFilters;
  alertContext: OverviewAlertContext;
  /** The SLOs of the application, whose pages' status the top pages show. */
  slos: readonly DigitalExperienceSlo[];
  /** Whether a filter is set that the Sessions tab can't take, which a page's link leaves out. */
  isDrilldownBroader: boolean;
  /** Includes the value in a filter, or takes it off when it is included already. */
  onSelectFilter: (name: OverviewFilterName, value: string) => void;
  /** Filters the Overview by the page alone, and by a segment of it when given. */
  onFilterToPage: (page: string, segment?: PageSegmentSelection) => void;
}) {
  const { errorsHref, frustrationHref, sessionsHref } = useApplicationLinks(
    serviceName,
    APPLICATION_SOURCE.otel
  );
  // The details of a page are read in the Overview's filters and query, as the rows are
  const searchParams = useOverviewSearchParams();
  const {
    topPages,
    breakdowns,
    topClicks,
    totalClicks,
    frustration,
    frustratedElements,
    frustratedPages,
  } = response ?? EMPTY_USAGE;
  const sessionTotals = response?.sessionTotals;

  return (
    <>
      {error ? (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceOverviewUsageError"
          retryDataTestSubj="digitalExperienceOverviewUsageRetry"
          retryEbtElement={APPLICATION_OVERVIEW_EBT_ELEMENTS.USAGE_RETRY}
          title={USAGE_FETCH_ERROR_TITLE}
          error={error}
          onRetry={refresh}
        />
      ) : (
        // Full width each: the pages have a column per metric, and the breakdowns one per list.
        <>
          <TopPagesPanel
            pages={topPages}
            apdexThreshold={response?.apdexThreshold}
            isLoading={isLoading}
            selectedUrls={(filters.pageUrl ?? [])
              .filter(({ exclude }) => !exclude)
              .map(({ value }) => value)}
            onSelectPage={(url) => onSelectFilter('pageUrl', url)}
            alertContext={alertContext}
            detailsContext={{ serviceName, searchParams, onFilterToPage }}
            // Their own request, from the session summaries: a failure empties only their columns
            entries={{
              response: entryPages.response,
              isLoading: entryPages.isLoading,
              error: entryPages.error,
              hasQuery: Boolean(searchParams.kuery),
              isDrilldownBroader,
              sessionsHref,
            }}
            slos={slos}
          />
          <EuiSpacer size="m" />
          <BreakdownsPanel
            breakdowns={breakdowns}
            isLoading={isLoading}
            sessionsHref={sessionsHref}
            filters={filters}
            onSelectFilter={onSelectFilter}
          />
          <EuiSpacer size="m" />
          <SegmentsPanel
            breakdowns={breakdowns}
            isLoading={isLoading}
            filters={filters}
            onSelectFilter={onSelectFilter}
          />
        </>
      )}
      <EuiSpacer size="m" />
      <EuiFlexGroup gutterSize="m" alignItems="stretch" wrap>
        <EuiFlexItem grow={3} css={WIDE_PANEL_CSS}>
          {topErrors.error ? (
            <LoadErrorPrompt
              data-test-subj="digitalExperienceOverviewTopErrorsError"
              retryDataTestSubj="digitalExperienceOverviewTopErrorsRetry"
              retryEbtElement={ERRORS_EBT_ELEMENTS.RETRY}
              title={ERRORS_FETCH_ERROR_TITLE}
              error={topErrors.error}
              onRetry={topErrors.refresh}
            />
          ) : (
            <JsErrorsPanel
              errors={topErrors.response?.errors ?? []}
              sessionJsErrors={sessionTotals?.jsErrors}
              isLoading={topErrors.isLoading}
              maxRows={TOP_ERRORS_ROWS}
              viewAllHref={errorsHref}
              serviceName={serviceName}
              environment={alertContext.environment}
              filters={alertContext.filters}
              kuery={alertContext.kuery}
            />
          )}
        </EuiFlexItem>
        {!error && (
          <EuiFlexItem grow={2} css={SIDE_PANEL_CSS}>
            <TopClicksPanel
              clicks={topClicks}
              totalClicks={totalClicks}
              sessionClicks={sessionTotals?.clicks}
              isLoading={isLoading}
            />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      {!error && (
        <>
          <EuiSpacer size="m" />
          <EuiFlexGroup gutterSize="m" alignItems="stretch">
            <EuiFlexItem css={{ minInlineSize: 0 }}>
              <FrustrationPanel
                frustration={frustration}
                sessionFrustration={sessionTotals?.frustration}
                frustratedElements={frustratedElements}
                frustratedPages={frustratedPages}
                isLoading={isLoading}
                sessionsHref={sessionsHref}
                dashboardHref={frustrationHref}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        </>
      )}
    </>
  );
}

/**
 * The Overview of one EDOT Browser application: its KPIs, Core Web Vitals and trends, then what
 * users load and do and their top errors, over the selected environment, filters and time range.
 */
export function OtelOverview({ serviceName }: { serviceName: string }) {
  const { setTimeRange } = useTimeRange();
  const { environment } = useEnvironment();
  const { filters, setFilter, setFilters, clearFilters, hasActiveFilters } = useOverviewFilters();
  const { kuery } = useOverviewKuery();
  const alertContext = useMemo<OverviewAlertContext>(
    () => ({ serviceName, environment, filters, kuery }),
    [serviceName, environment, filters, kuery]
  );
  const { slos, refresh: refreshSlos } = useApplicationSlos(serviceName);
  const { percentile, percentileParam, setPercentile } = useOverviewPercentile();
  const searchParams = useOverviewSearchParams();
  const formatters = useFormatters();
  const flyout = useFilterFlyout();
  const { sessionsHref, versionsHref } = useApplicationLinks(serviceName, APPLICATION_SOURCE.otel);
  // Refresh reloads the Lens chart through this, as its range doesn't change for a relative one.
  const [lastReloadRequestTime, setLastReloadRequestTime] = useState<number>();
  const hasUnappliedFilters =
    PAGE_FILTER_NAMES.some((name) => (filters[name] ?? []).length > 0) ||
    Boolean(searchParams.kuery);
  const selectedPageFilters = useMemo(
    () => PAGE_FILTER_NAMES.filter((name) => (filters[name] ?? []).length > 0),
    [filters]
  );
  const trendSource = useTrendSource({
    serviceName,
    filters: searchParams.filters,
    hasUnappliedFilters,
    lastReloadRequestTime,
  });
  const sessionsTrend = trendSource.error ? null : <SessionsTrend {...trendSource.chartProps} />;
  // In the URL, so a reload or Share keeps it; the application page's header toggles it.
  const { value: compare } = useQueryParam('compare');
  // Separate requests, so the KPIs never wait on the panels below and a failure replaces only its own.
  const overviewRequest = useMemo(
    () => overviewRequestOf(searchParams, percentileParam, formatters.timeZone),
    [searchParams, percentileParam, formatters.timeZone]
  );
  const kpisRequest = useMemo(
    () => kpisRequestOf(searchParams, percentileParam),
    [searchParams, percentileParam]
  );
  const usageRequest = useMemo(
    () => usageRequestOf(searchParams, { withSegments: true }),
    [searchParams]
  );
  const overview = useApplicationData(serviceName, overviewRequest);
  const kpis = useApplicationData(serviceName, kpisRequest);
  const usage = useApplicationData(serviceName, usageRequest);
  // The entries of Top pages: only the filters the session summaries have, so a change of the query
  // or a page filter, which cannot change them, leaves them in place instead of loading them again.
  const summaryFilters = encodeOverviewFilters(omit(filters, PAGE_FILTER_NAMES));
  const entryPagesRequest = useMemo(
    () => entryPagesRequestOf(summaryFilters ? { filters: summaryFilters } : {}),
    [summaryFilters]
  );
  const entryPages = useApplicationData(serviceName, entryPagesRequest);
  // Its own request: the versions are read from the events, which take longer than the summaries.
  const versionsRequest = useMemo(() => versionsRequestOf(searchParams), [searchParams]);
  const versions = useApplicationData(serviceName, versionsRequest);
  const [comparedVersion, setComparedVersion] = useState<string>();
  // The queries are the KPI request's, so they are as current as the tiles they open. The last
  // ones stay while the next load runs, so the buttons don't unmount on every reload.
  const latestDiscover = useRef<OverviewDiscoverQueries>();
  if (!kpis.isLoading && kpis.response) {
    latestDiscover.current = kpis.response.discover;
  }
  const discoverHrefs = useOverviewDiscoverHrefs(latestDiscover.current);
  const topErrors = useApplicationErrors(serviceName);
  // The pickers swap their lists for a spinner while loading, so they only load until they have one.
  const pickerOptions = usePickerOptions(serviceName, overview.response);

  const selectFilterValue = (name: OverviewFilterName, value: string) =>
    setFilter(name, toggleFilterValue(filters[name] ?? [], value, false));

  const filterToPage = (page: string, segment?: PageSegmentSelection) =>
    setFilters(pageFilterPatch(filters, page, segment));

  const isDrilldownBroader = DEVICE_FILTER_NAMES.some((name) => (filters[name] ?? []).length > 0);

  // The KPIs, the trend and the top pages are all computed with the saved target.
  const refreshApdex = () => {
    kpis.refresh();
    overview.refresh();
    usage.refresh();
  };

  const refreshAll = () => {
    setLastReloadRequestTime(Date.now());
    overview.refresh();
    kpis.refresh();
    usage.refresh();
    entryPages.refresh();
    versions.refresh();
    topErrors.refresh();
    refreshSlos();
  };

  return (
    <SelectedPageFiltersProvider value={selectedPageFilters}>
      <>
        <EuiSpacer size="m" />
        {/* The query, the filters and the date picker share a row, each as tall as the others. */}
        <OverviewToolbar
          environments={pickerOptions?.environments}
          filterOptions={pickerOptions?.filters}
          filters={filters}
          setFilter={setFilter}
          flyout={flyout}
          isLoading={overview.isLoading}
          onRefresh={refreshAll}
          formatters={formatters}
        >
          {hasActiveFilters && (
            <OverviewFilterPills
              filters={filters}
              options={overview.response?.filters}
              isLoading={overview.isLoading}
              setFilter={setFilter}
              onClear={clearFilters}
            />
          )}
        </OverviewToolbar>
        {flyout.isOpen && (
          <AllFiltersFlyout
            tab="overview"
            environments={pickerOptions?.environments}
            options={pickerOptions?.filters}
            isLoading={overview.isLoading}
            filters={filters}
            formatters={formatters}
            onApply={setFilters}
            flyout={flyout}
          />
        )}
        <EuiSpacer size="m" />
        {/* Its own request, so a failure replaces only the row and the panels below keep loading. */}
        {kpis.error ? (
          <LoadErrorPrompt
            data-test-subj="digitalExperienceOverviewKpisError"
            retryDataTestSubj="digitalExperienceOverviewKpisRetry"
            retryEbtElement={APPLICATION_OVERVIEW_EBT_ELEMENTS.KPIS_RETRY}
            title={KPIS_FETCH_ERROR_TITLE}
            error={kpis.error}
            onRetry={kpis.refresh}
          />
        ) : (
          <>
            {!kpis.isLoading && <EventsCoverageCallout coverage={kpis.response?.eventsCoverage} />}
            <OverviewKpis
              serviceName={serviceName}
              onApdexThresholdSaved={refreshApdex}
              kpis={kpis.isLoading ? undefined : kpis.response}
              percentile={percentile}
              discoverHrefs={discoverHrefs}
              isComparing={compare === 'true'}
              isLoading={kpis.isLoading}
              alertContext={alertContext}
              hasPageFilterOrQuery={hasUnappliedFilters}
              selectedPageFilters={selectedPageFilters}
            />
          </>
        )}
        {slos.length > 0 && (
          <>
            <EuiSpacer size="m" />
            <ApplicationSloChips slos={slos} serviceName={serviceName} />
          </>
        )}
        <EuiSpacer size="m" />
        {overview.error ? (
          <>
            <LoadErrorPrompt
              data-test-subj="digitalExperienceOverviewError"
              retryDataTestSubj="digitalExperienceOverviewRetry"
              retryEbtElement={APPLICATION_OVERVIEW_EBT_ELEMENTS.RETRY}
              title={FETCH_ERROR_TITLE}
              error={overview.error}
              onRetry={overview.refresh}
            />
            {sessionsTrend}
          </>
        ) : (
          <OverviewPanels
            overview={overview.response?.overview ?? emptyOverview(serviceName, percentile)}
            trendHistogram={overview.response?.overview.trendHistogram}
            percentile={percentile}
            onPercentileChange={setPercentile}
            discoverHrefs={discoverHrefs}
            isLoading={overview.isLoading}
            onTimeRangeSelect={setTimeRange}
            alertContext={alertContext}
            sessionsTrend={sessionsTrend}
          />
        )}
        {trendSource.error ? (
          <LoadErrorPrompt
            data-test-subj="digitalExperienceOverviewTrendSourceError"
            retryDataTestSubj="digitalExperienceOverviewTrendSourceRetry"
            retryEbtElement={APPLICATION_OVERVIEW_EBT_ELEMENTS.RETRY}
            title={TREND_SOURCE_ERROR_TITLE}
            error={trendSource.error}
            onRetry={trendSource.refresh}
          />
        ) : (
          <VitalsTrendPanel {...trendSource.chartProps} />
        )}
        <EuiSpacer size="m" />
        {/* Its own Lens query, so it loads, fails and refreshes apart from the rest; the list is the usage's. */}
        <AudienceMapPanel
          serviceName={serviceName}
          // Drawn while the usage loads or fails: it says there is no country once it knows.
          hasCountryData={
            usage.isLoading || usage.error ? undefined : usage.response?.hasCountryVitals === true
          }
          countries={usage.response?.breakdowns.countries ?? EMPTY_USAGE.breakdowns.countries}
          summariesQuery={usage.response?.summariesQuery ?? null}
          totalPageLoads={usage.response?.breakdowns.pageLoads ?? 0}
          isUsageLoading={usage.isLoading}
          usageError={usage.error}
          onRetryUsage={usage.refresh}
          sessionsHref={sessionsHref}
          onSelectFilter={selectFilterValue}
          lastReloadRequestTime={lastReloadRequestTime}
        />
        <EuiSpacer size="m" />
        {/* Its own request, so a failure replaces only this panel. */}
        {versions.error ? (
          <LoadErrorPrompt
            data-test-subj="digitalExperienceOverviewVersionsError"
            retryDataTestSubj="digitalExperienceOverviewVersionsRetry"
            retryEbtElement={APPLICATION_OVERVIEW_EBT_ELEMENTS.VERSIONS_RETRY}
            title={VERSIONS_FETCH_ERROR_TITLE}
            error={versions.error}
            onRetry={versions.refresh}
          />
        ) : (
          <VersionsPanel
            versions={versions.response?.versions ?? []}
            totalVersions={versions.response?.totalVersions ?? 0}
            isLoading={versions.isLoading}
            onSelectVersion={setComparedVersion}
            dashboardHref={versionsHref}
          />
        )}
        {comparedVersion !== undefined && (
          <VersionComparisonFlyout
            serviceName={serviceName}
            version={comparedVersion}
            versions={versions.response?.versions}
            dashboardHref={versionsHref}
            searchParams={searchParams}
            onClose={() => setComparedVersion(undefined)}
          />
        )}
        <EuiSpacer size="m" />
        <UsageAndErrorsPanels
          serviceName={serviceName}
          usage={usage}
          entryPages={entryPages}
          topErrors={topErrors}
          filters={filters}
          alertContext={alertContext}
          slos={slos}
          isDrilldownBroader={isDrilldownBroader}
          onSelectFilter={selectFilterValue}
          onFilterToPage={filterToPage}
        />
      </>
    </SelectedPageFiltersProvider>
  );
}
