/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiText, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { ApdexThreshold } from '../../../../../common/apdex';
import { formatApdexThreshold } from '../../../../../common/apdex';
import { NO_EXPERIENCE_COUNTS } from '../../../../../common/experience_score';
import type { OverviewPercentile } from '../../../../../common/overview_filters';
import type { ApplicationOverviewKpisResponse } from '../../../../../common/types/overview';
import type { OverviewDiscoverHrefs } from '../hooks/use_overview_discover_hrefs';
import {
  ComparedKpiPanel,
  type ComparedKpiPanelProps,
} from '../../../../components/compared_kpi_panel';
import { ExperienceScoreInfo } from '../../../../components/experience_info';
import { ExperienceScore } from '../../../../components/apdex_score';
import { OpenInDiscoverButton } from '../../../../components/open_in_discover_button';
import type { PageFilterName } from '../../../../components/page_filter_support';
import { canSetApdexThreshold } from '../../../../capabilities';
import { APPLICATION_OVERVIEW_EBT_ELEMENTS } from '../../../../ebt_constants';
import { useFormatters } from '../../../../hooks/use_formatters';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import {
  experienceCountsLabel,
  loadTimeLabel,
  NO_SCORE_LABEL,
  PAGE_LOADS_LABEL,
  SESSIONS_LABEL,
} from '../../../../labels';
import { formatDurationMs } from '../../../../utils/format_duration';
import type {
  CreateAlertPrefill,
  OverviewAlertContext,
} from '../../../alerts/create_alert_context';
import { CreateAlertIconButton } from '../../../alerts/create_alert_icon_button';
import { ApdexThresholdPopover } from './apdex_threshold_popover';

type Kpi = Exclude<
  keyof ApplicationOverviewKpisResponse,
  'percentile' | 'counts' | 'discover' | 'eventsCoverage' | 'apdexThreshold'
>;

type KpiCounts = ApplicationOverviewKpisResponse['counts'];

const NO_COUNTS: KpiCounts = {
  sessionsWithErrors: 0,
  loadTimeSamples: 0,
  experience: NO_EXPERIENCE_COUNTS,
  experienceSamples: null,
  httpRequests: 0,
  failedHttpRequests: 0,
};

/** The sessions without an error have no events of their own to open, so it opens the errors. */
const ERROR_FREE_DISCOVER_LABEL = i18n.translate(
  'xpack.digitalExperience.overview.kpis.errorFreeSessionsDiscover',
  { defaultMessage: 'Open the errors that lower this share in Discover' }
);

const SESSION_APDEX_LABEL = i18n.translate(
  'xpack.digitalExperience.overview.kpis.sessionApdexLabel',
  { defaultMessage: 'Session Apdex' }
);

const PAGE_FILTER_NO_SESSION_APDEX_HINT = i18n.translate(
  'xpack.digitalExperience.overview.kpis.noSessionApdexPageFilter',
  {
    defaultMessage:
      "Session Apdex is per application, so a page filter or a query doesn't apply to it. The Apdex of each page is in Top pages.",
  }
);

const NOT_SUMMARIZED_NO_SESSION_APDEX_HINT = i18n.translate(
  'xpack.digitalExperience.overview.kpis.noSessionApdexNotSummarized',
  {
    defaultMessage: "Sessions aren't summarized for the whole time range, so they can't be rated.",
  }
);

const NO_SESSIONS_APDEX_HINT = i18n.translate(
  'xpack.digitalExperience.overview.kpis.noSessionApdexNoSessions',
  { defaultMessage: 'No sessions in the time range to rate.' }
);

const NOT_FILTERED_BY_PAGE_LABEL = i18n.translate(
  'xpack.digitalExperience.overview.kpis.notFilteredByPage',
  { defaultMessage: 'Not available' }
);

const HTTP_NOT_FILTERED_BY_PAGE_HINT = i18n.translate(
  'xpack.digitalExperience.overview.kpis.httpNotFilteredByPage',
  {
    defaultMessage:
      "HTTP requests carry the URL they request, not the page that sent them, so a page filter can't narrow them. Clear it to see the application's requests.",
  }
);

const JS_ERRORS_NOT_FILTERED_BY_URL_HINT = i18n.translate(
  'xpack.digitalExperience.overview.kpis.jsErrorsNotFilteredByUrl',
  {
    defaultMessage:
      "JS errors carry the route of their page but no URL, so URL contains can't narrow them. Filter by page instead.",
  }
);

/**
 * The tiles a page filter can't narrow, with what to say in their place: their events don't carry
 * what the filter matches, so a number would be the application's, as if it were the page's.
 */
