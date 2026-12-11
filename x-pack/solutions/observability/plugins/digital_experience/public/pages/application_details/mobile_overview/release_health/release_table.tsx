/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { orderBy, sumBy } from 'lodash';
import type { Criteria, EuiBasicTableColumn } from '@elastic/eui';
import { EuiBadge, EuiBasicTable, EuiHealth, EuiLink, EuiPanel, EuiToolTip } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import { codePointLength, MAX_RELEASE_LENGTH } from '../../../../../common/filter_lengths';
import { FILTER_LIMIT_TEXT } from '../../../../components/filter_limit_note';
import { FREEZE_REPORTS_LOOKBACK_MS } from '../../../../../common/mobile/freezes';
import { MIN_RELEASE_SESSIONS } from '../../../../../common/mobile/releases';
import type { MobileReleaseRow } from '../../../../../common/types/mobile';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  MOBILE_APPLICATION_EBT_ELEMENTS,
} from '../../../../ebt_constants';
import type { Formatters } from '../../../../hooks/use_formatters';
import { useFormatters } from '../../../../hooks/use_formatters';
import {
  MOBILE_CRASH_RATE_DESCRIPTION,
  MOBILE_ERROR_RATE_DESCRIPTION,
  MOBILE_USERS_DESCRIPTION,
  NOT_ENOUGH_DATA_LABEL,
  OTHER_RELEASE_LABEL,
  valueWithShareLabel,
} from '../../../../labels';
import { metricColumnPreset } from '../../../../utils/column_presets';
import { formatDurationMs } from '../../../../utils/format_duration';
import {
  APP_START_DESCRIPTIONS,
  APP_START_TITLES,
  NO_STARTS_OF_TYPE,
  appStartCountLabel,
} from '../app_start_labels';

const TABLE_CAPTION = i18n.translate('xpack.digitalExperience.mobile.releases.table.caption', {
  defaultMessage: 'Release health by app version',
});

const CRASH_RATE_NOT_ENOUGH_DATA_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.releases.table.crashRateNotEnoughDataTooltip',
  {
    defaultMessage:
      'A release needs at least {minSessions} sessions in the time range to show a crash rate.',
    values: { minSessions: MIN_RELEASE_SESSIONS },
  }
);

const NOT_ENOUGH_DATA_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.releases.table.notEnoughDataTooltip',
  {
    defaultMessage:
      'A release needs at least {minSessions} sessions in the time range to show an error rate.',
    values: { minSessions: MIN_RELEASE_SESSIONS },
  }
);

const COLD_START_NOT_ENOUGH_DATA_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.releases.table.coldStartNotEnoughDataTooltip',
  {
    defaultMessage:
      'A release needs at least {minSessions} sessions in the time range to show its cold start.',
    values: { minSessions: MIN_RELEASE_SESSIONS },
  }
);

const RELEASE_COLUMN = i18n.translate('xpack.digitalExperience.mobile.releases.table.release', {
  defaultMessage: 'Release',
});

const SESSIONS_COLUMN = i18n.translate('xpack.digitalExperience.mobile.releases.table.sessions', {
  defaultMessage: 'Sessions',
});

const SESSIONS_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.mobile.releases.table.sessionsDescription',
  {
    defaultMessage:
      "Distinct session.id values in this release in the time range, and their share of all releases' sessions.",
  }
);

const USERS_COLUMN = i18n.translate('xpack.digitalExperience.mobile.releases.table.users', {
  defaultMessage: 'Users',
});

const CRASH_RATE_COLUMN = i18n.translate(
  'xpack.digitalExperience.mobile.releases.table.crashRateLabel',
  { defaultMessage: 'Crash rate' }
);

const ERROR_RATE_COLUMN = i18n.translate(
  'xpack.digitalExperience.mobile.releases.table.errorRate',
  { defaultMessage: 'Error rate' }
);

const FREEZE_RATE_COLUMN = i18n.translate(
  'xpack.digitalExperience.mobile.releases.table.freezeRate',
  { defaultMessage: 'Freeze rate' }
);

