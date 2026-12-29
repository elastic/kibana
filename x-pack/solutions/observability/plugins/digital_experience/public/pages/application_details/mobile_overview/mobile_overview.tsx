/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import type { ReactNode } from 'react';
import { orderBy } from 'lodash';
import {
  EuiEmptyPrompt,
  EuiFlexGrid,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import { KbnWarningCallout } from '@kbn/ui-callout';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  MOBILE_APPLICATION_EBT_ELEMENTS,
} from '../../../ebt_constants';
import { MobileOnboardingPrompt } from '../../../components/mobile_onboarding_prompt';
import { MobileUnreadableDataPrompt } from '../../../components/mobile_unreadable_data_prompt';
import { LoadErrorPrompt } from '../../../components/load_error_prompt';
import { useEnvironment } from '../../../hooks/use_environment';
import { useDateRange } from '../../../hooks/use_date_range';
import { useFormatters, type Formatters } from '../../../hooks/use_formatters';
import { useMobileFilters } from '../../../hooks/use_mobile_filters';
import { useQueryParam } from '../../../hooks/use_query_param';
import { CreateAlertIconButton } from '../../alerts/create_alert_icon_button';
import {
  COMPARE_LABEL,
  MOBILE_CRASH_FREE_SESSIONS_DESCRIPTION,
  MOBILE_CRASH_FREE_USERS_DESCRIPTION,
  MOBILE_CRASH_RATE_DESCRIPTION,
  MOBILE_ERROR_RATE_DESCRIPTION,
  MOBILE_USERS_DESCRIPTION,
} from '../../../labels';
import { ComparedKpiPanel } from '../../../components/compared_kpi_panel';
import { ExperienceScoreInfo } from '../../../components/experience_info';
import { ExperienceScore } from '../../../components/apdex_score';
import { experienceCountsLabel, NO_SCORE_LABEL } from '../../../labels';
import { experienceSessions } from '../../../../common/experience_score';
import { ApplicationSloChips } from '../../slos/application_slo_chips';
import { useApplicationSlos } from '../../slos/use_application_slos';
import type { ComparedKpiPanelProps } from '../../../components/compared_kpi_panel';
import {
  FILTER_VALUE_CAP,
  partitionFilterValues,
  toggleFilterValue,
} from '../../../../common/filter_values';
import { START_TYPE_LIST, type StartType } from '../../../../common/mobile/app_starts';
import { toMobileAlertScope } from '../../../../common/mobile/mobile_filters';
import type { MobileKpisResponse } from '../../../../common/types/mobile';
import { formatDurationMs } from '../../../utils/format_duration';
import { APP_START_TITLES, NO_APP_STARTS_LABEL, appStartTooltip } from './app_start_labels';
import { Performance } from './performance/performance';
import { useMobileAppStarts } from './performance/use_mobile_app_starts';
import { useMobileRendering } from './performance/use_mobile_rendering';
import { isEmptyViews, Views } from './views/views';
import { useMobileViews, type MobileViewsState } from './views/use_mobile_views';
import { ReleaseHealth } from './release_health/release_health';
import { useMobileReleases } from './release_health/use_mobile_releases';
import { Stability } from './stability/stability';
import { useMobileCrashRate } from './stability/use_mobile_crash_rate';
import { useMobileFreezeRates } from './stability/use_mobile_freeze_rates';
import { useMobileFreezes } from './stability/use_mobile_freezes';
import { MobileToolbar, useMobileFilterState } from './mobile_toolbar';
import { useMobileKuery } from './use_mobile_kuery';
import { MobileSummariesCallout } from './mobile_summaries_callout';
import { FilterOptionsErrorCallout } from './filter_options_error_callout';
import { useMobileFilterOptions } from './use_mobile_filter_options';
import { useMobileSummariesReady } from './use_mobile_summaries_ready';
import type { MobileKpisState } from './use_mobile_kpis';

const APP_START_KPIS = { cold: 'coldStart', warm: 'warmStart' } as const;