const PAGE_FILTER_UNSUPPORTED: Partial<
  Record<Kpi, { filters: readonly PageFilterName[]; hint: string }>
> = {
  failedHttpRequests: {
    filters: ['pageUrl', 'pageContains'],
    hint: HTTP_NOT_FILTERED_BY_PAGE_HINT,
  },
  requestLatency: { filters: ['pageUrl', 'pageContains'], hint: HTTP_NOT_FILTERED_BY_PAGE_HINT },
  jsErrors: { filters: ['pageContains'], hint: JS_ERRORS_NOT_FILTERED_BY_URL_HINT },
};

const apdexTargetLabel = ({ thresholdMs, isDefault }: ApdexThreshold) => {
  const threshold = formatApdexThreshold(thresholdMs);
  return isDefault
    ? i18n.translate('xpack.digitalExperience.overview.kpis.apdexTargetDefault', {
        defaultMessage: 'T = {threshold} (default)',
        values: { threshold },
      })
    : i18n.translate('xpack.digitalExperience.overview.kpis.apdexTarget', {
        defaultMessage: 'T = {threshold}',
        values: { threshold },
      });
};

const loadTimeHint = (sampleCount: number) =>
  i18n.translate('xpack.digitalExperience.overview.kpis.loadTimeTooltip', {
    defaultMessage:
      '75th percentile of the load event end of {sampleCount, plural, one {# page load} other {# page loads}}. Page loads that reported no load event are counted as page loads but do not contribute to it.',
    values: { sampleCount },
  });

const failedHttpHint = (failedCount: number, count: number) =>
  i18n.translate('xpack.digitalExperience.overview.kpis.failedHttpTooltip', {
    defaultMessage:
      '{failedCount} of {count, plural, one {# request} other {# requests}} returned an error status or never received a response.',
    values: { failedCount, count },
  });

const errorFreeSessionsHint = (sessionsWithErrors: number) =>
  i18n.translate('xpack.digitalExperience.overview.kpis.errorFreeSessionsTooltip', {
    defaultMessage:
      'The share of the sessions without a JS error or a failed HTTP request. {sessionsWithErrors, plural, one {# session} other {# sessions}} had one.',
    values: { sessionsWithErrors },
  });

type KpiPanel = Pick<
  ComparedKpiPanelProps,
  | 'title'
  | 'tooltip'
  | 'formatValue'
  | 'renderValue'
  | 'changeUnit'
  | 'higherIsBetter'
  | 'emptyLabel'
  | 'data-test-subj'
> & { kpi: Kpi };

