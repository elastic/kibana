/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiLink,
  EuiSelect,
  EuiSkeletonText,
  EuiSpacer,
  EuiStat,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import { KbnInfoCallout, KbnSuccessCallout, KbnWarningCallout } from '@kbn/ui-callout';
import type { OverviewSearchParams } from '../../../../../common/overview_filters';
import type {
  NewErrorGroup,
  VersionComparisonResponse,
  VersionMetrics,
  VersionRow,
  VersionTrendsResponse,
} from '../../../../../common/types/versions';
import {
  MAX_TREND_VERSIONS,
  MIN_VERSION_SESSIONS,
  SLIGHT_RELATIVE_CHANGE,
  compareVersionMetrics,
  sortByFirstSeen,
  summarizeVersionComparison,
  versionsBefore,
  type VersionComparedMetric,
  type VersionMetricComparison,
  type VersionVerdict,
} from '../../../../../common/versions';
import { APPLICATION_SOURCE } from '../../../../../common/application_source';
import { LoadErrorPrompt } from '../../../../components/load_error_prompt';
import { WebVitalValue } from '../../../../components/web_vital_badges';
import {
  APPLICATION_OVERVIEW_EBT_ELEMENTS,
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
} from '../../../../ebt_constants';
import { useApplicationData } from '../../../../hooks/use_application_data';
import { useApplicationLinks } from '../../../../hooks/use_application_links';
import { useFormatters } from '../../../../hooks/use_formatters';
import { EVENTS_LABEL, SESSIONS_LABEL, UNKNOWN_ERROR_TYPE_LABEL } from '../../../../labels';
import { metricColumnPreset } from '../../../../utils/column_presets';
import { appVersionFilterRt } from '../../../../utils/sessions_list_query';
import {
  VERSION_METRIC_LABELS,
  isVitalMetric,
  useVersionMetricFormat,
} from '../utils/version_metrics';
import { versionComparisonRequestOf, versionTrendsRequestOf } from '../utils/versions_request';
import { VersionTrendCharts } from './version_trend_charts';

const MIN_FLYOUT_WIDTH = 480;
/** Wide enough for the trend charts side by side. */
const FLYOUT_WIDTH = 900;

/** What the version is compared with: the one before it, all before it, or another version. */
type Baseline = 'previous' | 'all' | `version:${string}`;

const OTHER_VERSION_PREFIX = 'version:';

const isBaselineOption = (value: string): value is Baseline =>
  value === 'previous' || value === 'all' || value.startsWith(OTHER_VERSION_PREFIX);

const FETCH_ERROR_TITLE = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.fetchErrorTitle',
  { defaultMessage: 'Could not load the version comparison' }
);

const BASELINE_LEGEND = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.baselineLegend',
  { defaultMessage: 'Compare with' }
);

const METRIC_LABEL = i18n.translate('xpack.digitalExperience.overview.versions.comparison.metric', {
  defaultMessage: 'Metric',
});

const CHANGE_LABEL = i18n.translate('xpack.digitalExperience.overview.versions.comparison.change', {
  defaultMessage: 'Change',
});

const NEW_ERRORS_TITLE = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.newErrorsTitle',
  { defaultMessage: 'New error groups' }
);

const NEW_ERRORS_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.newErrorsDescription',
  {
    defaultMessage:
      'JS error groups that this version has and none of the versions before it. Errors whose stack frames are minified can look new in every build.',
  }
);

const NO_NEW_ERRORS = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.noNewErrors',
  { defaultMessage: 'No JS error group is new in this version.' }
);

const MORE_NEW_ERRORS = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.moreNewErrors',
  { defaultMessage: 'More groups are new in this version than the ones listed.' }
);

const NO_DATA_TITLE = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.noDataTitle',
  { defaultMessage: 'No data for this version in the time range' }
);

const FIRST_VERSION_TITLE = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.firstVersionTitle',
  { defaultMessage: 'There is no earlier version to compare it with' }
);

const NO_EARLIER_DATA_TITLE = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.noEarlierDataTitle',
  { defaultMessage: 'The versions before it have no data in this time range' }
);

