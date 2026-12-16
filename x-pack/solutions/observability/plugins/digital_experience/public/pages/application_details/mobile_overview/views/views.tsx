/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { EuiFlexGrid, EuiFlexItem, EuiInMemoryTable, EuiLink, EuiPanel } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import { toggleFilterValue } from '../../../../../common/filter_values';
import { MOBILE_VIEWS_MIN_LOADS } from '../../../../../common/mobile/views';
import type {
  MobileViewCrashes,
  MobileViewErrors,
  MobileViewLoadTime,
  MobileViewUsage,
  MobileViewsResponse,
} from '../../../../../common/types/mobile';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  MOBILE_APPLICATION_EBT_ELEMENTS,
} from '../../../../ebt_constants';
import { useFormatters, type Formatters } from '../../../../hooks/use_formatters';
import { useMobileFilters } from '../../../../hooks/use_mobile_filters';
import { metricColumnPreset } from '../../../../utils/column_presets';
import { formatDurationMs } from '../../../../utils/format_duration';
import { PanelHeader } from '../chart_panel';
import { MobileSectionBody, MobileSectionFrame } from '../mobile_section';
import { RawEventsPartialAccessCallout } from '../raw_events_partial_access_callout';
import { RawEventsQueryCallout } from '../raw_events_query_callout';
import type { MobileViewsState } from './use_mobile_views';

const TITLE = i18n.translate('xpack.digitalExperience.mobile.views.title', {
  defaultMessage: 'Views',
});

const LOAD_ERROR_TITLE = i18n.translate('xpack.digitalExperience.mobile.views.loadError', {
  defaultMessage: 'Could not load the views',
});

const TABLE_LOAD_ERROR = i18n.translate('xpack.digitalExperience.mobile.views.tableLoadError', {
  defaultMessage: 'This table could not be loaded. Refresh to try again.',
});

const LOADING_LABEL = i18n.translate('xpack.digitalExperience.mobile.views.loading', {
  defaultMessage: 'Loading the views',
});

const NO_VIEWS_DESCRIPTION = i18n.translate('xpack.digitalExperience.mobile.views.empty', {
  defaultMessage:
    'No screens in this time range. The SDKs report a screen with the app.screen.name attribute on the screen load spans and on every span and log written while it is shown. Screens built with Compose or SwiftUI report a name only if the app sets one.',
});

const NO_ROWS = i18n.translate('xpack.digitalExperience.mobile.views.noRows', {
  defaultMessage: 'No screens to rank',
});

const SCREEN_COLUMN = i18n.translate('xpack.digitalExperience.mobile.views.screenColumn', {
  defaultMessage: 'Screen',
});

const LOADS_COLUMN = i18n.translate('xpack.digitalExperience.mobile.views.loadsColumn', {
  defaultMessage: 'Loads',
});

const filterLabel = (screen: string, isSelected: boolean) =>
  isSelected
    ? i18n.translate('xpack.digitalExperience.mobile.views.unfilterLabel', {
        defaultMessage: 'Stop filtering by {screen}',
        values: { screen },
      })
    : i18n.translate('xpack.digitalExperience.mobile.views.filterLabel', {
        defaultMessage: 'Filter by {screen}',
        values: { screen },
      });

const LOAD_TIME_TOOLTIP = i18n.translate('xpack.digitalExperience.mobile.views.loadTimeTooltip', {
  defaultMessage:
    'Average time from the start of the screen to when it has appeared, Android and iOS together. On iOS it includes the transition animation, and rotating an Android activity counts as a new load. Screens with fewer than {minLoads} loads are not ranked.',
  values: { minLoads: MOBILE_VIEWS_MIN_LOADS },
});

const USAGE_TOOLTIP = i18n.translate('xpack.digitalExperience.mobile.views.usageTooltip', {
  defaultMessage:
    'The screens with the most loads. Users are the distinct installations that loaded the screen.',
});

const ERRORS_TOOLTIP = i18n.translate('xpack.digitalExperience.mobile.views.errorsTooltip', {
  defaultMessage:
    'The screens with the most handled errors. The error rate is the errors divided by the loads of the screen.',
});

const CRASHES_TOOLTIP = i18n.translate('xpack.digitalExperience.mobile.views.crashesTooltip', {
  defaultMessage: 'The screens the app was on when it crashed.',
});