const FREEZE_RATE_DESCRIPTION = i18n.translate(
  'xpack.digitalExperience.mobile.releases.table.freezeRateDescription',
  {
    defaultMessage:
      "Share of the release's sessions with at least one ANR (EDOT Android) or hang (EDOT iOS), on the platforms whose SDK has reported one. Whether a platform's SDK reports them is checked for the whole application, not per release, so a release on an older SDK that doesn't detect them reads 0%. Unlike Google Play's ANR rate, it counts sessions, not daily users, and every ANR, seen by the user or not.",
  }
);

const FREEZE_RATE_NOT_ENOUGH_DATA_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.releases.table.freezeRateNotEnoughDataTooltip',
  {
    defaultMessage:
      'A release needs at least {minSessions} sessions in the time range, on the platforms whose SDK reports freezes, to show a freeze rate.',
    values: { minSessions: MIN_RELEASE_SESSIONS },
  }
);

const FREEZES_NOT_REPORTED_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.releases.table.freezesNotReportedTooltip',
  {
    defaultMessage:
      "EDOT hasn't reported an ANR (Android) or a hang (iOS) for this application on this release's platforms over the time range or the {days} days before its end, so there's no freeze rate: their SDK versions may not detect freezes.",
    values: { days: FREEZE_REPORTS_LOOKBACK_MS / (24 * 60 * 60 * 1000) },
  }
);

const FREEZES_UNAVAILABLE_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.mobile.releases.table.freezesUnavailableTooltip',
  {
    defaultMessage:
      "Couldn't check whether EDOT reports this application's freezes, so there's no freeze rate. Reload the page to try again.",
  }
);

const filterLabel = (release: string, isSelected: boolean): string =>
  isSelected
    ? i18n.translate('xpack.digitalExperience.mobile.releases.table.removeFilter', {
        defaultMessage: 'Stop filtering by release {release}',
        values: { release },
      })
    : i18n.translate('xpack.digitalExperience.mobile.releases.table.filter', {
        defaultMessage: 'Filter by release {release}',
        values: { release },
      });

export type ReleaseSort = NonNullable<Criteria<MobileReleaseRow>['sort']>;

export const DEFAULT_RELEASE_SORT: ReleaseSort = { field: 'sessions', direction: 'desc' };

/** The rows by `sort`, "Other" last, then those without an error rate, then by release. */
export const sortReleases = (
  releases: readonly MobileReleaseRow[],
  { field, direction }: ReleaseSort
): MobileReleaseRow[] =>
  orderBy(
    releases,
    ['isOther', ({ [field]: value }) => value === null, field, 'release'],
    ['asc', 'asc', direction, 'desc']
  );

// Without a total, e.g. filtered to some releases, the share would be of those only
const formatSessions = (
  sessions: number,
  totalSessions: number | undefined,
  { formatNumber, formatKpiPercent }: Formatters
): string =>
  totalSessions !== undefined && totalSessions > 0
    ? valueWithShareLabel(formatNumber(sessions), formatKpiPercent(sessions / totalSessions))
    : formatNumber(sessions);