const NO_EARLIER_DATA_BODY = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.noEarlierDataBody',
  {
    defaultMessage:
      'Nothing ran any of them in the time range, so there is nothing to compare with. Select a longer time range to see them. Its numbers are below.',
  }
);

const FIRST_VERSION_BODY = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.firstVersionBody',
  {
    defaultMessage:
      'This is the first version seen, looking back 30 days before the time range. Its numbers are below.',
  }
);

const VERDICT_BADGES: Partial<Record<VersionVerdict, { color: string; label: string }>> = {
  better: {
    color: 'success',
    label: i18n.translate('xpack.digitalExperience.overview.versions.verdict.better', {
      defaultMessage: 'Better',
    }),
  },
  worse: {
    color: 'danger',
    label: i18n.translate('xpack.digitalExperience.overview.versions.verdict.worse', {
      defaultMessage: 'Worse',
    }),
  },
  unchanged: {
    color: 'hollow',
    label: i18n.translate('xpack.digitalExperience.overview.versions.verdict.same', {
      defaultMessage: 'About the same',
    }),
  },
};

const SLIGHT_BADGES: Partial<Record<VersionVerdict, { color: string; label: string }>> = {
  better: {
    color: 'default',
    label: i18n.translate('xpack.digitalExperience.overview.versions.verdict.slightlyBetter', {
      defaultMessage: 'Slightly better',
    }),
  },
  worse: {
    color: 'default',
    label: i18n.translate('xpack.digitalExperience.overview.versions.verdict.slightlyWorse', {
      defaultMessage: 'Slightly worse',
    }),
  },
};

const titleLabel = (version: string) =>
  i18n.translate('xpack.digitalExperience.overview.versions.comparison.title', {
    defaultMessage: 'Version {version}',
    values: { version },
  });

const firstSeenLabel = (date: string, isBaseline: boolean) =>
  isBaseline
    ? i18n.translate('xpack.digitalExperience.overview.versions.comparison.baselineFirstSeen', {
        defaultMessage: 'Already running when the data starts, first read {date}',
        values: { date },
      })
    : i18n.translate('xpack.digitalExperience.overview.versions.comparison.firstSeen', {
        defaultMessage: 'First seen {date}',
        values: { date },
      });

const previousLabel = (version: string) =>
  i18n.translate('xpack.digitalExperience.overview.versions.comparison.previousOption', {
    defaultMessage: 'Previous version ({version})',
    values: { version },
  });

const latestLabel = (version: string) =>
  i18n.translate('xpack.digitalExperience.overview.versions.comparison.latestOption', {
    defaultMessage: 'Latest version ({version})',
    values: { version },
  });

const allPreviousLabel = (versions: number) =>
  i18n.translate('xpack.digitalExperience.overview.versions.comparison.allPreviousOption', {
    defaultMessage: 'All previous versions ({versions})',
    values: { versions },
  });

const lowSampleBody = (selected: number, baseline: number) =>
  i18n.translate('xpack.digitalExperience.overview.versions.comparison.lowSampleBody', {
    defaultMessage:
      'Each side needs {min} recorded sessions: this one has {selected}, the other {baseline}.',
    values: { min: MIN_VERSION_SESSIONS, selected, baseline },
  });

const sampleLabel = (name: string, sessions: number, pageLoads: number) =>
  i18n.translate('xpack.digitalExperience.overview.versions.comparison.sample', {
    defaultMessage: '{name}: {sessions} sessions, {pageLoads} page loads',
    values: { name, sessions, pageLoads },
  });

/** The metrics as one list, `LCP (p75) and INP (p75)`. */
const metricList = (metrics: readonly VersionComparedMetric[]) =>
  new Intl.ListFormat(i18n.getLocale(), { type: 'conjunction' }).format(
    metrics.map((metric) => VERSION_METRIC_LABELS[metric])
  );

const worseTitle = (baseline: string, metrics: readonly VersionComparedMetric[]) =>
  i18n.translate('xpack.digitalExperience.overview.versions.summary.worse', {
    defaultMessage: 'Worse than {baseline} in {metrics}',
    values: { baseline, metrics: metricList(metrics) },
  });