/** The screen name as a link that toggles the page's screen filter on it. */
function ScreenLink({ screen }: { screen: string }) {
  const { filters, setFilter } = useMobileFilters();
  const values = filters.screen ?? [];
  const isSelected = values.some(({ value, exclude }) => value === screen && !exclude);

  return (
    <EuiLink
      onClick={() => setFilter('screen', toggleFilterValue(values, screen, false))}
      aria-label={filterLabel(screen, isSelected)}
      data-test-subj="digitalExperienceMobileViewRow"
      {...getEbtProps({
        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
        element: MOBILE_APPLICATION_EBT_ELEMENTS.SCREEN_FILTER,
      })}
    >
      {screen}
    </EuiLink>
  );
}

interface ViewRow {
  screen: string;
}

const screenColumn = <TRow extends ViewRow>(): EuiBasicTableColumn<TRow> => ({
  field: 'screen',
  name: SCREEN_COLUMN,
  truncateText: true,
  sortable: true,
  render: (screen: string) => <ScreenLink screen={screen} />,
});

/** A sortable count column. */
const countColumn = <TRow extends ViewRow>(
  field: keyof TRow & string,
  name: string,
  { formatNumber }: Formatters
): EuiBasicTableColumn<TRow> => ({
  field,
  name,
  ...metricColumnPreset<TRow>(),
  sortable: true,
  render: (value: number) => formatNumber(value),
});

function ViewsTable<TRow extends ViewRow>({
  title,
  tooltip,
  items,
  hasFailed,
  columns,
  sortField,
  'data-test-subj': dataTestSubj,
}: {
  title: string;
  tooltip: string;
  items: TRow[];
  /** Whether its query failed, while the other tables' didn't. */
  hasFailed: boolean;
  columns: Array<EuiBasicTableColumn<TRow>>;
  /** The column the table ranks by, as the server does. */
  sortField: keyof TRow & string;
  'data-test-subj': string;
}) {
  return (
    <EuiPanel hasBorder data-test-subj={dataTestSubj}>
      <PanelHeader title={title} tooltip={tooltip} />
      <EuiInMemoryTable<TRow>
        tableCaption={title}
        tableLayout="auto"
        items={items}
        error={hasFailed ? TABLE_LOAD_ERROR : undefined}
        itemId="screen"
        rowHeader="screen"
        columns={columns}
        sorting={{ sort: { field: sortField, direction: 'desc' } }}
        allowNeutralSort={false}
        noItemsMessage={NO_ROWS}
        rowProps={({ screen }) => ({ 'data-test-subj': `${dataTestSubj}Row-${screen}` })}
      />
    </EuiPanel>
  );
}

/** Whether no table of the Views section has a row, nor failed, so may have some. */
export const isEmptyViews = ({
  byUsage,
  byErrors,
  slowest,
  crashes,
  failedTables,
}: MobileViewsResponse): boolean =>
  byUsage.length + byErrors.length + slowest.length + crashes.length + failedTables.length === 0;