const APP_START_TEST_SUBJECTS: Readonly<Record<StartType, string>> = {
  cold: 'digitalExperienceMobileKpiColdStart',
  warm: 'digitalExperienceMobileKpiWarmStart',
};

type MobileKpi =
  | 'sessions'
  | 'users'
  | 'crashRate'
  | 'crashFreeSessions'
  | 'crashFreeUsers'
  | 'experienceScore'
  | 'errorRate'
  | 'failedHttpRequests'
  | 'requestLatency'
  | (typeof APP_START_KPIS)[StartType];

/** The KPI tiles, in order, the average cold and warm start last. */
const MOBILE_KPIS: ReadonlyArray<
  Pick<
    ComparedKpiPanelProps,
    'title' | 'changeUnit' | 'higherIsBetter' | 'emptyLabel' | 'data-test-subj'
  > & {
    kpi: MobileKpi;
    /**
     * How the value is calculated, or a function of the response, e.g. to name the samples. Left
     * out with `infoAction`, which the tile shows in its place.
     */
    tooltip?: string | ((kpis: MobileKpisResponse | undefined, isComparing: boolean) => string);
    /** A richer explanation, e.g. a popover, in place of the tooltip. */
    infoAction?: ReactNode;
    /** The user's number format unless set. */
    formatValue?: (formatters: Formatters) => (value: number) => string;
    /** Renders the current value in place of `formatValue`, e.g. colored by its rating. */
    renderValue?: (kpis: MobileKpisResponse | undefined) => (value: number) => ReactNode;
    /** A line under the value. */
    footer?: (kpis: MobileKpisResponse | undefined) => ReactNode;
  }
