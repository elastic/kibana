/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import type { ReactNode } from 'react';
import { omit } from 'lodash';
import { css } from '@emotion/react';
import { EuiFlexGroup, EuiFlexItem, EuiHighlight, EuiInMemoryTable, EuiLink } from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import { EBT_CLICK_ACTIONS, getEbtProps } from '@kbn/ebt-click';
import { APPLICATION_SOURCE, APPLICATION_TYPE } from '../../../../common/application_source';
import type {
  ComparedValue,
  MobileApplicationSummary,
} from '../../../../common/types/applications';
import { ExperienceScoreExplanation } from '../../../components/experience_info';
import { ExperienceScore } from '../../../components/apdex_score';
import { experienceSessions } from '../../../../common/experience_score';
import { PlatformBadges } from '../../../components/platform_badges';
import { DIGITAL_EXPERIENCE_FEATURE_ID } from '../../../../common/feature';
import { APPLICATIONS_LIST_EBT_ELEMENTS } from '../../../ebt_constants';
import { useDigitalExperienceRouter } from '../../../hooks/use_digital_experience_router';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { useListQuery } from '../../../hooks/use_list_query';
import { useFormatters } from '../../../hooks/use_formatters';
import type { Formatters } from '../../../hooks/use_formatters';
import {
  LAST_SEEN_LABEL,
  MOBILE_CRASH_FREE_SESSIONS_DESCRIPTION,
  MOBILE_ERROR_RATE_DESCRIPTION,
  MOBILE_USERS_DESCRIPTION,
  NOT_ENOUGH_DATA_LABEL,
  SESSIONS_LABEL,
  valueWithChangeLabel,
} from '../../../labels';
import { formatChange } from '../../../utils/compared_value';
import {
  applicationColumnPreset,
  metricColumnPreset,
  timeColumnPreset,
} from '../../../utils/column_presets';
import { ApplicationAlerts } from '../components/application_alerts';
import { renderLastSeen } from '../../../utils/render_last_seen';
import type { IngestColumnState } from '../components/ingest_column';
import { SORT_BY_INGEST, ingestColumn } from '../components/ingest_column';

const columnNames = {
  application: i18n.translate('xpack.digitalExperience.applications.mobile.applicationColumn', {
    defaultMessage: 'Mobile application',
  }),
  latestRelease: i18n.translate('xpack.digitalExperience.applications.mobile.latestReleaseColumn', {
    defaultMessage: 'Latest release',
  }),
  users: i18n.translate('xpack.digitalExperience.applications.mobile.usersColumn', {
    defaultMessage: 'Users',
  }),
  crashFree: i18n.translate('xpack.digitalExperience.applications.mobile.crashFreeColumn', {
    defaultMessage: 'Crash-free sessions',
  }),
  sessionApdex: i18n.translate('xpack.digitalExperience.applications.mobile.sessionApdexColumn', {
    defaultMessage: 'Session Apdex',
  }),
  errorRate: i18n.translate('xpack.digitalExperience.applications.mobile.errorRateColumn', {
    defaultMessage: 'Error rate',
  }),
};

const getRowId = ({ serviceName }: MobileApplicationSummary) => serviceName;

const nameCss = css({ minWidth: 0 });

const renderCrashFree = (formatters: Formatters) => (compared: ComparedValue) => {
  const { value } = compared;
  if (value === null) {
    return <span data-test-subj="digitalExperienceMobileCrashFree">{NOT_ENOUGH_DATA_LABEL}</span>;
  }
  const formatted = formatters.formatPrecisePercent(value);
  const change = formatChange(compared, 'percentagePoints', formatters);
  return (
    <span data-test-subj="digitalExperienceMobileCrashFree">
      {change === null ? formatted : valueWithChangeLabel(formatted, change.label)}
    </span>
  );
};

const renderExperienceScore =
  (formatters: Formatters) =>
  (compared: ComparedValue, { experienceCounts }: MobileApplicationSummary) => {
    const { value } = compared;
    if (value === null) {
      return (
        <span data-test-subj="digitalExperienceMobileExperienceScore">{NOT_ENOUGH_DATA_LABEL}</span>
      );
    }
    const change = formatChange(compared, 'score', formatters);
    return (
      <span data-test-subj="digitalExperienceMobileExperienceScore">
        <ExperienceScore
          score={value}
          samples={experienceSessions(experienceCounts)}
          data-test-subj="digitalExperienceMobileExperienceScoreValue"
        />
        {change && ` (${change.label})`}
      </span>
    );
  };