const betterTitle = (baseline: string, metrics: readonly VersionComparedMetric[]) =>
  i18n.translate('xpack.digitalExperience.overview.versions.summary.better', {
    defaultMessage: 'Better than {baseline} in {metrics}',
    values: { baseline, metrics: metricList(metrics) },
  });

const betterText = (metrics: readonly VersionComparedMetric[]) =>
  i18n.translate('xpack.digitalExperience.overview.versions.summary.betterText', {
    defaultMessage: 'Better in {metrics}.',
    values: { metrics: metricList(metrics) },
  });

const noChangeTitle = (baseline: string) =>
  i18n.translate('xpack.digitalExperience.overview.versions.summary.noChange', {
    defaultMessage: 'No clear change from {baseline}',
    values: { baseline },
  });

const newGroupsTitle = (count: number, hasMore: boolean) =>
  hasMore
    ? i18n.translate('xpack.digitalExperience.overview.versions.summary.manyNewGroupsTitle', {
        defaultMessage: 'More than {count} new JS error groups',
        values: { count },
      })
    : i18n.translate('xpack.digitalExperience.overview.versions.summary.newGroupsTitle', {
        defaultMessage: '{count, plural, one {# new JS error group} other {# new JS error groups}}',
        values: { count },
      });

const newGroupsText = (count: number, hasMore: boolean) =>
  hasMore
    ? i18n.translate('xpack.digitalExperience.overview.versions.summary.manyNewGroupsText', {
        defaultMessage: 'More than {count} new JS error groups.',
        values: { count },
      })
    : i18n.translate('xpack.digitalExperience.overview.versions.summary.newGroupsText', {
        defaultMessage:
          '{count, plural, one {# new JS error group} other {# new JS error groups}}.',
        values: { count },
      });

const SLIGHT_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.slightTooltip',
  {
    defaultMessage: 'Under {percent}%, which a few hundred sessions can move by chance.',
    values: { percent: SLIGHT_RELATIVE_CHANGE * 100 },
  }
);

const allPreviousTrendLabel = i18n.translate(
  'xpack.digitalExperience.overview.versions.trends.previousVersions',
  { defaultMessage: 'Previous versions' }
);

const allPreviousBaselineName = i18n.translate(
  'xpack.digitalExperience.overview.versions.summary.allPrevious',
  { defaultMessage: 'the previous versions' }
);

/**
 * One version of the application against the version first seen right before it, or against all of
 * those before it, with the JS error groups that the version brought.
 */