> = [
  {
    kpi: 'experienceScore',
    'data-test-subj': 'digitalExperienceMobileKpiExperienceScore',
    title: i18n.translate('xpack.digitalExperience.mobile.kpi.sessionApdexLabel', {
      defaultMessage: 'Session Apdex',
    }),
    infoAction: <ExperienceScoreInfo applicationType="mobile" />,
    changeUnit: 'score',
    higherIsBetter: true,
    emptyLabel: NO_SCORE_LABEL,
    formatValue:
      ({ formatDecimal }) =>
      (score) =>
        formatDecimal(score, 2),
    renderValue: (kpis) => (score) => (
      <ExperienceScore
        score={score}
        samples={kpis ? experienceSessions(kpis.experienceCounts) : 0}
      />
    ),
    footer: (kpis) =>
      kpis && experienceSessions(kpis.experienceCounts) > 0 ? (
        <EuiText
          size="xs"
          color="subdued"
          data-test-subj="digitalExperienceMobileKpiExperienceScoreCounts"
        >
          {experienceCountsLabel(kpis.experienceCounts)}
        </EuiText>
      ) : undefined,
  },
  {
    kpi: 'sessions',
    'data-test-subj': 'digitalExperienceMobileKpiSessions',
    title: i18n.translate('xpack.digitalExperience.mobile.kpi.sessions', {
      defaultMessage: 'Sessions',
    }),
    tooltip: i18n.translate('xpack.digitalExperience.mobile.kpi.sessionsTooltip', {
      defaultMessage: 'Distinct session.id values in the time range.',
    }),
    changeUnit: 'relative',
  },
  {
    kpi: 'users',
    'data-test-subj': 'digitalExperienceMobileKpiUsers',
    title: i18n.translate('xpack.digitalExperience.mobile.kpi.users', {
      defaultMessage: 'Users',
    }),
    tooltip: MOBILE_USERS_DESCRIPTION,
    changeUnit: 'relative',
  },
  {
    kpi: 'crashRate',
    'data-test-subj': 'digitalExperienceMobileKpiCrashRate',
    title: i18n.translate('xpack.digitalExperience.mobile.kpi.crashRateLabel', {
      defaultMessage: 'Crash rate',
    }),
    tooltip: MOBILE_CRASH_RATE_DESCRIPTION,
    changeUnit: 'percentagePoints',
    higherIsBetter: false,
    formatValue: ({ formatPrecisePercent }) => formatPrecisePercent,
  },
  {
    kpi: 'crashFreeSessions',
    'data-test-subj': 'digitalExperienceMobileKpiCrashFreeSessions',
    title: i18n.translate('xpack.digitalExperience.mobile.kpi.crashFreeSessionsLabel', {
      defaultMessage: 'Crash-free sessions',
    }),
    tooltip: MOBILE_CRASH_FREE_SESSIONS_DESCRIPTION,
    changeUnit: 'percentagePoints',
    higherIsBetter: true,
    formatValue: ({ formatPrecisePercent }) => formatPrecisePercent,
  },
  {
    kpi: 'crashFreeUsers',
    'data-test-subj': 'digitalExperienceMobileKpiCrashFreeUsers',
    title: i18n.translate('xpack.digitalExperience.mobile.kpi.crashFreeUsersLabel', {
      defaultMessage: 'Crash-free users',
    }),
    tooltip: MOBILE_CRASH_FREE_USERS_DESCRIPTION,
    changeUnit: 'percentagePoints',
    higherIsBetter: true,
    formatValue: ({ formatPrecisePercent }) => formatPrecisePercent,
  },
  {
    kpi: 'errorRate',
    'data-test-subj': 'digitalExperienceMobileKpiErrorRate',
    title: i18n.translate('xpack.digitalExperience.mobile.kpi.errorRate', {
      defaultMessage: 'Error rate',
    }),
    tooltip: MOBILE_ERROR_RATE_DESCRIPTION,
    changeUnit: 'relative',
    higherIsBetter: false,
    formatValue: ({ formatErrorRate }) => formatErrorRate,
  },
  {
    kpi: 'failedHttpRequests',
    'data-test-subj': 'digitalExperienceMobileKpiFailedHttpRequests',
    title: i18n.translate('xpack.digitalExperience.mobile.kpi.failedHttpRequests', {
      defaultMessage: 'Failed HTTP requests',
    }),
    tooltip: i18n.translate('xpack.digitalExperience.mobile.kpi.failedHttpRequestsTooltip', {
      defaultMessage:
        'The share of the HTTP requests with a known outcome (a status code, or an error status) that failed, in the sessions of the time range: a 4xx or 5xx status, or no status with an error, as the Network tab counts them. A session that overlaps the time range counts all of its requests.',
    }),
    changeUnit: 'percentagePoints',
    higherIsBetter: false,
    formatValue: ({ formatPrecisePercent }) => formatPrecisePercent,
  },
  {
    kpi: 'requestLatency',
    'data-test-subj': 'digitalExperienceMobileKpiRequestLatency',
    title: i18n.translate('xpack.digitalExperience.mobile.kpi.requestLatency', {
      defaultMessage: 'Avg request latency',
    }),
    tooltip: i18n.translate('xpack.digitalExperience.mobile.kpi.requestLatencyTooltip', {
      defaultMessage:
        'The average duration of the HTTP requests in the sessions of the time range, each request once. A session that overlaps the time range counts all of its requests.',
    }),
    changeUnit: 'relative',
    higherIsBetter: false,
    formatValue: () => formatDurationMs,
  },
  ...START_TYPE_LIST.map((startType) => ({
    kpi: APP_START_KPIS[startType],
    'data-test-subj': APP_START_TEST_SUBJECTS[startType],
    title: APP_START_TITLES[startType],
    tooltip: (kpis: MobileKpisResponse | undefined, isComparing: boolean) => {
      const start = kpis?.[APP_START_KPIS[startType]];
      return appStartTooltip(
        startType,
        start?.count ?? 0,
        isComparing ? start?.previousCount : undefined
      );
    },
    emptyLabel: NO_APP_STARTS_LABEL,
    changeUnit: 'relative' as const,
    higherIsBetter: false,
    formatValue: () => formatDurationMs,
  })),
];

const HEALTH_SUMMARY_TITLE = i18n.translate('xpack.digitalExperience.mobile.healthSummary.title', {
  defaultMessage: 'Health summary',
});