const releaseColumns = ({
  colors,
  formatters,
  totalSessions,
  selectedReleases,
  onToggleRelease,
  canAddRelease,
}: {
  colors: ReadonlyMap<string, string>;
  formatters: Formatters;
  totalSessions: number | undefined;
  selectedReleases: readonly string[];
  onToggleRelease: (release: string) => void;
  canAddRelease: boolean;
}): Array<EuiBasicTableColumn<MobileReleaseRow>> => [
  {
    field: 'release',
    name: RELEASE_COLUMN,
    'data-test-subj': 'digitalExperienceMobileReleaseName',
    render: (release: string, { isOther }) => {
      if (isOther) {
        return <EuiHealth color={colors.get(release)}>{OTHER_RELEASE_LABEL}</EuiHealth>;
      }
      // Longer than the URL and the routes accept, as the release picker leaves it out
      if (codePointLength(release) > MAX_RELEASE_LENGTH) {
        return <EuiHealth color={colors.get(release)}>{release}</EuiHealth>;
      }
      // A removable pill, so it's clear a click takes the filter off
      if (selectedReleases.includes(release)) {
        return (
          <EuiHealth color={colors.get(release)}>
            <EuiBadge
              color="hollow"
              iconType="cross"
              iconSide="right"
              onClick={() => onToggleRelease(release)}
              onClickAriaLabel={filterLabel(release, true)}
              data-test-subj="digitalExperienceMobileReleaseFilterLink"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
                element: MOBILE_APPLICATION_EBT_ELEMENTS.RELEASE_FILTER,
              })}
            >
              {release}
            </EuiBadge>
          </EuiHealth>
        );
      }
      if (!canAddRelease) {
        return (
          <EuiHealth color={colors.get(release)}>
            <EuiToolTip content={FILTER_LIMIT_TEXT}>
              <span tabIndex={0} data-test-subj="digitalExperienceMobileReleaseFilterFull">
                {release}
              </span>
            </EuiToolTip>
          </EuiHealth>
        );
      }
      return (
        <EuiHealth color={colors.get(release)}>
          <EuiLink
            color="text"
            aria-label={filterLabel(release, false)}
            onClick={() => onToggleRelease(release)}
            data-test-subj="digitalExperienceMobileReleaseFilterLink"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: MOBILE_APPLICATION_EBT_ELEMENTS.RELEASE_FILTER,
            })}
          >
            {release}
          </EuiLink>
        </EuiHealth>
      );
    },
  },
  {
    field: 'sessions',
    name: SESSIONS_COLUMN,
    nameTooltip: { content: SESSIONS_DESCRIPTION },
    ...metricColumnPreset<MobileReleaseRow>(),
    sortable: true,
    'data-test-subj': 'digitalExperienceMobileReleaseSessions',
    render: (sessions: number) => formatSessions(sessions, totalSessions, formatters),
  },
  {
    field: 'users',
    name: USERS_COLUMN,
    nameTooltip: { content: MOBILE_USERS_DESCRIPTION },
    ...metricColumnPreset<MobileReleaseRow>(),
    sortable: true,
    render: (users: number) => formatters.formatNumber(users),
  },
  {
    field: 'crashRate',
    name: CRASH_RATE_COLUMN,
    nameTooltip: { content: MOBILE_CRASH_RATE_DESCRIPTION },
    ...metricColumnPreset<MobileReleaseRow>(),
    sortable: true,
    'data-test-subj': 'digitalExperienceMobileReleaseCrashRate',
    render: (crashRate: number | null) =>
      crashRate === null ? (
        <EuiToolTip content={CRASH_RATE_NOT_ENOUGH_DATA_TOOLTIP}>
          <span tabIndex={0}>{NOT_ENOUGH_DATA_LABEL}</span>
        </EuiToolTip>
      ) : (
        formatters.formatPrecisePercent(crashRate)
      ),
  },
  {
    field: 'errorRate',
    name: ERROR_RATE_COLUMN,
    nameTooltip: { content: MOBILE_ERROR_RATE_DESCRIPTION },
    ...metricColumnPreset<MobileReleaseRow>(),
    sortable: true,
    'data-test-subj': 'digitalExperienceMobileReleaseErrorRate',
    render: (errorRate: number | null) =>
      errorRate === null ? (
        <EuiToolTip content={NOT_ENOUGH_DATA_TOOLTIP}>
          <span tabIndex={0}>{NOT_ENOUGH_DATA_LABEL}</span>
        </EuiToolTip>
      ) : (
        formatters.formatErrorRate(errorRate)
      ),
  },
  {
    field: 'freezeRate',
    name: FREEZE_RATE_COLUMN,
    nameTooltip: { content: FREEZE_RATE_DESCRIPTION },
    ...metricColumnPreset<MobileReleaseRow>(),
    sortable: true,
    'data-test-subj': 'digitalExperienceMobileReleaseFreezeRate',
    render: (freezeRate: number | null, { freezesReported }: MobileReleaseRow) => {
      if (!freezesReported) {
        return (
          <EuiToolTip
            content={
              freezesReported === null ? FREEZES_UNAVAILABLE_TOOLTIP : FREEZES_NOT_REPORTED_TOOLTIP
            }
          >
            <span tabIndex={0}>
              <EmptyCellValue />
            </span>
          </EuiToolTip>
        );
      }
      return freezeRate === null ? (
        <EuiToolTip content={FREEZE_RATE_NOT_ENOUGH_DATA_TOOLTIP}>
          <span tabIndex={0}>{NOT_ENOUGH_DATA_LABEL}</span>
        </EuiToolTip>
      ) : (
        formatters.formatPrecisePercent(freezeRate)
      );
    },
  },
  {
    field: 'coldStart',
    name: APP_START_TITLES.cold,
    nameTooltip: { content: APP_START_DESCRIPTIONS.cold },
    ...metricColumnPreset<MobileReleaseRow>(),
    sortable: true,
    'data-test-subj': 'digitalExperienceMobileReleaseColdStart',
    render: (coldStart: number | null, { sessions, coldStarts }: MobileReleaseRow) => {
      if (sessions < MIN_RELEASE_SESSIONS) {
        return (
          <EuiToolTip content={COLD_START_NOT_ENOUGH_DATA_TOOLTIP}>
            <span tabIndex={0}>{NOT_ENOUGH_DATA_LABEL}</span>
          </EuiToolTip>
        );
      }
      if (coldStart === null || coldStarts === 0) {
        return (
          <EuiToolTip content={NO_STARTS_OF_TYPE.cold}>
            <span tabIndex={0}>
              <EmptyCellValue />
            </span>
          </EuiToolTip>
        );
      }
      return (
        <EuiToolTip content={appStartCountLabel('cold', coldStarts)}>
          <span tabIndex={0}>{formatDurationMs(coldStart)}</span>
        </EuiToolTip>
      );
    },
  },
];