export function VersionComparisonFlyout({
  serviceName,
  version,
  versions = [],
  dashboardHref,
  ignoresOverviewFilters = false,
  searchParams,
  onClose,
}: {
  serviceName: string;
  version: string;
  /** The versions of the table, which the version can also be compared with and are drawn. */
  versions?: readonly VersionRow[];
  /** The versions dashboard; left out where the flyout already opens on it. */
  dashboardHref?: string;
  /**
   * The flyout counts without the Overview's filters and query, as on the versions page, so its
   * links leave them out too, though they are in the URL.
   */
  ignoresOverviewFilters?: boolean;
  searchParams: OverviewSearchParams;
  onClose: () => void;
}) {
  const titleId = useGeneratedHtmlId();
  const [baseline, setBaseline] = useState<Baseline>('previous');
  const request = useMemo(
    () => versionComparisonRequestOf(searchParams, version),
    [searchParams, version]
  );
  const { response, isLoading, error, refresh } = useApplicationData(serviceName, request);
  const { formatDate, formatNumber, timeZone } = useFormatters();
  // The table's versions, and the previous one when the table leaves it out, so its line is drawn
  // (only then, so the trends aren't asked for again once the comparison comes in)
  const previousVersion = response?.previous?.version;
  const missingPrevious =
    previousVersion &&
    previousVersion !== version &&
    !versions.some((row) => row.version === previousVersion)
      ? previousVersion
      : undefined;
  const trendVersions = useMemo(
    () =>
      [
        ...new Set([
          version,
          ...(missingPrevious ? [missingPrevious] : []),
          ...versions.map((row) => row.version),
        ]),
      ].slice(0, MAX_TREND_VERSIONS),
    [version, versions, missingPrevious]
  );
  const trendsRequest = useMemo(
    () => versionTrendsRequestOf(searchParams, trendVersions, timeZone),
    [searchParams, trendVersions, timeZone]
  );
  const trends = useApplicationData(serviceName, trendsRequest);
  const { versionErrorsHref, sessionsHref } = useApplicationLinks(
    serviceName,
    APPLICATION_SOURCE.otel
  );
  // The tabs can't filter by a version longer than their filters allow
  const canFilterByVersion = appVersionFilterRt.is(version);
  const errorsHrefOf = (errorGroup?: string) =>
    versionErrorsHref(version, errorGroup, { keepFilters: !ignoresOverviewFilters });
  const versionSessionsHref = () =>
    canFilterByVersion
      ? sessionsHref({
          ...(ignoresOverviewFilters
            ? { browser: undefined, os: undefined, device: undefined, country: undefined }
            : {}),
          appVersion: version,
        })
      : undefined;

  return (
    <EuiFlyout
      onClose={onClose}
      size={FLYOUT_WIDTH}
      resizable
      minWidth={MIN_FLYOUT_WIDTH}
      aria-labelledby={titleId}
      data-test-subj="digitalExperienceOverviewVersionComparison"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id={titleId}>{titleLabel(version)}</h2>
        </EuiTitle>
        {response?.version && (
          <>
            <EuiText size="s" color="subdued">
              <p>
                {firstSeenLabel(
                  formatDate(response.version.firstSeen),
                  response.version.isBaseline
                )}
              </p>
            </EuiText>
            <EuiSpacer size="m" />
            <EuiFlexGroup gutterSize="xl" responsive={false} wrap>
              <EuiFlexItem grow={false}>
                <EuiStat
                  titleSize="xs"
                  description={SESSIONS_LABEL}
                  title={
                    canFilterByVersion ? (
                      <EuiLink
                        href={versionSessionsHref()}
                        aria-label={viewSessionsLabel(response.version.sessions)}
                        data-test-subj="digitalExperienceOverviewVersionSessionsLink"
                        {...getEbtProps({
                          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSIONS,
                          element: APPLICATION_OVERVIEW_EBT_ELEMENTS.VERSION_SESSIONS_LINK,
                        })}
                      >
                        {formatNumber(response.version.sessions)}
                      </EuiLink>
                    ) : (
                      formatNumber(response.version.sessions)
                    )
                  }
                  data-test-subj="digitalExperienceOverviewVersionStat-sessions"
                />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiStat
                  titleSize="xs"
                  description={JS_ERRORS_LABEL}
                  title={
                    canFilterByVersion ? (
                      <EuiLink
                        href={errorsHrefOf()}
                        aria-label={viewErrorsLabel(response.version.jsErrors)}
                        data-test-subj="digitalExperienceOverviewVersionErrorsLink"
                        {...getEbtProps({
                          action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_ERRORS,
                          element: APPLICATION_OVERVIEW_EBT_ELEMENTS.VERSION_ERRORS_LINK,
                        })}
                      >
                        {formatNumber(response.version.jsErrors)}
                      </EuiLink>
                    ) : (
                      formatNumber(response.version.jsErrors)
                    )
                  }
                  data-test-subj="digitalExperienceOverviewVersionStat-jsErrors"
                />
              </EuiFlexItem>
            </EuiFlexGroup>
          </>
        )}
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {error ? (
          <LoadErrorPrompt
            data-test-subj="digitalExperienceOverviewVersionComparisonError"
            retryDataTestSubj="digitalExperienceOverviewVersionComparisonRetry"
            retryEbtElement={APPLICATION_OVERVIEW_EBT_ELEMENTS.VERSION_COMPARISON_RETRY}
            title={FETCH_ERROR_TITLE}
            error={error}
            onRetry={refresh}
            headingLevel="h3"
          />
        ) : isLoading || !response ? (
          <EuiSkeletonText
            lines={8}
            data-test-subj="digitalExperienceOverviewVersionComparisonLoading"
          />
        ) : (
          <ComparisonBody
            response={response}
            versions={versions}
            trends={trends.response}
            isTrendsLoading={trends.isLoading}
            trendsError={trends.error}
            onRetryTrends={trends.refresh}
            baseline={baseline}
            onChangeBaseline={setBaseline}
            errorGroupHref={
              canFilterByVersion ? (fingerprint) => errorsHrefOf(fingerprint) : undefined
            }
          />
        )}
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              flush="left"
              iconType="cross"
              onClick={onClose}
              data-test-subj="digitalExperienceOverviewVersionComparisonClose"
            >
              {CLOSE_LABEL}
            </EuiButtonEmpty>
          </EuiFlexItem>
          {dashboardHref && (
            <EuiFlexItem grow={false}>
              <EuiButton
                size="s"
                iconType="dashboardApp"
                href={dashboardHref}
                data-test-subj="digitalExperienceOverviewVersionComparisonDashboardLink"
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_DASHBOARD,
                  element: APPLICATION_OVERVIEW_EBT_ELEMENTS.VERSION_COMPARISON_DASHBOARD_LINK,
                })}
              >
                {VIEW_DASHBOARD_LABEL}
              </EuiButton>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
}