const CompareSwitch = ({
  isComparing,
  onToggle,
}: {
  isComparing: boolean;
  onToggle: () => void;
}) => (
  <EuiSwitch
    compressed
    label={COMPARE_LABEL}
    checked={isComparing}
    onChange={onToggle}
    data-test-subj="digitalExperienceMobileCompareToggle"
    {...getEbtProps({
      action: DIGITAL_EXPERIENCE_EBT_ACTIONS.TOGGLE_COMPARE,
      element: MOBILE_APPLICATION_EBT_ELEMENTS.COMPARE_TOGGLE,
    })}
  />
);

const LOAD_ERROR_TITLE = i18n.translate('xpack.digitalExperience.mobile.loadError', {
  defaultMessage: 'Could not load the mobile application',
});

const PARTIAL_ACCESS_TITLE = i18n.translate('xpack.digitalExperience.mobile.partialAccess', {
  defaultMessage:
    "You can't read all of the mobile indices, so these values may be missing some data. Ask an administrator for read access to them.",
});

const UNREADABLE_DATA_TITLE = i18n.translate(
  'xpack.digitalExperience.mobile.unreadableData.title',
  {
    defaultMessage: 'No mobile data for this application in the indices you can read',
  }
);

const NO_DATA_TITLE = i18n.translate('xpack.digitalExperience.mobile.empty.title', {
  defaultMessage: 'No mobile data for this application',
});

const NO_DATA_BODY = i18n.translate('xpack.digitalExperience.mobile.empty.body', {
  defaultMessage:
    'There is no data from EDOT Android or EDOT iOS for this application in the selected time range and filters. Try a wider time range, or instrument the application.',
});

const NO_MATCHES_TITLE = i18n.translate('xpack.digitalExperience.mobile.noMatches.title', {
  defaultMessage: 'No mobile data matches the filters',
});

const SUMMARIES_NOT_READY_BODY = i18n.translate(
  'xpack.digitalExperience.mobile.summariesNotReady.body',
  { defaultMessage: 'This application’s data shows up here as its mobile sessions are built.' }
);

const NO_MATCHES_BODY = i18n.translate('xpack.digitalExperience.mobile.noMatches.body', {
  defaultMessage:
    'No mobile data for this application matches the selected environment and filters. Clear the filters, or try a wider time range.',
});

/**
 * The Overview of a mobile application's page, all its platforms: the toolbar its tabs share, the
 * health summary, the release health, the stability and the performance. The sibling issues add
 * their sections as they fill them.
 */