/**
 * The releases with their sessions, users, rates and cold start; a release adds itself to the
 * page's release filter, or takes itself off it.
 */
export function ReleaseTable({
  releases,
  colors,
  selectedReleases,
  onToggleRelease,
  canAddRelease,
  sort,
  onSort,
}: {
  releases: MobileReleaseRow[];
  colors: ReadonlyMap<string, string>;
  /** The releases the page's filter includes. */
  selectedReleases: readonly string[];
  onToggleRelease: (release: string) => void;
  /** Whether the release filter takes another value; a full one only lets releases off. */
  canAddRelease: boolean;
  sort: ReleaseSort;
  onSort: (sort: ReleaseSort) => void;
}) {
  const formatters = useFormatters();
  const totalSessions = selectedReleases.length === 0 ? sumBy(releases, 'sessions') : undefined;
  const items = useMemo(() => sortReleases(releases, sort), [releases, sort]);

  const onChange = ({ sort: nextSort }: Criteria<MobileReleaseRow>) => {
    if (nextSort) {
      onSort(nextSort);
    }
  };

  return (
    <EuiPanel hasBorder paddingSize="m">
      <EuiBasicTable<MobileReleaseRow>
        data-test-subj="digitalExperienceMobileReleaseTable"
        tableCaption={TABLE_CAPTION}
        tableLayout="auto"
        items={items}
        itemId="release"
        rowHeader="release"
        columns={releaseColumns({
          colors,
          formatters,
          totalSessions,
          selectedReleases,
          onToggleRelease,
          canAddRelease,
        })}
        sorting={{ sort }}
        onChange={onChange}
        rowProps={({ release }) => ({
          'data-test-subj': `digitalExperienceMobileReleaseRow-${release}`,
        })}
      />
    </EuiPanel>
  );
}
