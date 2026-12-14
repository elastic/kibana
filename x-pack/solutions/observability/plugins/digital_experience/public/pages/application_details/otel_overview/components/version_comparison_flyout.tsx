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
  EuiButtonGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiLink,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import { KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';
import type { OverviewSearchParams } from '../../../../../common/overview_filters';
import type {
  NewErrorGroup,
  VersionComparisonResponse,
  VersionMetrics,
} from '../../../../../common/types/versions';
import {
  MIN_VERSION_SESSIONS,
  compareVersionMetrics,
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
import { EVENTS_LABEL, UNKNOWN_ERROR_TYPE_LABEL } from '../../../../labels';
import { metricColumnPreset } from '../../../../utils/column_presets';
import { appVersionFilterRt } from '../../../../utils/sessions_list_query';
import {
  VERSION_METRIC_LABELS,
  isVitalMetric,
  useVersionMetricFormat,
} from '../utils/version_metrics';
import { versionComparisonRequestOf } from '../utils/versions_request';

const MIN_FLYOUT_WIDTH = 480;

type Baseline = 'previous' | 'all';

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

const allPreviousLabel = (versions: number) =>
  i18n.translate('xpack.digitalExperience.overview.versions.comparison.allPreviousOption', {
    defaultMessage: 'All previous versions ({versions})',
    values: { versions },
  });

const lowSampleBody = (selected: number, baseline: number) =>
  i18n.translate('xpack.digitalExperience.overview.versions.comparison.lowSampleBody', {
    defaultMessage:
      'A version needs {min} recorded sessions for its rates to be called better or worse: this one has {selected}, the other {baseline}. The values are shown as they are.',
    values: { min: MIN_VERSION_SESSIONS, selected, baseline },
  });

const sampleLabel = (sessions: number, pageLoads: number) =>
  i18n.translate('xpack.digitalExperience.overview.versions.comparison.sample', {
    defaultMessage: '{sessions} sessions, {pageLoads} page loads',
    values: { sessions, pageLoads },
  });

/**
 * One version of the application against the version first seen right before it, or against all of
 * those before it, with the JS error groups that the version brought.
 */
export function VersionComparisonFlyout({
  serviceName,
  version,
  searchParams,
  onClose,
}: {
  serviceName: string;
  version: string;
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
  const { formatDate } = useFormatters();
  const { versionErrorsHref, sessionsHref } = useApplicationLinks(
    serviceName,
    APPLICATION_SOURCE.otel
  );

  return (
    <EuiFlyout
      onClose={onClose}
      size="m"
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
          <EuiText size="s" color="subdued">
            <p>
              {firstSeenLabel(formatDate(response.version.firstSeen), response.version.isBaseline)}
            </p>
          </EuiText>
        )}
        <EuiSpacer size="s" />
        <EuiFlexGroup gutterSize="m" responsive={false} wrap>
          {appVersionFilterRt.is(version) && (
            <EuiFlexItem grow={false}>
              <EuiText size="s">
                <EuiLink
                  href={sessionsHref({ appVersion: version })}
                  data-test-subj="digitalExperienceOverviewVersionSessionsLink"
                  {...getEbtProps({
                    action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_SESSIONS,
                    element: APPLICATION_OVERVIEW_EBT_ELEMENTS.VERSION_SESSIONS_LINK,
                  })}
                >
                  {VIEW_SESSIONS_LABEL}
                </EuiLink>
              </EuiText>
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false}>
            <EuiText size="s">
              <EuiLink
                href={versionErrorsHref(version)}
                data-test-subj="digitalExperienceOverviewVersionErrorsLink"
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_ERRORS,
                  element: APPLICATION_OVERVIEW_EBT_ELEMENTS.VERSION_ERRORS_LINK,
                })}
              >
                {VIEW_ERRORS_LABEL}
              </EuiLink>
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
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
            baseline={baseline}
            onChangeBaseline={setBaseline}
            errorGroupHref={(fingerprint) => versionErrorsHref(version, fingerprint)}
          />
        )}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
}