export function MobileOverview({
  serviceName,
  kpisState: { kpis, currentKpis, isLoading, error, refresh: refreshKpis },
}: {
  serviceName: string;
  /** Fetched by the page, whose header shows its platforms. */
  kpisState: MobileKpisState;
}) {
  // Fetched here, so only the Overview runs its queries; the toolbar's refresh reloads them with the KPIs.
  const releasesState = useMobileReleases(serviceName);
  const crashRateState = useMobileCrashRate(serviceName);
  const freezesState = useMobileFreezes(serviceName);
  const freezeRatesState = useMobileFreezeRates(serviceName);
  const appStartsState = useMobileAppStarts(serviceName);
  const renderingState = useMobileRendering(serviceName);
  const viewsState = useMobileViews(serviceName);
  const {
    options: filterOptions,
    isLoading: areFilterOptionsLoading,
    error: filterOptionsError,
    refresh: refreshFilterOptions,
  } = useMobileFilterOptions(serviceName);
  const { status: summariesStatus, refresh: refreshSummariesStatus } = useMobileSummariesReady();
  const { slos, refresh: refreshSlos } = useApplicationSlos(serviceName);
  const refresh = () => {
    refreshKpis();
    refreshSlos();
    refreshFilterOptions();
    refreshSummariesStatus();
    releasesState.refresh();
    crashRateState.refresh();
    freezesState.refresh();
    freezeRatesState.refresh();
    appStartsState.refresh();
    renderingState.refresh();
    viewsState.refresh();
  };
  const formatters = useFormatters();
  const { formatNumber } = formatters;
  const { environment } = useEnvironment();
  // In the URL, so a reload or a shared link keeps them; the toolbar sets the filters.
  const { filters, setFilter } = useMobileFilters();
  const { kuery } = useMobileKuery('overview');
  const alertScope = toMobileAlertScope(filters, kuery);
  const { value: compare, setValue: setCompare } = useQueryParam('compare');
  const isComparing = compare === 'true';
  const { start: rangeStart } = useDateRange();
  const healthSummaryTitleId = useGeneratedHtmlId({ prefix: 'healthSummaryTitle' });
  const releaseOptions = filterOptions?.release;
  // Every release whatever the release filter, the most used first, so colours don't change when
  // filtering; the picker lists them newest first.
  const rankedReleases = useMemo(
    () => orderBy(releaseOptions ?? [], 'count', 'desc').map(({ key }) => key),
    [releaseOptions]
  );
  const { release: releaseValues } = filters;
  const selectedReleases = useMemo(
    () => partitionFilterValues(releaseValues ?? []).include,
    [releaseValues]
  );
  const onToggleRelease = useCallback(
    (release: string) =>
      setFilter('release', toggleFilterValue(releaseValues ?? [], release, false)),
    [releaseValues, setFilter]
  );
  const canAddRelease = (releaseValues?.length ?? 0) < FILTER_VALUE_CAP;

  const hasNoData = currentKpis !== undefined && !currentKpis.hasData;
  const areSummariesReady =
    summariesStatus === undefined || (summariesStatus.installed && !summariesStatus.rebuilding);
  const { isFiltered, clearFiltersButton } = useMobileFilterState('overview');
  // Performance holds the rendering charts, which read the raw events like Views.
  const eventPanels = (
    <>
      <Performance
        appStartsState={appStartsState}
        renderingState={renderingState}
        isQueryIgnored={Boolean(kuery)}
      />
      <EuiSpacer size="l" />
      <Views viewsState={viewsState} isQueryIgnored={Boolean(kuery)} />
    </>
  );
  // No matching sessions doesn't mean no events: the filters, the access or the summaries' own
  // range can leave the events out of the summaries. A panel still loading or failed may have
  // events too, so the setup docs wait for both panels to come back empty.
  const { views } = viewsState;
  const { rendering } = renderingState;
  const isUnsettled = (panel: Pick<MobileViewsState, 'isLoading' | 'error'>) =>
    panel.isLoading || panel.error !== undefined;
  const mayHaveEvents =
    isUnsettled(viewsState) ||
    isUnsettled(renderingState) ||
    (views !== undefined && !isEmptyViews(views)) ||
    (rendering !== undefined && rendering.points.length > 0);
  const showsEventPanels =
    Boolean(currentKpis?.isPartial) || isFiltered || !areSummariesReady || mayHaveEvents;
  const errorPrompt = error ? (
    <LoadErrorPrompt
      data-test-subj="digitalExperienceMobileKpisError"
      retryDataTestSubj="digitalExperienceMobileKpisRetry"
      retryEbtElement={MOBILE_APPLICATION_EBT_ELEMENTS.RETRY}
      title={LOAD_ERROR_TITLE}
      error={error}
      onRetry={refresh}
    />
  ) : undefined;

  return (
    <>
      <MobileToolbar
        tab="overview"
        filterOptions={filterOptions}
        environments={kpis?.environments}
        isLoading={isLoading || areFilterOptionsLoading}
        onRefresh={refresh}
      />
      <EuiSpacer size="m" />
      {slos.length > 0 && (
        <>
          <ApplicationSloChips slos={slos} serviceName={serviceName} isMobile />
          <EuiSpacer size="m" />
        </>
      )}
      <MobileSummariesCallout
        status={summariesStatus}
        rangeStart={rangeStart}
        hasNoComparison={isComparing && currentKpis?.sessions.previous === null}
      />
      {!errorPrompt && (
        <FilterOptionsErrorCallout
          error={filterOptionsError}
          isLoading={areFilterOptionsLoading}
          onRetry={refreshFilterOptions}
        />
      )}
      {!errorPrompt && !hasNoData && currentKpis?.isPartial && (
        <>
          <KbnWarningCallout
            data-test-subj="digitalExperienceMobileKpisPartialAccess"
            size="s"
            title={PARTIAL_ACCESS_TITLE}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {errorPrompt ??
        (hasNoData ? (
          <>
            {/* Without full access, the data may be in the indices the user can't read. */}
            {currentKpis?.isPartial ? (
              <MobileUnreadableDataPrompt
                data-test-subj="digitalExperienceMobileUnreadableData"
                title={UNREADABLE_DATA_TITLE}
                isFiltered={isFiltered}
                actions={clearFiltersButton}
              />
            ) : // With full access, nothing matching the filters isn't a reason to instrument the app.
            isFiltered ? (
              <EuiEmptyPrompt
                data-test-subj="digitalExperienceMobileNoMatches"
                iconType="magnify"
                titleSize="s"
                title={<h2>{NO_MATCHES_TITLE}</h2>}
                body={<p>{NO_MATCHES_BODY}</p>}
                actions={clearFiltersButton}
              />
            ) : // Not built yet: the callout above says so, rather than to instrument the app.
            !areSummariesReady ? (
              <EuiEmptyPrompt
                data-test-subj="digitalExperienceMobileSummariesNotReady"
                iconType="clock"
                titleSize="s"
                body={<p>{SUMMARIES_NOT_READY_BODY}</p>}
              />
            ) : // Events without sessions are outside the summaries, which the callout above tells.
            mayHaveEvents ? null : (
              <MobileOnboardingPrompt
                data-test-subj="digitalExperienceMobileEmpty"
                title={NO_DATA_TITLE}
                body={NO_DATA_BODY}
              />
            )}
            {/* No sessions match, but events may: the panels on them show their own states. */}
            {showsEventPanels && (
              <>
                <EuiSpacer size="l" />
                {eventPanels}
              </>
            )}
          </>
        ) : (
          <>
            <section aria-labelledby={healthSummaryTitleId}>
              <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" gutterSize="s" wrap>
                <EuiFlexItem grow={false}>
                  <EuiTitle size="s">
                    <h2 id={healthSummaryTitleId}>{HEALTH_SUMMARY_TITLE}</h2>
                  </EuiTitle>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <CompareSwitch
                    isComparing={isComparing}
                    onToggle={() => setCompare(isComparing ? undefined : 'true')}
                  />
                </EuiFlexItem>
              </EuiFlexGroup>
              <EuiSpacer size="m" />
              <EuiFlexGrid columns={4} gutterSize="m" data-test-subj="digitalExperienceMobileKpis">
                {MOBILE_KPIS.map(({ kpi, formatValue, renderValue, footer, tooltip, ...panel }) => (
                  <ComparedKpiPanel
                    key={kpi}
                    {...panel}
                    tooltip={
                      typeof tooltip === 'function' ? tooltip(currentKpis, isComparing) : tooltip
                    }
                    alertAction={
                      kpi === 'crashFreeSessions' || kpi === 'crashRate' ? (
                        <CreateAlertIconButton
                          prefill={{
                            serviceName,
                            templateId: 'mobile_crash_free_sessions',
                            environment,
                            ...alertScope,
                          }}
                          data-test-subj={`${panel['data-test-subj']}CreateAlert`}
                        />
                      ) : undefined
                    }
                    value={currentKpis?.[kpi]}
                    formatValue={formatValue?.(formatters) ?? formatNumber}
                    renderValue={renderValue?.(currentKpis)}
                    footer={footer?.(currentKpis)}
                    isComparing={isComparing}
                    isLoading={isLoading}
                  />
                ))}
              </EuiFlexGrid>
            </section>
            <EuiSpacer size="l" />
            <ReleaseHealth
              releasesState={releasesState}
              selectedReleases={selectedReleases}
              onToggleRelease={onToggleRelease}
              canAddRelease={canAddRelease}
              rankedReleases={rankedReleases}
            />
            <EuiSpacer size="l" />
            <Stability
              crashRateState={crashRateState}
              freezesState={freezesState}
              freezeRatesState={freezeRatesState}
            />
            <EuiSpacer size="l" />
            {eventPanels}
          </>
        ))}
    </>
  );
}