/** The mobile applications, with the columns that suit them; sorted by ingest. */
export function MobileApplicationsTable({
  items,
  searchTerm,
  isLoading,
  noItemsMessage,
  ingest,
  activeAlertCounts,
}: {
  items: MobileApplicationSummary[];
  searchTerm: string;
  isLoading: boolean;
  /** Shown instead of rows: loading, an error, no match or no mobile data. */
  noItemsMessage: ReactNode;
  /** The rows' ingest, which loads apart from them. */
  ingest: IngestColumnState;
  /** Active Universal Alerting episode counts keyed by application `serviceName`. */
  activeAlertCounts?: Readonly<Record<string, number>>;
}) {
  const { application } = useKibanaServices();
  const router = useDigitalExperienceRouter();
  const fullListQuery = useListQuery();
  // The Web tab's filter doesn't apply to mobile applications, so their links leave it out.
  const listQuery = useMemo(() => omit(fullListQuery, 'sourceFilter'), [fullListQuery]);
  const formatters = useFormatters();
  const { formatNumber } = formatters;

  const columns = useMemo<Array<EuiBasicTableColumn<MobileApplicationSummary>>>(
    () => [
      {
        field: 'serviceName',
        name: columnNames.application,
        ...applicationColumnPreset<MobileApplicationSummary>(),
        sortable: true,
        render: (serviceName: string, { platforms, framework }: MobileApplicationSummary) => (
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false} css={nameCss}>
              <EuiLink
                data-test-subj="digitalExperienceMobileApplicationLink"
                {...getEbtProps({
                  action: EBT_CLICK_ACTIONS.VIEW_SERVICE,
                  element: APPLICATIONS_LIST_EBT_ELEMENTS.APPLICATION_LINK,
                })}
                className="eui-textTruncate"
                href={application.getUrlForApp(DIGITAL_EXPERIENCE_FEATURE_ID, {
                  path: router.link('/{serviceName}', {
                    path: { serviceName },
                    // EDOT data of a mobile application, which opens the mobile page.
                    query: {
                      ...listQuery,
                      source: APPLICATION_SOURCE.otel,
                      applicationType: APPLICATION_TYPE.mobile,
                    },
                  }),
                })}
              >
                <EuiHighlight search={searchTerm}>{serviceName}</EuiHighlight>
              </EuiLink>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <PlatformBadges
                data-test-subj="digitalExperienceMobilePlatforms"
                platforms={platforms}
                framework={framework}
              />
            </EuiFlexItem>
            <ApplicationAlerts
              serviceName={serviceName}
              platforms={platforms}
              listQuery={listQuery}
              activeAlertCount={activeAlertCounts?.[serviceName]}
            />
          </EuiFlexGroup>
        ),
      },
      {
        field: 'latestRelease',
        name: columnNames.latestRelease,
        ...metricColumnPreset<MobileApplicationSummary>(),
        render: (release: string | null) =>
          release === null ? (
            <EmptyCellValue />
          ) : (
            <span data-test-subj="digitalExperienceMobileLatestRelease">{release}</span>
          ),
      },
      ingestColumn<MobileApplicationSummary>(ingest),
      {
        field: 'sessions.count',
        name: SESSIONS_LABEL,
        dataType: 'number',
        sortable: true,
        ...metricColumnPreset<MobileApplicationSummary>(),
        render: (count: number) => (
          <span data-test-subj="digitalExperienceMobileSessions">{formatNumber(count)}</span>
        ),
      },
      {
        field: 'users.count',
        name: columnNames.users,
        nameTooltip: { content: MOBILE_USERS_DESCRIPTION },
        dataType: 'number',
        sortable: true,
        ...metricColumnPreset<MobileApplicationSummary>(),
        render: (count: number) => formatNumber(count),
      },
      {
        field: 'crashFreeSessions',
        name: columnNames.crashFree,
        nameTooltip: { content: MOBILE_CRASH_FREE_SESSIONS_DESCRIPTION },
        // `null` sorts last in both directions, so the worst-crashing apps lead an ascending sort.
        sortable: ({ crashFreeSessions }: MobileApplicationSummary) => crashFreeSessions.value,
        ...metricColumnPreset<MobileApplicationSummary>(),
        render: renderCrashFree(formatters),
      },
      {
        field: 'experienceScore',
        name: columnNames.sessionApdex,
        nameTooltip: { content: <ExperienceScoreExplanation applicationType="mobile" /> },
        // `null` sorts last in both directions.
        sortable: ({ experienceScore }: MobileApplicationSummary) => experienceScore.value,
        ...metricColumnPreset<MobileApplicationSummary>(),
        render: renderExperienceScore(formatters),
      },
      {
        field: 'errorRate',
        name: columnNames.errorRate,
        nameTooltip: { content: MOBILE_ERROR_RATE_DESCRIPTION },
        sortable: true,
        ...metricColumnPreset<MobileApplicationSummary>(),
        // Two decimals, as the web table's error rate, so the column's values line up.
        render: (rate: number | null) =>
          rate === null ? (
            <EmptyCellValue />
          ) : (
            <span data-test-subj="digitalExperienceMobileErrorRate">{rate.toFixed(2)}</span>
          ),
      },
      {
        field: 'lastSeen',
        name: LAST_SEEN_LABEL,
        sortable: true,
        ...timeColumnPreset<MobileApplicationSummary>(),
        render: renderLastSeen(formatters),
      },
    ],
    [
      application,
      router,
      listQuery,
      searchTerm,
      formatters,
      formatNumber,
      ingest,
      activeAlertCounts,
    ]
  );

  return (
    <EuiInMemoryTable<MobileApplicationSummary>
      data-test-subj="digitalExperienceMobileApplicationsTable"
      tableCaption={columnNames.application}
      items={items}
      itemId={getRowId}
      columns={columns}
      tableLayout="auto"
      scrollableInline
      pagination={true}
      sorting={SORT_BY_INGEST}
      loading={isLoading}
      noItemsMessage={noItemsMessage}
    />
  );
}