function ComparisonBody({
  response,
  baseline,
  onChangeBaseline,
  errorGroupHref,
}: {
  response: VersionComparisonResponse;
  baseline: Baseline;
  onChangeBaseline: (baseline: Baseline) => void;
  errorGroupHref: (fingerprint: string) => string;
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

  // The version before it can have no traffic in the range while the ones before that do, so the
  // pooled baseline is what there is to compare with.
  const selectedBaseline: Baseline = baseline === 'previous' && !previous ? 'all' : baseline;
  const baselineMetrics: VersionMetrics | undefined =
    selectedBaseline === 'previous' ? (previous ?? undefined) : allPrevious?.metrics;
  const options = [
    {
      id: 'previous',
      label: previous ? previousLabel(previous.version) : previousLabel('-'),
      isDisabled: !previous,
      'data-test-subj': 'digitalExperienceOverviewVersionBaseline-previous',
    },
    {
      id: 'all',
      label: allPrevious ? allPreviousLabel(allPrevious.versions) : allPreviousLabel(0),
      isDisabled: !allPrevious,
      'data-test-subj': 'digitalExperienceOverviewVersionBaseline-all',
    },
  ];

  return (
    <>
      {baselineMetrics ? (
        <>
          <EuiButtonGroup
            legend={BASELINE_LEGEND}
            buttonSize="compressed"
            isFullWidth
            options={options}
            idSelected={selectedBaseline}
            onChange={(id) => onChangeBaseline(id === 'all' ? 'all' : 'previous')}
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SELECT_VERSION_BASELINE,
              element: APPLICATION_OVERVIEW_EBT_ELEMENTS.VERSION_BASELINE,
            })}
          />
          <EuiSpacer size="m" />
          {(version.recordedSessions < MIN_VERSION_SESSIONS ||
            baselineMetrics.recordedSessions < MIN_VERSION_SESSIONS) && (
            <>
              <KbnWarningCallout
                title={lowSampleTitle}
                text={
                  <p>{lowSampleBody(version.recordedSessions, baselineMetrics.recordedSessions)}</p>
                }
                data-test-subj="digitalExperienceOverviewVersionLowSampleCallout"
              />
              <EuiSpacer size="m" />
            </>
          )}
          <ComparisonTable
            version={version}
            baselineMetrics={baselineMetrics}
            baselineName={
              selectedBaseline === 'previous' && previous ? previous.version : allPreviousName
            }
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

const VIEW_SESSIONS_LABEL = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.viewSessions',
  { defaultMessage: 'View the sessions of this version' }
);

const VIEW_ERRORS_LABEL = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.viewErrors',
  { defaultMessage: 'View the errors of this version' }
);

const lowSampleTitle = i18n.translate(
  'xpack.digitalExperience.overview.versions.comparison.lowSampleTitle',
  { defaultMessage: 'Too few sessions to call a change better or worse' }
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
}: {
  version: VersionMetrics & { version: string };
  baselineMetrics: VersionMetrics;
  baselineName: string;
}) {
  const { formatMetric, formatChange } = useVersionMetricFormat();
  const items: ComparisonRow[] = compareVersionMetrics(version, baselineMetrics).map(
    (comparison) => ({ ...comparison, label: VERSION_METRIC_LABELS[comparison.metric] })
  );
  const valueCell = (row: ComparisonRow, value: number | null, which: 'version' | 'baseline') => {
    if (value === null) {
      return <EmptyCellValue />;
    }
    // The vitals are colored by their rating, as on the Overview
    return isVitalMetric(row.metric) ? (
      <WebVitalValue
        vital={row.metric}
        value={value}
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
        const badge = VERDICT_BADGES[row.verdict];
        if (!badge) {
          return change ?? <EmptyCellValue />;
        }
        const { color, label } = badge;
        // A change from zero has no share to show, but its verdict still does: errors that a
        // release brings into an error-free baseline are the regression that matters.
        return (
          <EuiBadge
            color={color}
            data-test-subj={`digitalExperienceOverviewVersionVerdict-${row.metric}`}
          >
            {change === undefined ? label : `${change} · ${label}`}
          </EuiBadge>
        );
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
      <EuiText size="xs" color="subdued">
        <p>{sampleLabel(version.sessions, version.pageLoads)}</p>
      </EuiText>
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
  errorGroupHref: (fingerprint: string) => string;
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
