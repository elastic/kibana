/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiButton,
  EuiEmptyPrompt,
  EuiFieldSearch,
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiNotificationBadge,
  EuiPageSection,
  EuiSpacer,
  EuiTab,
  EuiTabs,
} from '@elastic/eui';
import { AppHeader } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';
import { EBT_CLICK_ACTIONS, getEbtProps } from '@kbn/ebt-click';
import { useAbortableAsync } from '@kbn/react-hooks';
import { APPLICATION_SOURCE, APPLICATION_TYPE } from '../../../common/application_source';
import { APPLICATION_TYPES } from '../../../common/types/applications';
import type {
  ApplicationSource,
  ApplicationType,
  PageLoadsOverTime,
} from '../../../common/types/applications';
import { ColumnSelector } from '../../components/column_selector';
import { EnvironmentFilter } from '../../components/environment_filter';
import { LoadErrorPrompt } from '../../components/load_error_prompt';
import { MobileOnboardingPrompt } from '../../components/mobile_onboarding_prompt';
import { MobileUnreadableDataPrompt } from '../../components/mobile_unreadable_data_prompt';
import { TimeRangePicker } from '../../components/time_range_picker';
import {
  APPLICATIONS_LIST_EBT_ELEMENTS,
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
} from '../../ebt_constants';
import { useSessionsStatus } from '../../application/sessions_status_provider';
import { useApiClient } from '../../hooks/use_api_client';
import { useApplicationType } from '../../hooks/use_application_type';
import { useEnvironment } from '../../hooks/use_environment';
import { useFormatters } from '../../hooks/use_formatters';
import { useKibanaServices } from '../../hooks/use_kibana_services';
import { usePlatformFilter } from '../../hooks/use_platform_filter';
import { useSourceFilter } from '../../hooks/use_source_filter';
import { useTimeRange } from '../../hooks/use_time_range';
import {
  APPLICATIONS_LABEL,
  INGEST_FAILED_LABEL,
  INGEST_MISSING_PRIVILEGES_LABEL,
  INGEST_REMOTE_LABEL,
} from '../../labels';
import { EDOT_BROWSER_DOCS_URL } from '../../utils/doc_links';
import { toTimeRangeQuery } from '../../utils/time_range_query';
import type { IngestColumnState } from './components/ingest_column';
import { MobileApplicationsTable } from './mobile/mobile_applications_table';
import { MobileAvailabilityCallOut } from './mobile/mobile_availability_callout';
import { PlatformFilter } from './mobile/platform_filter';
import {
  applicationsMatching,
  filterApplications,
  isMobileApplication,
  isWebApplication,
  mobileApplicationsMatching,
} from './utils/filter_applications';
import { ingestChartPoints, toIngestLookup, totalIngest } from './utils/ingest';
import {
  pageLoadsOfSources,
  sessionsOfSource,
  summarizeApplications,
} from './utils/summarize_applications';
import type { IngestSummary } from './web/applications_summary_panel';
import { ApplicationsSummaryPanel } from './web/applications_summary_panel';
import { IngestChart } from './web/ingest_chart';
import { PageLoadsChart } from './web/page_loads_chart';
import { SessionsSourceStatus } from './web/sessions_source_status';
import { SourceFilter } from './web/source_filter';
import {
  PartiallyAvailableSourcesCallOut,
  UnavailableSourcesCallOut,
} from './web/sources_callouts';
import { useWebVisibleColumns, WebApplicationsTable } from './web/web_applications_table';

const SEARCH_PLACEHOLDER = i18n.translate(
  'xpack.digitalExperience.applications.searchPlaceholder',
  { defaultMessage: 'Search applications' }
);

const NO_MATCHES_MESSAGE = i18n.translate('xpack.digitalExperience.applications.noMatches', {
  defaultMessage: 'No applications match the search or the source.',
});

const NO_MOBILE_MATCHES_MESSAGE = i18n.translate(
  'xpack.digitalExperience.applications.mobile.noMatches',
  { defaultMessage: 'No mobile applications match the search or the platform.' }
);

const LOADING_MESSAGE = i18n.translate('xpack.digitalExperience.applications.loading', {
  defaultMessage: 'Loading applications…',
});

