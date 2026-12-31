/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { OverviewFilters } from '../../../../../common/overview_filters';
import type { Breakdowns } from '../../../../../common/types/usage';
import { APPLICATION_OVERVIEW_EBT_ELEMENTS } from '../../../../ebt_constants';
import type { SessionsListUrlQuery } from '../../../../utils/sessions_list_query';
import { DataPanel } from '../../../../components/data_panel';
import { BROWSER_LABEL, DEVICE_LABEL, OPERATING_SYSTEM_LABEL } from '../../../../labels';
import { Breakdown, breakdownItems, type BreakdownFilterName } from './breakdown_list';

/** The least width of a breakdown beside the others. */
const BREAKDOWN_CSS = { minInlineSize: 220 };

const TITLE = i18n.translate('xpack.digitalExperience.overview.breakdowns.title', {
  defaultMessage: 'Browsers, operating systems and devices',
});

const SUBTITLE = i18n.translate('xpack.digitalExperience.overview.breakdowns.subtitle', {
  defaultMessage:
    'Share of the page loads. Select a row to filter the Overview by it; the arrow opens its sessions.',
});

const EMPTY_MESSAGE = i18n.translate('xpack.digitalExperience.overview.breakdowns.empty', {
  defaultMessage: 'No page loads with browser details in this time range.',
});

/**
 * The page loads by browser, operating system and device. A click on a row filters the Overview by
 * it, or takes the filter off when it is already selected; the arrow opens its sessions.
 */
export function BreakdownsPanel({
  breakdowns,
  isLoading,
  sessionsHref,
  filters,
  onSelectFilter,
}: {
  breakdowns: Breakdowns;
  isLoading: boolean;
  /** The sessions of the application, narrowed by the given filters. */
  sessionsHref: (query: SessionsListUrlQuery) => string;
  /** The Overview's filters, to tell which rows are selected. */
  filters: OverviewFilters;
  /** Includes the value in the filter, or removes it when it is included already. */
  onSelectFilter: (filter: BreakdownFilterName, value: string) => void;
}) {
  const { pageLoads: totalPageLoads, browsers, operatingSystems, devices } = breakdowns;
  const { colorMode } = useEuiTheme();
  const isDarkMode = colorMode === 'DARK';

  const toItems = (
    items: Breakdowns['browsers'],
    filter: BreakdownFilterName,
    sessionsLinkElement?: string
  ) =>
    breakdownItems(
      { filters, sessionsHref, onSelectFilter, isDarkMode },
      items,
      filter,
      sessionsLinkElement
    );

  return (
    <DataPanel
      title={TITLE}
      subtitle={SUBTITLE}
      isLoading={isLoading}
      isEmpty={browsers.length + operatingSystems.length + devices.length === 0}
      emptyMessage={EMPTY_MESSAGE}
      showInstrumentationDocs
      data-test-subj="digitalExperienceOverviewBreakdowns"
    >
      {/* Side by side while the panel is wide enough, stacked otherwise, whatever the window. */}
      <EuiFlexGroup gutterSize="xl" wrap>
        <EuiFlexItem css={BREAKDOWN_CSS}>
          <Breakdown
            label={BROWSER_LABEL}
            items={toItems(
              browsers,
              'browser',
              APPLICATION_OVERVIEW_EBT_ELEMENTS.BROWSER_SESSIONS_LINK
            )}
            total={totalPageLoads}
            data-test-subj="digitalExperienceOverviewBrowsers"
          />
        </EuiFlexItem>
        <EuiFlexItem css={BREAKDOWN_CSS}>
          <Breakdown
            label={OPERATING_SYSTEM_LABEL}
            items={toItems(
              operatingSystems,
              'os',
              APPLICATION_OVERVIEW_EBT_ELEMENTS.OS_SESSIONS_LINK
            )}
            total={totalPageLoads}
            data-test-subj="digitalExperienceOverviewOperatingSystems"
          />
        </EuiFlexItem>
        <EuiFlexItem css={BREAKDOWN_CSS}>
          <Breakdown
            label={DEVICE_LABEL}
            items={toItems(
              devices,
              'device',
              APPLICATION_OVERVIEW_EBT_ELEMENTS.DEVICE_SESSIONS_LINK
            )}
            total={totalPageLoads}
            data-test-subj="digitalExperienceOverviewDevices"
          />
        </EuiFlexItem>
      </EuiFlexGroup>
    </DataPanel>
  );
}