/** The tables of the Views section; each row's screen filters the page to it. */
export function ViewsTables({ views }: { views: MobileViewsResponse }) {
  const formatters = useFormatters();

  const usageColumns: Array<EuiBasicTableColumn<MobileViewUsage>> = [
    screenColumn(),
    countColumn('loads', LOADS_COLUMN, formatters),
    countColumn(
      'users',
      i18n.translate('xpack.digitalExperience.mobile.views.usersColumn', {
        defaultMessage: 'Users',
      }),
      formatters
    ),
  ];
  const errorColumns: Array<EuiBasicTableColumn<MobileViewErrors>> = [
    screenColumn(),
    countColumn(
      'errors',
      i18n.translate('xpack.digitalExperience.mobile.views.errorsColumn', {
        defaultMessage: 'Errors',
      }),
      formatters
    ),
    {
      field: 'errorRate',
      name: i18n.translate('xpack.digitalExperience.mobile.views.errorRateColumn', {
        defaultMessage: 'Error rate',
      }),
      ...metricColumnPreset<MobileViewErrors>(),
      // Below any rate, so the screens without loads end up last when sorted by the highest rates
      sortable: ({ errorRate }: MobileViewErrors) => errorRate ?? -1,
      render: (errorRate: number | null) =>
        errorRate === null ? <EmptyCellValue /> : formatters.formatPrecisePercent(errorRate),
    },
  ];
  const slowestColumns: Array<EuiBasicTableColumn<MobileViewLoadTime>> = [
    screenColumn(),
    {
      field: 'averageLoadTimeMs',
      name: i18n.translate('xpack.digitalExperience.mobile.views.loadTimeColumn', {
        defaultMessage: 'Avg. load time',
      }),
      ...metricColumnPreset<MobileViewLoadTime>(),
      sortable: true,
      render: formatDurationMs,
    },
    countColumn('loads', LOADS_COLUMN, formatters),
  ];
  const crashColumns: Array<EuiBasicTableColumn<MobileViewCrashes>> = [
    screenColumn(),
    countColumn(
      'crashes',
      i18n.translate('xpack.digitalExperience.mobile.views.crashesColumn', {
        defaultMessage: 'Crashes',
      }),
      formatters
    ),
  ];

  return (
    <EuiFlexGrid columns={2} gutterSize="m">
      <EuiFlexItem>
        <ViewsTable
          title={i18n.translate('xpack.digitalExperience.mobile.views.usageTitle', {
            defaultMessage: 'Top views by usage',
          })}
          tooltip={USAGE_TOOLTIP}
          items={views.byUsage}
          hasFailed={views.failedTables.includes('byUsage')}
          columns={usageColumns}
          sortField="loads"
          data-test-subj="digitalExperienceMobileViewsByUsage"
        />
      </EuiFlexItem>
      <EuiFlexItem>
        <ViewsTable
          title={i18n.translate('xpack.digitalExperience.mobile.views.errorsTitle', {
            defaultMessage: 'Top views by errors',
          })}
          tooltip={ERRORS_TOOLTIP}
          items={views.byErrors}
          hasFailed={views.failedTables.includes('byErrors')}
          columns={errorColumns}
          sortField="errors"
          data-test-subj="digitalExperienceMobileViewsByErrors"
        />
      </EuiFlexItem>
      <EuiFlexItem>
        <ViewsTable
          title={i18n.translate('xpack.digitalExperience.mobile.views.slowestTitle', {
            defaultMessage: 'Slowest views by load time',
          })}
          tooltip={LOAD_TIME_TOOLTIP}
          items={views.slowest}
          hasFailed={views.failedTables.includes('slowest')}
          columns={slowestColumns}
          sortField="averageLoadTimeMs"
          data-test-subj="digitalExperienceMobileViewsSlowest"
        />
      </EuiFlexItem>
      <EuiFlexItem>
        <ViewsTable
          title={i18n.translate('xpack.digitalExperience.mobile.views.crashesTitle', {
            defaultMessage: 'Crashes per view',
          })}
          tooltip={CRASHES_TOOLTIP}
          items={views.crashes}
          hasFailed={views.failedTables.includes('crashes')}
          columns={crashColumns}
          sortField="crashes"
          data-test-subj="digitalExperienceMobileViewsCrashes"
        />
      </EuiFlexItem>
    </EuiFlexGrid>
  );
}

/** What the application's screens do: its most used, most failing and slowest, and where it crashes. */
export function Views({
  viewsState: { views: response, ...state },
  isQueryIgnored,
}: {
  viewsState: MobileViewsState;
  /** Whether the Overview has a search query, which the tables can't apply to the events. */
  isQueryIgnored: boolean;
}) {
  return (
    <MobileSectionFrame title={TITLE} data-test-subj="digitalExperienceMobileViews">
      <RawEventsQueryCallout
        isQueryIgnored={isQueryIgnored}
        data-test-subj="digitalExperienceMobileViewsQueryIgnored"
      />
      {/* Above the empty state too, which may only mean the user can't read the screens. */}
      <RawEventsPartialAccessCallout
        isPartial={!state.error && Boolean(response?.isPartial)}
        data-test-subj="digitalExperienceMobileViewsPartialAccess"
      />
      <MobileSectionBody
        state={{ response, ...state }}
        isEmpty={isEmptyViews}
        emptyMessage={NO_VIEWS_DESCRIPTION}
        loadErrorTitle={LOAD_ERROR_TITLE}
        loadingLabel={LOADING_LABEL}
        testSubjPrefix="digitalExperienceMobileViews"
      >
        {(views) => <ViewsTables views={views} />}
      </MobileSectionBody>
    </MobileSectionFrame>
  );
}