function ComparisonBody({
  response,
  versions,
  trends,
  isTrendsLoading,
  trendsError,
  onRetryTrends,
  baseline,
  onChangeBaseline,
  errorGroupHref,
}: {
  response: VersionComparisonResponse;
  versions: readonly VersionRow[];
  trends: VersionTrendsResponse | undefined;
  isTrendsLoading: boolean;
  trendsError: Error | undefined;
  onRetryTrends: () => void;
  baseline: Baseline;
  onChangeBaseline: (baseline: Baseline) => void;
  /** Left out when the Errors tab can't filter by the version. */
  errorGroupHref: ((fingerprint: string) => string) | undefined;
}) {
  const { version, previous, allPrevious } = response;
  if (!version) {
    return (
      <KbnInfoCallout
        title={NO_DATA_TITLE}
        data-test-subj="digitalExperienceOverviewVersionNoData"
      />
    );
  }

  // Other versions of the table it can be compared with, besides the ones it has buttons for
  const otherVersions = versions.filter(
    (row) => row.version !== version.version && row.version !== previous?.version
  );
  const otherVersion = baseline.startsWith(OTHER_VERSION_PREFIX)
    ? otherVersions.find((row) => row.version === baseline.slice(OTHER_VERSION_PREFIX.length))
    : undefined;
  // With one version before it, the pooled baseline is the previous one, so it isn't offered.
  const hasAllPrevious = Boolean(allPrevious && !(previous && allPrevious.versions === 1));
  // The version before it can have no traffic in the range while the ones before that do, so the
  // pooled baseline is what there is to compare with; a version no longer listed falls back too.
  // Nothing before it (the first version, or none with data): no baseline until one is picked.
  const selectedBaseline: Baseline | undefined = otherVersion
    ? baseline
    : previous && (baseline !== 'all' || !hasAllPrevious)
      ? 'previous'
      : allPrevious
        ? 'all'
        : undefined;
  const baselineMetrics: VersionMetrics | undefined =
    otherVersion ??
    (selectedBaseline === 'previous'
      ? (previous ?? undefined)
      : selectedBaseline === 'all'
        ? allPrevious?.metrics
        : undefined);
  const baselineVersion =
    otherVersion?.version ?? (selectedBaseline === 'previous' ? previous?.version : undefined);
  const baselineName = baselineVersion ?? allPreviousName;
  const comparisons = baselineMetrics ? compareVersionMetrics(version, baselineMetrics) : [];
  // What the charts draw in the baseline's color: the version, or the table's versions before it
  const baselineVersions = baselineVersion
    ? [baselineVersion]
    : [
        ...new Set([
          ...versionsBefore(
            [...versions.filter((row) => row.version !== version.version), version],
            version.version
          ).map((row) => row.version),
          ...(previous ? [previous.version] : []),
        ]),
      ];
  // The newest version of the table, named, as an old version that long-lived tabs keep running
  // is most often weighed against what users get now
  const latest = sortByFirstSeen(versions).at(-1);
  const latestOther = otherVersions.find((row) => row.version === latest?.version);
  const options = [
    ...(previous ? [{ value: 'previous', text: previousLabel(previous.version) }] : []),
    ...(hasAllPrevious && allPrevious
      ? [{ value: 'all', text: allPreviousLabel(allPrevious.versions) }]
      : []),
    ...(latestOther
      ? [
          {
            value: `${OTHER_VERSION_PREFIX}${latestOther.version}`,
            text: latestLabel(latestOther.version),
          },
        ]
      : []),
    ...otherVersions
      .filter((row) => row !== latestOther)
      .map((row) => ({ value: `${OTHER_VERSION_PREFIX}${row.version}`, text: row.version })),
  ];

  return (
    <>
      {/* Shown whenever there is a choice, or a version to pick where nothing came before */}
      {(options.length > 1 || (!selectedBaseline && options.length > 0)) && (
        <>
          <EuiSelect
            compressed
            prepend={BASELINE_LEGEND}
            aria-label={BASELINE_LEGEND}
            options={options}
            value={selectedBaseline ?? ''}
            hasNoInitialSelection={!selectedBaseline}
            onChange={({ target: { value } }) => {
              if (isBaselineOption(value)) {
                onChangeBaseline(value);
              }
            }}
            data-test-subj="digitalExperienceOverviewVersionBaseline"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SELECT_VERSION_BASELINE,
              element: APPLICATION_OVERVIEW_EBT_ELEMENTS.VERSION_BASELINE,
            })}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {baselineMetrics ? (
        <>
          <ComparisonSummary
            comparisons={comparisons}
            baselineName={baselineVersion ?? allPreviousBaselineName}
            newErrorGroups={response.newErrorGroups.length}
            hasMoreNewErrorGroups={response.hasMoreNewErrorGroups}
          />
          <VersionTrendCharts
            trends={trends}
            isLoading={isTrendsLoading}
            error={trendsError}
            onRetry={onRetryTrends}
            version={version.version}
            baselineVersions={baselineVersions}
            baselineLabel={baselineVersion ?? allPreviousTrendLabel}
          />
          <EuiSpacer size="m" />
          {(version.recordedSessions < MIN_VERSION_SESSIONS ||
            baselineMetrics.recordedSessions < MIN_VERSION_SESSIONS) && (
            <>
              <KbnWarningCallout
                size="s"
                title={lowSampleTitle}
                text={
                  <p>{lowSampleBody(version.recordedSessions, baselineMetrics.recordedSessions)}</p>
                }
                data-test-subj="digitalExperienceOverviewVersionLowSampleCallout"
              />
              <EuiSpacer size="s" />
            </>
          )}
          <ComparisonTable
            version={version}
            baselineMetrics={baselineMetrics}
            baselineName={baselineName}
            comparisons={comparisons}
          />
        </>
      ) : response.earlierVersions > 0 ? (
        <KbnInfoCallout
          title={NO_EARLIER_DATA_TITLE}
          text={<p>{NO_EARLIER_DATA_BODY}</p>}
          data-test-subj="digitalExperienceOverviewVersionEarlierWithoutData"
        />
      ) : (
        <KbnInfoCallout
          title={FIRST_VERSION_TITLE}
          text={<p>{FIRST_VERSION_BODY}</p>}
          data-test-subj="digitalExperienceOverviewVersionFirst"
        />
      )}
      <EuiSpacer size="l" />
      <NewErrorGroups
        groups={response.newErrorGroups}
        hasMore={response.hasMoreNewErrorGroups}
        isFirstVersion={response.earlierVersions === 0}
        errorGroupHref={errorGroupHref}
      />
    </>
  );
}