/** The KPI row, in order: the Session Apdex first, then the traffic and stability, then the speed and failures. */
const kpiPanels = ({
  percentile,
  counts,
  formatNumber,
  formatDecimal,
  formatKpiPercent,
}: {
  percentile: OverviewPercentile;
  counts: KpiCounts;
  formatNumber: (value: number) => string;
  formatDecimal: (value: number, decimals: number) => string;
  formatKpiPercent: (share: number) => string;
}): KpiPanel[] => [
  {
    kpi: 'experienceScore',
    'data-test-subj': 'digitalExperienceOverviewExperienceScore',
    title: SESSION_APDEX_LABEL,
    formatValue: (score) => formatDecimal(score, 2),
    renderValue: (score) => (
      <ExperienceScore score={score} samples={counts.experienceSamples ?? 0} />
    ),
    emptyLabel: NO_SCORE_LABEL,
    changeUnit: 'score',
    higherIsBetter: true,
  },
  {
    kpi: 'sessions',
    'data-test-subj': 'digitalExperienceOverviewSessions',
    title: SESSIONS_LABEL,
    tooltip: i18n.translate('xpack.digitalExperience.overview.kpis.sessionsTooltip', {
      defaultMessage:
        'Sessions with activity in the time range; with a page filter, the sessions that viewed the page. Counts read from single events, as with a query or a page filter, are approximate above a few thousand.',
    }),
    formatValue: formatNumber,
    changeUnit: 'relative',
  },
  {
    kpi: 'errorFreeSessions',
    'data-test-subj': 'digitalExperienceOverviewErrorFreeSessions',
    title: i18n.translate('xpack.digitalExperience.overview.kpis.errorFreeSessionsLabel', {
      defaultMessage: 'Error-free sessions',
    }),
    tooltip: errorFreeSessionsHint(counts.sessionsWithErrors),
    formatValue: formatKpiPercent,
    changeUnit: 'percentagePoints',
    higherIsBetter: true,
  },
  {
    kpi: 'pageLoads',
    'data-test-subj': 'digitalExperienceOverviewPageLoads',
    title: PAGE_LOADS_LABEL,
    tooltip: i18n.translate('xpack.digitalExperience.overview.kpis.pageLoadsTooltip', {
      defaultMessage: 'Full page loads in the time range; in-app navigations are not counted.',
    }),
    formatValue: formatNumber,
    changeUnit: 'relative',
  },
  {
    kpi: 'loadTime',
    'data-test-subj': 'digitalExperienceOverviewLoadTime',
    title: loadTimeLabel(percentile),
    tooltip: loadTimeHint(counts.loadTimeSamples),
    formatValue: formatDurationMs,
    changeUnit: 'relative',
    higherIsBetter: false,
  },
  {
    kpi: 'jsErrors',
    'data-test-subj': 'digitalExperienceOverviewJsErrors',
    title: i18n.translate('xpack.digitalExperience.overview.kpis.jsErrorsLabel', {
      defaultMessage: 'JS errors',
    }),
    tooltip: i18n.translate('xpack.digitalExperience.overview.kpis.jsErrorsTooltip', {
      defaultMessage: 'JS exceptions reported in the time range.',
    }),
    formatValue: formatNumber,
    changeUnit: 'relative',
    higherIsBetter: false,
  },
  {
    kpi: 'failedHttpRequests',
    'data-test-subj': 'digitalExperienceOverviewFailedHttp',
    title: i18n.translate('xpack.digitalExperience.overview.kpis.failedHttpLabel', {
      defaultMessage: 'Failed HTTP requests',
    }),
    tooltip: failedHttpHint(counts.failedHttpRequests, counts.httpRequests),
    formatValue: formatKpiPercent,
    changeUnit: 'percentagePoints',
    higherIsBetter: false,
  },
  {
    kpi: 'requestLatency',
    'data-test-subj': 'digitalExperienceOverviewRequestLatency',
    title: i18n.translate('xpack.digitalExperience.overview.kpis.requestLatencyLabel', {
      defaultMessage: 'Avg request latency',
    }),
    tooltip: i18n.translate('xpack.digitalExperience.overview.kpis.requestLatencyTooltip', {
      defaultMessage: 'The average duration of the fetch and XHR requests in the time range.',
    }),
    formatValue: formatDurationMs,
    changeUnit: 'relative',
    higherIsBetter: false,
  },
];

/**
 * All the KPIs in a row while they fit, then four and three, and two per row on a narrow page, so
 * a row is never left with a lone KPI that fills it. Measured in the width of the page, not of the
 * window, as a flyout beside the page narrows it.
 */
const kpiGridCss = (gap: string) =>
  css({
    display: 'grid',
    gap,
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    // The last of an odd number takes the row, as it would be alone on it.
    '> :last-child:nth-child(odd)': { gridColumn: '1 / -1' },
    '@container (min-width: 560px)': {
      gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
      '> :last-child:nth-child(odd)': { gridColumn: 'auto' },
    },
    // Wide enough for a label word beside the alert, Discover and info icons in each of 8 tiles.
    '@container (min-width: 1500px)': {
      gridTemplateColumns: 'repeat(8, minmax(0, 1fr))',
    },
  });

const kpiAlertPrefill = (
  kpi: Kpi,
  context: OverviewAlertContext
): CreateAlertPrefill | undefined => {
  switch (kpi) {
    case 'sessions':
      return { ...context, templateId: 'traffic_drop', metric: 'sessions' };
    case 'pageLoads':
      return { ...context, templateId: 'traffic_drop', metric: 'page_loads' };
    case 'jsErrors':
      return { ...context, templateId: 'js_error_rate' };
    default:
      return undefined;
  }
};

/** The Session Apdex tile's lines: the sessions by rating, then the T that rates them. */
const SessionApdexFooter = ({
  experienceScore,
  apdexThreshold,
  counts,
  hasPageFilterOrQuery,
}: {
  experienceScore: number | null;
  apdexThreshold: ApdexThreshold;
  counts: KpiCounts;
  hasPageFilterOrQuery: boolean;
}) => (
  <EuiText size="xs" color="subdued">
    <div data-test-subj="digitalExperienceOverviewExperienceScoreCounts">
      {experienceScore === null
        ? hasPageFilterOrQuery
          ? PAGE_FILTER_NO_SESSION_APDEX_HINT
          : counts.experienceSamples === 0
            ? NO_SESSIONS_APDEX_HINT
            : NOT_SUMMARIZED_NO_SESSION_APDEX_HINT
        : experienceCountsLabel(counts.experience)}
    </div>
    <div data-test-subj="digitalExperienceOverviewApdexThreshold">
      {apdexTargetLabel(apdexThreshold)}
    </div>
  </EuiText>
);

