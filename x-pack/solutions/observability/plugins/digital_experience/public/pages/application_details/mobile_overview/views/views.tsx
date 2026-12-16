/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { EuiBasicTable, EuiFlexGrid, EuiFlexItem, EuiLink, EuiPanel } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import {
  MOBILE_VIEWS_MIN_LOADS,
  type MobileViewCrashes,
  type MobileViewErrors,
  type MobileViewLoadTime,
  type MobileViewUsage,
  type MobileViewsResponse,
} from '../../../../../common/mobile/views';
import {
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
  MOBILE_APPLICATION_EBT_ELEMENTS,
} from '../../../../ebt_constants';
import { useFormatters } from '../../../../hooks/use_formatters';
import { useQueryParam } from '../../../../hooks/use_query_param';
import { formatDurationMs } from '../../../../utils/format_duration';
import { PanelHeader } from '../chart_panel';
import { MobileSection } from '../mobile_section';
import type { MobileViewsState } from './use_mobile_views';

const TITLE = i18n.translate('xpack.digitalExperience.mobile.views.title', {
  defaultMessage: 'Views',
});

const LOAD_ERROR_TITLE = i18n.translate('xpack.digitalExperience.mobile.views.loadError', {
  defaultMessage: 'Could not load the views',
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

const filterLabel = (screen: string) =>
  i18n.translate('xpack.digitalExperience.mobile.views.filterLabel', {
    defaultMessage: 'Show only the sessions that showed {screen}',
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

/** The screen name as a link that filters the Overview to it. */
function ScreenLink({ screen }: { screen: string }) {
  const { setValue: setScreen } = useQueryParam('screen');

  return (
    <EuiLink
      onClick={() => setScreen(screen)}
      aria-label={filterLabel(screen)}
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

const screenColumn = <TRow extends { screen: string }>(): EuiBasicTableColumn<TRow> => ({
  field: 'screen',
  name: SCREEN_COLUMN,
  truncateText: true,
  render: (screen: string) => <ScreenLink screen={screen} />,
});

function ViewsTable<TRow extends { screen: string }>({
  title,
  tooltip,
  items,
  columns,
  'data-test-subj': dataTestSubj,
}: {
  title: string;
  tooltip: string;
  items: TRow[];
  columns: Array<EuiBasicTableColumn<TRow>>;
  'data-test-subj': string;
}) {
  return (
    <EuiPanel hasBorder data-test-subj={dataTestSubj}>
      <PanelHeader title={title} tooltip={tooltip} />
      <EuiBasicTable<TRow>
        tableCaption={title}
        items={items}
        columns={columns}
        noItemsMessage={NO_ROWS}
        rowProps={({ screen }) => ({ 'data-test-subj': `${dataTestSubj}Row-${screen}` })}
      />
    </EuiPanel>
  );
}

const isEmptyViews = ({ byUsage, byErrors, slowest, crashes }: MobileViewsResponse): boolean =>
  byUsage.length + byErrors.length + slowest.length + crashes.length === 0;

/** The tables of the Views section; each row filters the Overview to its screen. */
export function ViewsTables({ views }: { views: MobileViewsResponse }) {
  const { formatNumber, formatPercent } = useFormatters();
  const count = (value: number) => formatNumber(value);

  const usageColumns: Array<EuiBasicTableColumn<MobileViewUsage>> = [
    screenColumn<MobileViewUsage>(),
    {
      field: 'loads',
      name: i18n.translate('xpack.digitalExperience.mobile.views.loadsColumn', {
        defaultMessage: 'Loads',
      }),
      align: 'right',
      render: count,
    },
    {
      field: 'users',
      name: i18n.translate('xpack.digitalExperience.mobile.views.usersColumn', {
        defaultMessage: 'Users',
      }),
      align: 'right',
      render: count,
    },
  ];
  const errorColumns: Array<EuiBasicTableColumn<MobileViewErrors>> = [
    screenColumn<MobileViewErrors>(),
    {
      field: 'errors',
      name: i18n.translate('xpack.digitalExperience.mobile.views.errorsColumn', {
        defaultMessage: 'Errors',
      }),
      align: 'right',
      render: count,
    },
    {
      field: 'errorRate',
      name: i18n.translate('xpack.digitalExperience.mobile.views.errorRateColumn', {
        defaultMessage: 'Error rate',
      }),
      align: 'right',
      render: (errorRate: number | undefined) =>
        errorRate === undefined ? <EmptyCellValue /> : formatPercent(errorRate),
    },
  ];
  const slowestColumns: Array<EuiBasicTableColumn<MobileViewLoadTime>> = [
    screenColumn<MobileViewLoadTime>(),
    {
      field: 'averageLoadTimeMs',
      name: i18n.translate('xpack.digitalExperience.mobile.views.loadTimeColumn', {
        defaultMessage: 'Avg. load time',
      }),
      align: 'right',
      render: formatDurationMs,
    },
    {
      field: 'loads',
      name: i18n.translate('xpack.digitalExperience.mobile.views.loadsColumn', {
        defaultMessage: 'Loads',
      }),
      align: 'right',
      render: count,
    },
  ];
  const crashColumns: Array<EuiBasicTableColumn<MobileViewCrashes>> = [
    screenColumn<MobileViewCrashes>(),
    {
      field: 'crashes',
      name: i18n.translate('xpack.digitalExperience.mobile.views.crashesColumn', {
        defaultMessage: 'Crashes',
      }),
      align: 'right',
      render: count,
    },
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
          columns={usageColumns}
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
          columns={errorColumns}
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
          columns={slowestColumns}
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
          columns={crashColumns}
          data-test-subj="digitalExperienceMobileViewsCrashes"
        />
      </EuiFlexItem>
    </EuiFlexGrid>
  );
}

/** What the application's screens do: its most used, most failing and slowest, and where it crashes. */
export function Views({ viewsState: { views: response, ...state } }: { viewsState: MobileViewsState }) {
  return (
    <MobileSection
      title={TITLE}
      state={{ response, ...state }}
      isEmpty={isEmptyViews}
      emptyMessage={NO_VIEWS_DESCRIPTION}
      loadErrorTitle={LOAD_ERROR_TITLE}
      loadingLabel={LOADING_LABEL}
      data-test-subj="digitalExperienceMobileViews"
      testSubjPrefix="digitalExperienceMobileViews"
    >
      {(views) => <ViewsTables views={views} />}
    </MobileSection>
  );
}