const CLOSE_LABEL = i18n.translate('xpack.digitalExperience.overview.versions.comparison.close', {
  defaultMessage: 'Close',
});

const VIEW_DASHBOARD_LABEL = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.viewDashboard',
  { defaultMessage: 'View dashboard' }
);

const JS_ERRORS_LABEL = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.jsErrors',
  { defaultMessage: 'JS errors' }
);

const viewSessionsLabel = (count: number) =>
  i18n.translate('xpack.digitalExperience.overview.versions.comparison.viewSessions', {
    defaultMessage: 'View the {count, plural, one {# session} other {# sessions}} of this version',
    values: { count },
  });

const viewErrorsLabel = (count: number) =>
  i18n.translate('xpack.digitalExperience.overview.versions.comparison.viewErrors', {
    defaultMessage:
      'View the {count, plural, one {# JS error} other {# JS errors}} of this version',
    values: { count },
  });

const lowSampleTitle = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.lowSampleTitle',
  { defaultMessage: 'Too few sessions to call a change' }
);

const allPreviousName = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.allPreviousName',
  { defaultMessage: 'All previous' }
);

interface ComparisonRow extends VersionMetricComparison {
  label: string;
}

function ComparisonTable({
  version,
  baselineMetrics,
  baselineName,
  comparisons,
}: {
  version: VersionMetrics & { version: string };
  baselineMetrics: VersionMetrics;
  baselineName: string;
  comparisons: VersionMetricComparison[];
}) {
  const { formatMetric, formatChange } = useVersionMetricFormat();
  const items: ComparisonRow[] = comparisons.map((comparison) => ({
    ...comparison,
    label: VERSION_METRIC_LABELS[comparison.metric],
  }));
  const valueCell = (row: ComparisonRow, value: number | null, which: 'version' | 'baseline') => {
    if (value === null) {
      return <EmptyCellValue />;
    }
    // Not colored by their rating: here the colors are the change's, and the rating is on hover
    return isVitalMetric(row.metric) ? (
      <WebVitalValue
        vital={row.metric}
        value={value}
        isColored={false}
        data-test-subj={`digitalExperienceOverviewVersionVital-${which}-${row.metric}`}
      />
    ) : (
      formatMetric(row.metric, value)
    );
  };

  const columns: Array<EuiBasicTableColumn<ComparisonRow>> = [
    { field: 'label', name: METRIC_LABEL },
    {
      field: 'value',
      name: version.version,
      ...metricColumnPreset<ComparisonRow>(),
      render: (value: number | null, row: ComparisonRow) => valueCell(row, value, 'version'),
    },
    {
      field: 'baseline',
      name: baselineName,
      ...metricColumnPreset<ComparisonRow>(),
      render: (baseline: number | null, row: ComparisonRow) => valueCell(row, baseline, 'baseline'),
    },
    {
      name: CHANGE_LABEL,
      render: (row: ComparisonRow) => {
        const change = formatChange(row);
        const badge = (row.isSlight ? SLIGHT_BADGES : VERDICT_BADGES)[row.verdict];
        if (!badge) {
          return change ?? <EmptyCellValue />;
        }
        const { color, label } = badge;
        // A change from zero has no share to show, but its verdict still does: errors that a
        // release brings into an error-free baseline are the regression that matters.
        const verdict = (
          <EuiBadge
            color={color}
            data-test-subj={`digitalExperienceOverviewVersionVerdict-${row.metric}`}
          >
            {change === undefined ? label : `${change} · ${label}`}
          </EuiBadge>
        );
        return row.isSlight ? <EuiToolTip content={SLIGHT_TOOLTIP}>{verdict}</EuiToolTip> : verdict;
      },
    },
  ];

  return (
    <>
      <EuiBasicTable<ComparisonRow>
        tableCaption={titleLabel(version.version)}
        items={items}
        columns={columns}
        rowHeader="label"
        tableLayout="auto"
        data-test-subj="digitalExperienceOverviewVersionComparisonTable"
      />
      <EuiSpacer size="s" />
      <EuiText size="xs" color="subdued" data-test-subj="digitalExperienceOverviewVersionSample">
        <p>
          {sampleLabel(version.version, version.sessions, version.pageLoads)}
          <br />
          {sampleLabel(baselineName, baselineMetrics.sessions, baselineMetrics.pageLoads)}
        </p>
      </EuiText>
    </>
  );
}