/**
 * The Overview's headline metrics. With Compare on, each shows its change against the period of
 * equal length before the time range, colored by whether it went the better way.
 */
export function OverviewKpis({
  serviceName,
  kpis,
  percentile,
  discoverHrefs,
  isComparing,
  isLoading,
  alertContext,
  hasPageFilterOrQuery,
  selectedPageFilters = [],
  onApdexThresholdSaved,
}: {
  serviceName: string;
  /** `undefined` while loading. */
  kpis: ApplicationOverviewKpisResponse | undefined;
  /** The percentile the load time is at, named in its label before its response arrives. */
  percentile: OverviewPercentile;
  /** Where each tile opens its events in Discover. */
  discoverHrefs: OverviewDiscoverHrefs;
  isComparing: boolean;
  isLoading: boolean;
  /** Current application/filter context for creating alerts directly from KPI tiles. */
  alertContext?: OverviewAlertContext;
  /** A page filter or a KQL query applies, which the Session Apdex of the application ignores. */
  hasPageFilterOrQuery: boolean;
  /** The page filters with a selection, which some tiles can't apply. */
  selectedPageFilters?: readonly PageFilterName[];
  /** Called once the Apdex target is saved, to load the figures that depend on it again. */
  onApdexThresholdSaved: () => void;
}) {
  const { euiTheme } = useEuiTheme();
  const { application } = useKibanaServices();
  const canEditThreshold = canSetApdexThreshold(application.capabilities);
  const { formatNumber, formatDecimal, formatKpiPercent } = useFormatters();
  const counts = kpis?.counts ?? NO_COUNTS;
  const panels = kpiPanels({
    percentile,
    counts,
    formatNumber,
    formatDecimal,
    formatKpiPercent,
  });

  return (
    <div css={{ containerType: 'inline-size' }}>
      <div css={kpiGridCss(euiTheme.size.m)} data-test-subj="digitalExperienceOverviewKpis">
        {panels.map(({ kpi, ...panel }) => {
          const unsupported = PAGE_FILTER_UNSUPPORTED[kpi];
          const isUnfiltered =
            unsupported?.filters.some((name) => selectedPageFilters.includes(name)) ?? false;
          const apdexThreshold = kpi === 'experienceScore' ? kpis?.apdexThreshold : undefined;
          const discoverHref =
            kpi === 'experienceScore' || isUnfiltered ? undefined : discoverHrefs[kpi];
          const alertPrefill = alertContext ? kpiAlertPrefill(kpi, alertContext) : undefined;
          return (
            <ComparedKpiPanel
              key={kpi}
              {...panel}
              tooltip={isUnfiltered ? unsupported?.hint : panel.tooltip}
              emptyLabel={isUnfiltered ? NOT_FILTERED_BY_PAGE_LABEL : panel.emptyLabel}
              value={isUnfiltered ? undefined : kpis?.[kpi]}
              infoAction={
                apdexThreshold && (
                  <ExperienceScoreInfo
                    applicationType="web"
                    thresholdMs={apdexThreshold.thresholdMs}
                  />
                )
              }
              editAction={
                apdexThreshold &&
                canEditThreshold && (
                  <ApdexThresholdPopover
                    serviceName={serviceName}
                    threshold={apdexThreshold}
                    onSaved={onApdexThresholdSaved}
                  />
                )
              }
              footer={
                apdexThreshold &&
                kpis && (
                  <SessionApdexFooter
                    experienceScore={kpis.experienceScore.value}
                    apdexThreshold={apdexThreshold}
                    counts={counts}
                    hasPageFilterOrQuery={hasPageFilterOrQuery}
                  />
                )
              }
              alertAction={
                alertPrefill && (
                  <CreateAlertIconButton
                    prefill={alertPrefill}
                    data-test-subj={`${panel['data-test-subj']}CreateAlert`}
                  />
                )
              }
              discoverAction={
                discoverHref && (
                  <OpenInDiscoverButton
                    href={discoverHref}
                    tileLabel={panel.title}
                    tooltip={kpi === 'errorFreeSessions' ? ERROR_FREE_DISCOVER_LABEL : undefined}
                    ebtElement={APPLICATION_OVERVIEW_EBT_ELEMENTS.DISCOVER_LINK}
                    data-test-subj={`${panel['data-test-subj']}Discover`}
                  />
                )
              }
              isComparing={isComparing && kpis?.sessions.previous !== null}
              isLoading={isLoading}
            />
          );
        })}
      </div>
    </div>
  );
}
