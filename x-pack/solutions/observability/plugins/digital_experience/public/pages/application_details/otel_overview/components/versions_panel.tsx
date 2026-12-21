/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiInMemoryTable, EuiLink, EuiToolTip } from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import type { VersionRow } from '../../../../../common/types/versions';
import {
  MIN_VERSION_SESSIONS,
  failedHttpRatioOf,
  jsErrorsPerLoadOf,
  type VersionComparedMetric,
} from '../../../../../common/versions';
import { DataPanel } from '../../../../components/data_panel';
import {
  useIsHttpUnfiltered,
  usePageFilterNote,
  withNote,
} from '../../../../components/page_filter_support';
import { WebVitalValue } from '../../../../components/web_vital_badges';
import {
  APPLICATION_OVERVIEW_EBT_ELEMENTS,
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
} from '../../../../ebt_constants';
import { useFormatters } from '../../../../hooks/use_formatters';
import { useFrustrationDashboardAvailable } from '../../../../hooks/use_frustration_dashboard_available';
import {
  FIRST_SEEN_LABEL,
  LAST_SEEN_LABEL,
  PAGE_LOADS_LABEL,
  SESSIONS_LABEL,
  VERSION_LABEL,
} from '../../../../labels';
import { renderLastSeen } from '../../../../utils/render_last_seen';
import { metricColumnPreset, timeColumnPreset } from '../../../../utils/column_presets';
import {
  VERSION_METRIC_LABELS,
  isVitalMetric,
  useVersionMetricFormat,
} from '../utils/version_metrics';

const TITLE = i18n.translate('xpack.digitalExperience.overview.versions.title', {
  defaultMessage: 'Versions',
});

const SUBTITLE = i18n.translate('xpack.digitalExperience.overview.versions.subtitle', {
  defaultMessage:
    'The busiest versions and the newest, the newest first seen first. The first time a version shows up marks its release. Select a version to compare it with the one before it.',
});

const EMPTY_MESSAGE = i18n.translate('xpack.digitalExperience.overview.versions.empty', {
  defaultMessage:
    'No version in this time range. EDOT Browser reports the version of an application as the service.version resource attribute.',
});

const LOW_SAMPLE_LABEL = i18n.translate('xpack.digitalExperience.overview.versions.lowSample', {
  defaultMessage: 'Few sessions',
});

const lowSampleTooltip = i18n.translate('xpack.digitalExperience.overview.versions.lowSampleTip', {
  defaultMessage:
    'Fewer than {min} recorded sessions ran this version: its rates swing with a few sessions, so they are not called better or worse than another version’s. Canary and internal traffic often skew a young version.',
  values: { min: MIN_VERSION_SESSIONS },
});

const DASHBOARD_LINK = i18n.translate('xpack.digitalExperience.overview.versions.dashboardLink', {
  defaultMessage: 'View dashboard',
});

const compareLabel = (version: string) =>
  i18n.translate('xpack.digitalExperience.overview.versions.compareLabel', {
    defaultMessage: 'Compare version {version} with the version before it',
    values: { version },
  });

const showingLabel = (shown: number, total: number) =>
  i18n.translate('xpack.digitalExperience.overview.versions.showing', {
    defaultMessage: 'Showing the busiest and newest {shown} of {total} versions.',
    values: { shown, total },
  });

/** A version with the rates that the table shows beside its counts. */
interface VersionTableRow extends VersionRow {
  jsErrorsPerLoad: number | null;
  failedHttpRatio: number | null;
}

const toTableRow = (row: VersionRow): VersionTableRow => ({
  ...row,
  jsErrorsPerLoad: jsErrorsPerLoadOf(row),
  failedHttpRatio: failedHttpRatioOf(row),
});

/**
 * The versions of the application, the newest first seen first, each with its sessions and its
 * vitals, JS errors and failed requests; a version opens its comparison with the ones before it.
 */