/**
 * The comparison at a glance: the metrics that got clearly worse or better than the baseline, and
 * the error groups the version brought. Nothing while no metric has a verdict.
 */
function ComparisonSummary({
  comparisons,
  baselineName,
  newErrorGroups,
  hasMoreNewErrorGroups,
}: {
  comparisons: VersionMetricComparison[];
  baselineName: string;
  newErrorGroups: number;
  hasMoreNewErrorGroups: boolean;
}) {
  const { worse, better, hasVerdict } = summarizeVersionComparison(comparisons);
  if (!hasVerdict) {
    return null;
  }
  const hasNewGroups = newErrorGroups > 0;
  const newGroups = hasNewGroups ? newGroupsText(newErrorGroups, hasMoreNewErrorGroups) : '';
  // Small, as the table below has the numbers
  const props = { size: 's' as const, 'data-test-subj': 'digitalExperienceOverviewVersionSummary' };
  const text = (...parts: string[]) => {
    const sentences = parts.filter(Boolean);
    return sentences.length > 0 ? <p>{sentences.join(' ')}</p> : undefined;
  };
  const callout =
    worse.length > 0 ? (
      <KbnWarningCallout
        {...props}
        title={worseTitle(baselineName, worse)}
        text={text(better.length > 0 ? betterText(better) : '', newGroups)}
      />
    ) : hasNewGroups ? (
      <KbnWarningCallout
        {...props}
        title={newGroupsTitle(newErrorGroups, hasMoreNewErrorGroups)}
        text={text(better.length > 0 ? betterText(better) : '')}
      />
    ) : better.length > 0 ? (
      <KbnSuccessCallout {...props} title={betterTitle(baselineName, better)} />
    ) : (
      <KbnInfoCallout {...props} title={noChangeTitle(baselineName)} />
    );
  return (
    <>
      {callout}
      <EuiSpacer size="s" />
    </>
  );
}