const noApplicationsPrompt = (
  <EuiEmptyPrompt
    data-test-subj="digitalExperienceApplicationsEmpty"
    iconType="package"
    title={
      <h2>
        {i18n.translate('xpack.digitalExperience.applications.empty.title', {
          defaultMessage: 'No applications found',
        })}
      </h2>
    }
    body={
      <p>
        {i18n.translate('xpack.digitalExperience.applications.empty.body', {
          defaultMessage:
            'There are no monitored applications for the selected time range. Try a wider time range or instrument an application.',
        })}
      </p>
    }
    actions={
      <EuiLink
        data-test-subj="digitalExperienceApplicationsDocsLink"
        {...getEbtProps({
          action: EBT_CLICK_ACTIONS.ADD_DATA,
          element: APPLICATIONS_LIST_EBT_ELEMENTS.DOCS_LINK,
        })}
        href={EDOT_BROWSER_DOCS_URL}
        target="_blank"
        external
      >
        {i18n.translate('xpack.digitalExperience.applications.empty.docsLink', {
          defaultMessage: 'Instrument an application with EDOT Browser',
        })}
      </EuiLink>
    }
  />
);

const ShowAllEnvironmentsButton = ({
  onShowAllEnvironments,
}: {
  onShowAllEnvironments: () => void;
}) => (
  <EuiButton
    data-test-subj="digitalExperienceShowAllEnvironments"
    {...getEbtProps({
      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
      element: APPLICATIONS_LIST_EBT_ELEMENTS.SHOW_ALL_ENVIRONMENTS,
    })}
    onClick={onShowAllEnvironments}
  >
    {i18n.translate('xpack.digitalExperience.applications.emptyInEnvironment.showAll', {
      defaultMessage: 'Show all environments',
    })}
  </EuiButton>
);

const NoApplicationsInEnvironmentPrompt = ({
  onShowAllEnvironments,
}: {
  onShowAllEnvironments: () => void;
}) => (
  <EuiEmptyPrompt
    data-test-subj="digitalExperienceApplicationsEmptyInEnvironment"
    iconType="filter"
    title={
      <h2>
        {i18n.translate('xpack.digitalExperience.applications.emptyInEnvironment.title', {
          defaultMessage: 'No applications in this environment',
        })}
      </h2>
    }
    body={
      <p>
        {i18n.translate('xpack.digitalExperience.applications.emptyInEnvironment.body', {
          defaultMessage:
            'There are no monitored applications in the selected environment for this time range.',
        })}
      </p>
    }
    actions={<ShowAllEnvironmentsButton onShowAllEnvironments={onShowAllEnvironments} />}
  />
);

const MOBILE_UNAVAILABLE_TITLE = i18n.translate(
  'xpack.digitalExperience.applications.mobileUnavailable.title',
  { defaultMessage: 'Could not load the mobile applications' }
);

const MOBILE_UNAVAILABLE_ERROR = new Error(
  i18n.translate('xpack.digitalExperience.applications.mobileUnavailable.body', {
    defaultMessage: 'The other applications loaded, but the mobile data could not be read.',
  })
);

const WEB_UNAVAILABLE_TITLE = i18n.translate(
  'xpack.digitalExperience.applications.webUnavailable.title',
  { defaultMessage: 'Could not load the web applications' }
);

const WEB_UNAVAILABLE_ERROR = new Error(
  i18n.translate('xpack.digitalExperience.applications.webUnavailable.body', {
    defaultMessage: 'The web application data could not be read from every source.',
  })
);

const NO_MOBILE_APPLICATIONS_TITLE = i18n.translate(
  'xpack.digitalExperience.applications.mobileEmpty.title',
  { defaultMessage: 'No mobile applications found' }
);

const NO_READABLE_MOBILE_APPLICATIONS_TITLE = i18n.translate(
  'xpack.digitalExperience.applications.mobileUnreadableData.title',
  { defaultMessage: 'No mobile applications in the indices you can read' }
);

const NO_MOBILE_APPLICATIONS_BODY = i18n.translate(
  'xpack.digitalExperience.applications.mobileEmpty.body',
  {
    defaultMessage:
      'There is no EDOT Android or EDOT iOS data for the selected time range. Try a wider time range or instrument a mobile application.',
  }
);

const FETCH_ERROR_TITLE = i18n.translate('xpack.digitalExperience.applications.fetchError', {
  defaultMessage: 'Could not load the applications',
});

const NO_SESSIONS_MESSAGE = i18n.translate('xpack.digitalExperience.applications.noSessions', {
  defaultMessage: 'EDOT Browser applications show up here once sessions are set up.',
});

const SESSIONS_REBUILDING_MESSAGE = i18n.translate(
  'xpack.digitalExperience.applications.sessionsRebuilding',
  { defaultMessage: 'EDOT Browser applications show up here as sessions are built.' }
);