export function VersionsPanel({
  versions,
  totalVersions,
  isLoading,
  onSelectVersion,
  dashboardHref,
}: {
  versions: VersionRow[];
  totalVersions: number;
  isLoading: boolean;
  onSelectVersion: (version: string) => void;
  /** The versions dashboard; a link to it is in the header when it can be shown. */
  dashboardHref?: string;
}) {
  const isDashboardAvailable = useFrustrationDashboardAvailable();
  const formatters = useFormatters();
  const { formatNumber } = formatters;
  const renderSeen = renderLastSeen(formatters);
  const { formatMetric } = useVersionMetricFormat();
  const pageFilterNote = usePageFilterNote('versions');
  const isHttpUnfiltered = useIsHttpUnfiltered();
  const items = versions.map(toTableRow);

  const metricColumn = (
    metric: VersionComparedMetric,
    field: keyof VersionTableRow
  ): EuiBasicTableColumn<VersionTableRow> => ({
    field,
    name: VERSION_METRIC_LABELS[metric],
    'data-test-subj': `digitalExperienceOverviewVersionsColumn-${metric}`,
    ...metricColumnPreset<VersionTableRow>(),
    render: (value: number | null) => {
      // The requests carry no page, so no page filter narrows them: not the application's as the page's.
      if (value === null || (metric === 'failedHttpRatio' && isHttpUnfiltered)) {
        return <EmptyCellValue />;
      }
      // The vitals are colored by their rating, as in the Overview's top pages
      return isVitalMetric(metric) ? (
        <WebVitalValue
          vital={metric}
          value={value}
          data-test-subj={`digitalExperienceOverviewVersionVital-${metric}`}
        />
      ) : (
        formatMetric(metric, value)
      );
    },
  });

  const columns: Array<EuiBasicTableColumn<VersionTableRow>> = [
    {
      field: 'version',
      name: VERSION_LABEL,
      // One line, so a version never wraps letter by letter
      className: 'eui-textNoWrap',
      minWidth: '16em',
      render: (version: string, { recordedSessions }: VersionTableRow) => (
        <>
          <EuiLink
            onClick={() => onSelectVersion(version)}
            aria-label={compareLabel(version)}
            data-test-subj="digitalExperienceOverviewVersionLink"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_VERSION_COMPARISON,
              element: APPLICATION_OVERVIEW_EBT_ELEMENTS.VERSION_COMPARISON_LINK,
            })}
          >
            {version}
          </EuiLink>
          {recordedSessions < MIN_VERSION_SESSIONS && (
            <EuiToolTip content={lowSampleTooltip}>
              <EuiBadge
                color="hollow"
                tabIndex={0}
                css={{ marginInlineStart: 8 }}
                data-test-subj="digitalExperienceOverviewVersionLowSample"
              >
                {LOW_SAMPLE_LABEL}
              </EuiBadge>
            </EuiToolTip>
          )}
        </>
      ),
    },
    {
      field: 'sessions',
      name: SESSIONS_LABEL,
      ...metricColumnPreset<VersionTableRow>(),
      render: (sessions: number) => formatNumber(sessions),
    },
    {
      field: 'pageLoads',
      name: PAGE_LOADS_LABEL,
      ...metricColumnPreset<VersionTableRow>(),
      render: (pageLoads: number) => formatNumber(pageLoads),
    },
    metricColumn('lcp', 'lcp'),
    metricColumn('inp', 'inp'),
    metricColumn('cls', 'cls'),
    metricColumn('jsErrorsPerLoad', 'jsErrorsPerLoad'),
    metricColumn('failedHttpRatio', 'failedHttpRatio'),
    {
      field: 'firstSeen',
      name: FIRST_SEEN_LABEL,
      ...timeColumnPreset<VersionTableRow>(),
      render: (firstSeen: number, { isBaseline }: VersionTableRow) => {
        const seen = renderSeen(new Date(firstSeen).toISOString());
        // Already running when the data starts: when it was first read is not its release.
        return isBaseline ? (
          // In one element: a text node beside the cell's elements loses its space in the cell's flex
          <span>
            <FormattedMessage
              id="xpack.digitalExperience.overview.versions.baselineFirstSeen"
              defaultMessage="{time} or earlier"
              values={{ time: seen }}
            />
          </span>
        ) : (
          seen
        );
      },
    },
    {
      field: 'lastSeen',
      name: LAST_SEEN_LABEL,
      ...timeColumnPreset<VersionTableRow>(),
      render: (lastSeen: number) => renderSeen(new Date(lastSeen).toISOString()),
    },
  ];

  return (
    <DataPanel
      title={TITLE}
      subtitle={withNote(
        totalVersions > versions.length
          ? `${SUBTITLE} ${showingLabel(versions.length, totalVersions)}`
          : SUBTITLE,
        pageFilterNote
      )}
      actions={
        isDashboardAvailable && dashboardHref !== undefined ? (
          <EuiLink
            href={dashboardHref}
            data-test-subj="digitalExperienceOverviewVersionsDashboardLink"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_DASHBOARD,
              element: APPLICATION_OVERVIEW_EBT_ELEMENTS.VERSIONS_DASHBOARD_LINK,
            })}
          >
            {DASHBOARD_LINK}
          </EuiLink>
        ) : undefined
      }
      isLoading={isLoading}
      isEmpty={versions.length === 0}
      emptyMessage={EMPTY_MESSAGE}
      showInstrumentationDocs
      data-test-subj="digitalExperienceOverviewVersions"
    >
      <EuiInMemoryTable<VersionTableRow>
        tableCaption={TITLE}
        items={items}
        columns={columns}
        rowHeader="version"
        tableLayout="auto"
        scrollableInline
      />
    </DataPanel>
  );
}