function NewErrorGroups({
  groups,
  hasMore,
  isFirstVersion,
  errorGroupHref,
}: {
  groups: NewErrorGroup[];
  hasMore: boolean;
  isFirstVersion: boolean;
  errorGroupHref: ((fingerprint: string) => string) | undefined;
}) {
  const { formatNumber } = useFormatters();
  const columns: Array<EuiBasicTableColumn<NewErrorGroup>> = [
    {
      field: 'type',
      name: i18n.translate('xpack.digitalExperience.overview.versions.comparison.errorType', {
        defaultMessage: 'Error',
      }),
      render: (type: string | null, { message, fingerprint }: NewErrorGroup) => (
        <div css={{ minWidth: 0 }}>
          {errorGroupHref ? (
            <EuiLink
              href={errorGroupHref(fingerprint)}
              data-test-subj="digitalExperienceOverviewVersionErrorGroupLink"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_ERRORS,
                element: APPLICATION_OVERVIEW_EBT_ELEMENTS.VERSION_ERROR_GROUP_LINK,
              })}
            >
              <strong>{type ?? UNKNOWN_ERROR_TYPE_LABEL}</strong>
            </EuiLink>
          ) : (
            <strong>{type ?? UNKNOWN_ERROR_TYPE_LABEL}</strong>
          )}
          {message && (
            <EuiText size="xs" color="subdued" css={{ wordBreak: 'break-word' }}>
              {message}
            </EuiText>
          )}
        </div>
      ),
    },
    {
      field: 'events',
      name: EVENTS_LABEL,
      ...metricColumnPreset<NewErrorGroup>(),
      render: (events: number) => formatNumber(events),
    },
  ];

  return (
    <div data-test-subj="digitalExperienceOverviewVersionNewErrors">
      <EuiTitle size="xs">
        <h3>{NEW_ERRORS_TITLE}</h3>
      </EuiTitle>
      <EuiText size="s" color="subdued">
        <p>{NEW_ERRORS_DESCRIPTION}</p>
      </EuiText>
      <EuiSpacer size="s" />
      {groups.length === 0 ? (
        <EuiText size="s" data-test-subj="digitalExperienceOverviewVersionNoNewErrors">
          <p>{isFirstVersion ? FIRST_VERSION_ERRORS : NO_NEW_ERRORS}</p>
        </EuiText>
      ) : (
        <EuiBasicTable<NewErrorGroup>
          tableCaption={NEW_ERRORS_TITLE}
          items={groups}
          columns={columns}
          rowHeader="type"
          tableLayout="auto"
        />
      )}
      {hasMore && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="xs" color="subdued">
            <p>{MORE_NEW_ERRORS}</p>
          </EuiText>
        </>
      )}
    </div>
  );
}

const FIRST_VERSION_ERRORS = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.firstVersionErrors',
  { defaultMessage: 'Every error group of the first version is new to it, so none are listed.' }
);