const NO_PAGE_LOADS: Pick<PageLoadsOverTime, ApplicationSource> = { otel: [], classic: [] };

const APPLICATION_TYPE_LABELS: Record<ApplicationType, string> = {
  web: i18n.translate('xpack.digitalExperience.applications.tab.web', { defaultMessage: 'Web' }),
  mobile: i18n.translate('xpack.digitalExperience.applications.tab.mobile', {
    defaultMessage: 'Mobile',
  }),
};

export function ApplicationsListPage() {
  const { ux } = useKibanaServices();
  const { timeRange, setTimeRange } = useTimeRange();
  const formatters = useFormatters();
  const { timeZone } = formatters;
  const { environment, setEnvironment } = useEnvironment();
  const { sourceFilter, setSourceFilter } = useSourceFilter();
  const { platformFilter, setPlatformFilter } = usePlatformFilter();
  const { applicationType, setApplicationType } = useApplicationType();
  const [search, setSearch] = useState('');
  const searchTerm = search.trim();

  const apiClient = useApiClient();

  const {
    value: response,
    loading,
    error,
    refresh,
  } = useAbortableAsync(
    async ({ signal }) => {
      return apiClient.fetch('GET /internal/digital_experience/applications', {
        signal,
        params: { query: toTimeRangeQuery(timeRange, environment, timeZone) },
      });
    },
    [apiClient, timeRange, environment, timeZone],
    { unsetValueOnError: true }
  );
  // Nothing has been fetched before the first request starts.
  const isLoading = loading || (!response && !error);

  const hasWebApplications = response?.applications.some(isWebApplication) ?? false;
  const hasMobileApplications = response?.applications.some(isMobileApplication) ?? false;
  const unavailableSources = response?.unavailableSources ?? [];
  const hasWebFailures = unavailableSources.length > 0;
  const typeWithData =
    !hasWebApplications && !hasWebFailures && hasMobileApplications
      ? APPLICATION_TYPE.mobile
      : APPLICATION_TYPE.web;
  const selectedType = applicationType ?? typeWithData;
  const isMobileTab = selectedType === APPLICATION_TYPE.mobile;

  // Apart from the list, which shows its rows without waiting, and for the shown tab only: ingest
  // counts every document of the time range. Each value keeps what it was fetched for, so the rows
  // never show the estimates of another range, environment or tab while the next ones load.
  const ingestKey = JSON.stringify([timeRange, environment, timeZone, selectedType]);
  const {
    value: ingestValue,
    loading: ingestLoading,
    error: ingestError,
    refresh: refreshIngest,
  } = useAbortableAsync(
    async ({ signal }) => ({
      key: ingestKey,
      response: await apiClient.fetch('GET /internal/digital_experience/applications/ingest', {
        signal,
        params: {
          query: {
            ...toTimeRangeQuery(timeRange, environment, timeZone),
            applicationType: selectedType,
          },
        },
      }),
    }),
    [apiClient, ingestKey, timeRange, environment, timeZone, selectedType],
    { unsetValueOnError: true }
  );
  const ingestResponse = ingestValue?.key === ingestKey ? ingestValue.response : undefined;
  const isIngestLoading = ingestLoading || (!ingestResponse && !ingestError);
  const ingestState = useMemo<IngestColumnState>(
    () => ({
      lookup: ingestResponse ? toIngestLookup(ingestResponse) : undefined,
      isLoading: isIngestLoading,
      notes: [
        ...(ingestResponse?.missingPrivileges ? [INGEST_MISSING_PRIVILEGES_LABEL] : []),
        ...(ingestResponse?.skippedRemoteIndices ? [INGEST_REMOTE_LABEL] : []),
        ...(ingestError || ingestResponse?.hasFailures ? [INGEST_FAILED_LABEL] : []),
      ],
    }),
    [ingestResponse, isIngestLoading, ingestError]
  );

  // Sessions are web only, so the Mobile tab the URL picks requests no status; the one the list
  // opens by itself does, to fetch again once sessions are built
  const {
    status: sessionsStatus,
    refresh: refreshSessionsStatus,
    enable: enableSessions,
    enabling: enablingSessions,
    enableError: enableSessionsError,
  } = useSessionsStatus({ enabled: applicationType !== APPLICATION_TYPE.mobile });
  // Once sessions are set up and built, the list has applications it was fetched without.
  const sessionsReady = sessionsStatus
    ? sessionsStatus.installed && !sessionsStatus.rebuilding
    : undefined;
  // Unknown on the Mobile tab the URL picks, where sessions may still need setting up
  const mayNeedSessionsSetup =
    sessionsReady === false ||
    (sessionsReady === undefined && applicationType === APPLICATION_TYPE.mobile);
  const wereSessionsReady = useRef(sessionsReady);
  useEffect(() => {
    if (wereSessionsReady.current === false && sessionsReady) {
      refresh();
    }
    wereSessionsReady.current = sessionsReady;
  }, [sessionsReady, refresh]);

  // Serverless has no ux plugin and no Classic RUM data; known on the first render, so the filter
  // row doesn't change once the data loads.
  const canFilterBySource = ux !== undefined;
  const mobileAvailability = response?.mobileAvailability ?? 'complete';
  // Nothing matched in the indices the user can read, without full access: the prompt says so in
  // place of the setup docs or the environment's empty state, and of the partial access warning.
  const showsMobileUnreadableDataPrompt =
    mobileAvailability === 'partial' && !hasMobileApplications;
  // Web and mobile applications have their own tab when both have something to show (web rows, a
  // web retry or sessions maybe still to set up or build, and mobile rows), for the mobile retry or
  // unreadable data prompt whatever the web, and
  // when the URL picks the type without data, e.g. for the mobile setup docs, with a tab back. The
  // type that alone has data shows no empty tab, e.g. back from a mobile application.
  const showsTabs =
    mobileAvailability === 'unavailable' ||
    showsMobileUnreadableDataPrompt ||
    ((hasWebApplications || hasWebFailures || mayNeedSessionsSetup) && hasMobileApplications) ||
    (response !== undefined && applicationType !== undefined && applicationType !== typeWithData);
  // A refresh checks the sessions status again, on the Web tab only: sessions are web only
  const refreshAll = useCallback(() => {
    refresh();
    refreshIngest();
    if (!isMobileTab) {
      refreshSessionsStatus();
    }
  }, [refresh, refreshIngest, refreshSessionsStatus, isMobileTab]);
  // A filter in the URL is ignored where its control isn't shown, so it can't hide rows, narrow the
  // other tab's count or follow its links: the source only on the Web tab (and not on serverless),
  // the platform only on the Mobile tab, whatever a shared link or a link back carries.
  const selectedSource = canFilterBySource && !isMobileTab ? sourceFilter : undefined;
  const selectedPlatform = isMobileTab ? platformFilter : undefined;

  const mobileItems = useMemo(
    () =>
      mobileApplicationsMatching({
        applications: response?.applications ?? [],
        search,
        platform: selectedPlatform,
      }),
    [response, selectedPlatform, search]
  );

  // Only the EDOT Browser applications are read from the sessions.
  const showsSessionsStatus =
    sessionsStatus && !isMobileTab && selectedSource !== APPLICATION_SOURCE.classic;

  const items = useMemo(
    () =>
      filterApplications({
        applications: response?.applications ?? [],
        source: selectedSource,
        search,
      }),
    [response, selectedSource, search]
  );

  // The summary and the chart cover the same rows: every source's, without the search, which only
  // narrows the table.
  const summarizedApplications = useMemo(
    () =>
      applicationsMatching({
        applications: response?.applications ?? [],
        source: selectedSource,
        search: '',
      }),
    [response, selectedSource]
  );
  const summary = useMemo(
    () => summarizeApplications(summarizedApplications),
    [summarizedApplications]
  );
  const ingestSummary = useMemo<IngestSummary>(
    () => ({
      // The Web tab's: mobile applications are EDOT data too, but have their own tab.
      bytes: totalIngest(ingestState.lookup, summarizedApplications.filter(isWebApplication)),
      isLoading: ingestState.isLoading,
      notes: ingestState.notes,
    }),
    [ingestState, summarizedApplications]
  );
  const ingestChartData = useMemo(
    () => (ingestResponse ? ingestChartPoints(ingestResponse.overTime, selectedSource) : []),
    [ingestResponse, selectedSource]
  );
  const pageLoadsOfResponse = response?.pageLoadsOverTime ?? NO_PAGE_LOADS;
  const pageLoadsOverTime = useMemo(
    () => pageLoadsOfSources(pageLoadsOfResponse, selectedSource),
    [pageLoadsOfResponse, selectedSource]
  );
  const sessionsOverTime = useMemo(
    () => sessionsOfSource(response?.sessionsOverTime ?? null, selectedSource),
    [response, selectedSource]
  );
  const partiallyAvailableSources = response?.partiallyAvailableSources ?? [];

  const { optionalColumns, visibleColumns, setVisibleColumns } = useWebVisibleColumns();
  const showClassicData = useCallback(
    () => setSourceFilter(APPLICATION_SOURCE.classic),
    [setSourceFilter]
  );

  const getLoadingOrErrorMessage = () => {
    if (isLoading) {
      return LOADING_MESSAGE;
    }
    if (error) {
      return (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceApplicationsError"
          retryDataTestSubj="digitalExperienceApplicationsRetry"
          retryEbtElement={APPLICATIONS_LIST_EBT_ELEMENTS.RETRY}
          title={FETCH_ERROR_TITLE}
          error={error}
          onRetry={refresh}
        />
      );
    }
    return undefined;
  };

  const noApplicationsInEnvironmentPrompt = (
    <NoApplicationsInEnvironmentPrompt onShowAllEnvironments={() => setEnvironment(undefined)} />
  );

  /** Any web application means the filters hide it. */
  const getWebNoItemsMessage = () => {
    const loadingOrError = getLoadingOrErrorMessage();
    if (loadingOrError) {
      return loadingOrError;
    }
    if (hasWebApplications) {
      return NO_MATCHES_MESSAGE;
    }
    // A web search failed while the others loaded: a retry, not the setup docs.
    if (hasWebFailures) {
      return (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceWebApplicationsError"
          retryDataTestSubj="digitalExperienceWebApplicationsRetry"
          retryEbtElement={APPLICATIONS_LIST_EBT_ELEMENTS.RETRY}
          title={WEB_UNAVAILABLE_TITLE}
          error={WEB_UNAVAILABLE_ERROR}
          onRetry={refresh}
        />
      );
    }
    // The callout above says why and what to do.
    if (showsSessionsStatus && !sessionsStatus.installed) {
      return NO_SESSIONS_MESSAGE;
    }
    if (showsSessionsStatus && sessionsStatus.rebuilding) {
      return SESSIONS_REBUILDING_MESSAGE;
    }
    return environment ? noApplicationsInEnvironmentPrompt : noApplicationsPrompt;
  };

  /** Only mobile applications count: without them it links to the mobile setup docs. */
  const getMobileNoItemsMessage = () => {
    const loadingOrError = getLoadingOrErrorMessage();
    if (loadingOrError) {
      return loadingOrError;
    }
    // The mobile search failed while the others loaded: a retry, not the setup docs.
    if (mobileAvailability === 'unavailable') {
      return (
        <LoadErrorPrompt
          data-test-subj="digitalExperienceMobileApplicationsError"
          retryDataTestSubj="digitalExperienceMobileApplicationsRetry"
          retryEbtElement={APPLICATIONS_LIST_EBT_ELEMENTS.RETRY}
          title={MOBILE_UNAVAILABLE_TITLE}
          error={MOBILE_UNAVAILABLE_ERROR}
          onRetry={refresh}
        />
      );
    }
    if (hasMobileApplications) {
      return NO_MOBILE_MATCHES_MESSAGE;
    }
    if (showsMobileUnreadableDataPrompt) {
      return (
        <MobileUnreadableDataPrompt
          data-test-subj="digitalExperienceMobileApplicationsUnreadableData"
          title={NO_READABLE_MOBILE_APPLICATIONS_TITLE}
          isFiltered={environment !== undefined}
          actions={
            environment ? (
              <ShowAllEnvironmentsButton onShowAllEnvironments={() => setEnvironment(undefined)} />
            ) : undefined
          }
        />
      );
    }
    if (environment) {
      return noApplicationsInEnvironmentPrompt;
    }
    return (
      <MobileOnboardingPrompt
        data-test-subj="digitalExperienceMobileApplicationsEmpty"
        title={NO_MOBILE_APPLICATIONS_TITLE}
        body={NO_MOBILE_APPLICATIONS_BODY}
      />
    );
  };

  return (
    <>
      <AppHeader title={APPLICATIONS_LABEL} />
      <EuiPageSection paddingSize="m" restrictWidth={false}>
        <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
          {showsTabs && (
            // As wide as the tabs at least, so the date picker wraps under them rather than squeeze them.
            <EuiFlexItem grow css={{ flexBasis: 'auto' }}>
              {/* Without the border, which would end at the date picker rather than the row. */}
              <EuiTabs bottomBorder={false} data-test-subj="digitalExperienceApplicationTypeTabs">
                {APPLICATION_TYPES.map((type) => (
                  <EuiTab
                    key={type}
                    data-test-subj={`digitalExperienceApplicationTypeTab-${type}`}
                    {...getEbtProps({
                      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                      element: APPLICATIONS_LIST_EBT_ELEMENTS.APPLICATION_TYPE_TAB,
                    })}
                    isSelected={type === selectedType}
                    onClick={() => setApplicationType(type)}
                    append={
                      <EuiNotificationBadge color="subdued">
                        {type === APPLICATION_TYPE.mobile ? mobileItems.length : items.length}
                      </EuiNotificationBadge>
                    }
                  >
                    {APPLICATION_TYPE_LABELS[type]}
                  </EuiTab>
                ))}
              </EuiTabs>
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false} css={{ marginInlineStart: 'auto' }}>
            <TimeRangePicker onRefresh={refreshAll} />
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="m" />
        {showsSessionsStatus && (
          <SessionsSourceStatus
            status={sessionsStatus}
            rangeStart={response?.pageLoadsOverTime.histogram.start}
            formatters={formatters}
            canEnable={sessionsStatus.canEnable}
            canManage={sessionsStatus.canManage}
            onEnable={enableSessions}
            enabling={enablingSessions}
            enableError={enableSessionsError}
          />
        )}
        {!isMobileTab && unavailableSources.length > 0 && (
          <>
            <UnavailableSourcesCallOut sources={unavailableSources} />
            <EuiSpacer size="m" />
          </>
        )}
        {!isMobileTab && partiallyAvailableSources.length > 0 && (
          <>
            <PartiallyAvailableSourcesCallOut sources={partiallyAvailableSources} />
            <EuiSpacer size="m" />
          </>
        )}
        {isMobileTab && mobileAvailability !== 'complete' && !showsMobileUnreadableDataPrompt && (
          <>
            <MobileAvailabilityCallOut availability={mobileAvailability} />
            <EuiSpacer size="m" />
          </>
        )}
        {!isMobileTab && (
          <>
            <ApplicationsSummaryPanel
              summary={summary}
              isLoading={isLoading}
              ingest={ingestSummary}
            />
            <EuiSpacer size="m" />
            <EuiFlexGroup gutterSize="m">
              <EuiFlexItem>
                <PageLoadsChart
                  pageLoads={pageLoadsOverTime}
                  sessions={sessionsOverTime}
                  histogram={response?.pageLoadsOverTime.histogram}
                  isLoading={isLoading}
                  onTimeRangeSelect={setTimeRange}
                />
              </EuiFlexItem>
              <EuiFlexItem>
                <IngestChart
                  points={ingestChartData}
                  histogram={ingestResponse?.overTime.histogram}
                  isLoading={isIngestLoading}
                  notes={ingestState.notes}
                  onTimeRangeSelect={setTimeRange}
                />
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiSpacer size="m" />
          </>
        )}
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiFilterGroup>
              <EnvironmentFilter
                environments={response?.environments ?? []}
                selected={environment}
                onChange={setEnvironment}
                isLoading={isLoading}
              />
              {!isMobileTab && canFilterBySource && (
                <SourceFilter selected={sourceFilter} onChange={setSourceFilter} />
              )}
              {isMobileTab && (
                <PlatformFilter selected={platformFilter} onChange={setPlatformFilter} />
              )}
            </EuiFilterGroup>
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiFieldSearch
              fullWidth
              data-test-subj="digitalExperienceApplicationsSearch"
              placeholder={SEARCH_PLACEHOLDER}
              aria-label={SEARCH_PLACEHOLDER}
              value={search}
              onChange={({ target: { value } }) => setSearch(value)}
              isClearable
            />
          </EuiFlexItem>
          {!isMobileTab && (
            <EuiFlexItem grow={false}>
              <ColumnSelector
                columns={optionalColumns}
                visibleColumns={visibleColumns}
                onChange={setVisibleColumns}
              />
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        <EuiSpacer size="m" />
        {isMobileTab ? (
          <MobileApplicationsTable
            items={mobileItems}
            searchTerm={searchTerm}
            isLoading={isLoading}
            noItemsMessage={getMobileNoItemsMessage()}
            ingest={ingestState}
          />
        ) : (
          <WebApplicationsTable
            items={items}
            searchTerm={searchTerm}
            isLoading={isLoading}
            noItemsMessage={getWebNoItemsMessage()}
            visibleColumns={visibleColumns}
            onShowClassicData={showClassicData}
            ingest={ingestState}
          />
        )}
      </EuiPageSection>
    </>
  );
}
