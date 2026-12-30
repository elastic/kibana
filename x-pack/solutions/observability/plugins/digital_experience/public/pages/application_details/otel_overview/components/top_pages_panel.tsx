/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import { EuiBasicTable, EuiButtonIcon, EuiLink, useResizeObserver } from '@elastic/eui';
import type { Criteria, EuiBasicTableColumn } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import type { ApdexThreshold } from '../../../../../common/apdex';
import { DEFAULT_APDEX_THRESHOLD } from '../../../../../common/apdex';
import type { OverviewSearchParams } from '../../../../../common/overview_filters';
import { PAGE_MIN_VITAL_SAMPLES, passingDistance } from '../../../../../common/page_assessment';
import { toPagePath } from '../../../../../common/sessions';
import type { TopPage } from '../../../../../common/types/usage';
import {
  APPLICATION_OVERVIEW_EBT_ELEMENTS,
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
} from '../../../../ebt_constants';
import {
  CREATE_ALERT_LABEL,
  loadTimeLabel,
  PAGE_LOADS_LABEL,
  ROUTE_CHANGES_LABEL,
} from '../../../../labels';
import { formatDurationMs } from '../../../../utils/format_duration';
import {
  FIRST_PAGE_LIST_PAGE,
  pageListBasicPagination,
  type PageListPage,
} from '../../../../utils/page_list_pagination';
import { sortedTableItems, type TableSort } from '../../../../utils/sorted_table_items';
import { metricColumnPreset } from '../../../../utils/column_presets';
import { useFormatters } from '../../../../hooks/use_formatters';
import { DataPanel } from '../../../../components/data_panel';
import { ApdexExplanation } from '../../../../components/experience_info';
import { ApdexScore } from '../../../../components/apdex_score';
import { TruncatedCode } from '../../../../components/truncated_code';
import { CoreWebVitalsCell } from './core_web_vitals_cell';
import { PageDetailsFlyout } from './page_details_flyout';
import { pageEntryColumns, type PageEntries } from './page_entries';
import { pageOutcomeColumns } from './page_outcomes';
import type { PageSegmentSelection } from './page_segments';
import { NOT_REPORTED, StackedValue, UnknownValue } from './top_page_cells';
import { useCreateAlert, type OverviewAlertContext } from '../../../alerts/create_alert_context';
import { CreateAlertIconButton } from '../../../alerts/create_alert_icon_button';
import { PageSloCell } from '../../../slos/application_slo_chips';
import type { DigitalExperienceSlo } from '../../../slos/slo_items';
import { useSlos } from '../../../slos/slo_context';
import { usePageFilterScope } from '../../../../hooks/use_page_filter_scope';
import { TOP_PAGES_URL_TEXT_NOTE, scopeNoteOf } from '../../../../utils/page_filter_notes';

const TITLE = i18n.translate('xpack.digitalExperience.overview.topPages.title', {
  defaultMessage: 'Top pages',
});

const SUBTITLE = i18n.translate('xpack.digitalExperience.overview.topPages.subtitle', {
  defaultMessage:
    'Pages with the most views in the available events: full page loads and in-app route changes, apart, with load time, Core Web Vitals (p75), the sessions that started and ended on them, failed requests and JS errors. Pages are grouped by route or, if unavailable, by URL without the query string. Select a page to filter the Overview, or expand it for its details.',
});

const NO_ROUTE_NOTE = i18n.translate('xpack.digitalExperience.overview.topPages.noRouteNote', {
  defaultMessage:
    'The web vitals and JS errors of a page are matched to it by its route, which this app does not report, so they are left out.',
});

const PAGE_LABEL = i18n.translate('xpack.digitalExperience.overview.topPages.pageLabel', {
  defaultMessage: 'Page',
});

const JS_ERRORS_LABEL = i18n.translate('xpack.digitalExperience.overview.topPages.jsErrorsLabel', {
  defaultMessage: 'JS errors',
});

const EMPTY_MESSAGE = i18n.translate('xpack.digitalExperience.overview.topPages.empty', {
  defaultMessage: 'No page loads in the available events.',
});

const NO_SLOS: readonly DigitalExperienceSlo[] = [];

/**
 * Below this width the table pairs values in one column, so it fits without scrolling: about what
 * the table needs with a column each (1,824 px, as measured with typical routes), where it is about
 * 1,370 px with the pairs.
 */
const COMPACT_TABLE_MAX_WIDTH = 1850;

const PAGE_LOADS_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.overview.topPages.pageLoadsTooltip',
  { defaultMessage: 'Full page loads, with route changes under them.' }
);

const ROUTE_CHANGES_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.overview.topPages.routeChangesTooltip',
  {
    defaultMessage:
      'In-app navigations to the page that did not reload it (soft navigations), as a single-page app makes. They have no load time and no LCP, so the page loads alone have those.',
  }
);

const detailsLabel = (page: string) =>
  i18n.translate('xpack.digitalExperience.overview.topPages.details', {
    defaultMessage: 'Show the details of {page}',
    values: { page },
  });

const CORE_WEB_VITALS_HEADER = i18n.translate(
  'xpack.digitalExperience.overview.topPages.coreWebVitalsHeader',
  { defaultMessage: 'Core Web Vitals (p75)' }
);

const CORE_WEB_VITALS_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.overview.topPages.coreWebVitalsTooltip',
  {
    defaultMessage:
      'Whether the page passes, then LCP, INP and CLS at the 75th percentile, each colored by its rating. A page passes when LCP and CLS, and INP if measured, are good, each with at least {count} measurements. Sorted by how far the page is from passing.',
    values: { count: PAGE_MIN_VITAL_SAMPLES },
  }
);

const SLO_LABEL = i18n.translate('xpack.digitalExperience.overview.topPages.sloLabel', {
  defaultMessage: 'SLOs',
});

const APDEX_LABEL = i18n.translate('xpack.digitalExperience.overview.topPages.apdexLabel', {
  defaultMessage: 'Apdex',
});

/** The pages' load time is the 75th percentile, whatever the Overview's percentile. */
const TOP_PAGES_PERCENTILE = 75;

/**
 * The pages with the most page loads, with their share and load time. A click on a page filters
 * the Overview by it, or takes the filter off when it is selected already.
 */
export function TopPagesPanel({
  pages,
  isLoading,
  selectedUrls,
  onSelectPage,
  alertContext,
  detailsContext,
  entries,
  slos = NO_SLOS,
  apdexThreshold = DEFAULT_APDEX_THRESHOLD,
}: {
  pages: TopPage[];
  /** The application's Apdex target T, which the pages' Apdex is scored at. */
  apdexThreshold?: ApdexThreshold;
  isLoading: boolean;
  /** The pages the Overview is filtered by, included. */
  selectedUrls: readonly string[];
  /** Includes the page in the filter, or removes it when it is included already. */
  onSelectPage: (url: string) => void;
  alertContext?: OverviewAlertContext;
  /** The SLOs of the application, whose status of a page is shown on its row. */
  slos?: readonly DigitalExperienceSlo[];
  /**
   * What the details of a page are read in: the application and the Overview's filters and query.
   * Each row opens them in a flyout when given.
   */
  detailsContext?: {
    serviceName: string;
    searchParams: OverviewSearchParams;
    /** Filters the Overview by the page alone, as its details are read, and a segment of it. */
    onFilterToPage: (page: string, segment?: PageSegmentSelection) => void;
  };
  /**
   * The sessions that started on each page, had a failed request on it and ended on it, from the
   * session summaries, as more columns.
   */
  entries?: PageEntries;
}) {
  const scopeNote = scopeNoteOf(usePageFilterScope(), { urlText: TOP_PAGES_URL_TEXT_NOTE });
  // The page whose details are open, by URL: it stays open while the rows refresh, if still listed
  const [detailsUrl, setDetailsUrl] = useState<string>();
  // None at first: the rows come most viewed first, page loads and route changes together, which
  // no single column sorts by
  const [sort, setSort] = useState<TableSort<TopPage>>();
  const [tablePage, setTablePage] = useState<PageListPage>(FIRST_PAGE_LIST_PAGE);
  const formatters = useFormatters();
  const { formatNumber } = formatters;
  // Where the panel is too narrow for a column each, pairs of values share a column, one under the
  // other, so the table fits instead of scrolling. Zero until measured: a column each.
  const [tableContainer, setTableContainer] = useState<HTMLDivElement | null>(null);
  const { width: tableWidth } = useResizeObserver(tableContainer, 'width');
  const isCompact = tableWidth > 0 && tableWidth < COMPACT_TABLE_MAX_WIDTH;
  const { canManageRules } = useCreateAlert();
  const { canWriteSlos, reportPageCount } = useSlos();
  const serviceName = alertContext?.serviceName;
  useEffect(() => {
    if (serviceName && !isLoading) {
      reportPageCount(serviceName, pages.length);
    }
  }, [serviceName, isLoading, pages.length, reportPageCount]);
  // A page that left the list closes its details, instead of opening them again if it comes back
  useEffect(() => {
    if (detailsUrl && !isLoading && !pages.some(({ url }) => url === detailsUrl)) {
      setDetailsUrl(undefined);
    }
  }, [detailsUrl, isLoading, pages]);

  const pageLoadsColumn: EuiBasicTableColumn<TopPage> = {
    field: 'pageLoads',
    name: PAGE_LOADS_LABEL,
    sortable: true,
    ...metricColumnPreset<TopPage>(),
    render: (pageLoads: number) => formatNumber(pageLoads),
  };
  const routeChangesColumn: EuiBasicTableColumn<TopPage> = {
    field: 'routeChanges',
    name: ROUTE_CHANGES_LABEL,
    nameTooltip: { content: ROUTE_CHANGES_TOOLTIP },
    sortable: true,
    ...metricColumnPreset<TopPage>(),
    render: (routeChanges: number) => formatNumber(routeChanges),
  };
  // Both in one column, route changes under page loads, sorted by both together as the rows are picked
  const viewsColumn: EuiBasicTableColumn<TopPage> = {
    field: 'views',
    name: <StackedValue primary={PAGE_LOADS_LABEL} secondary={ROUTE_CHANGES_LABEL} />,
    nameTooltip: { content: `${PAGE_LOADS_TOOLTIP} ${ROUTE_CHANGES_TOOLTIP}` },
    ...metricColumnPreset<TopPage>(),
    sortable: (page: TopPage) => page.pageLoads + page.routeChanges,
    render: (_: unknown, page: TopPage) => (
      <StackedValue
        primary={formatNumber(page.pageLoads)}
        secondary={formatNumber(page.routeChanges)}
      />
    ),
  };
  const viewsColumns = isCompact ? [viewsColumn] : [pageLoadsColumn, routeChangesColumn];

  const columns: Array<EuiBasicTableColumn<TopPage>> = [
    ...(detailsContext
      ? [
          {
            name: '',
            width: '32px',
            render: (page: TopPage) => (
              <EuiButtonIcon
                iconType="maximize"
                color="text"
                aria-label={detailsLabel(page.url)}
                onClick={() => setDetailsUrl(page.url)}
                data-test-subj="digitalExperienceTopPageDetails"
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.VIEW_DETAILS,
                  element: APPLICATION_OVERVIEW_EBT_ELEMENTS.PAGE_DETAILS_OPEN,
                })}
              />
            ),
          },
        ]
      : []),
    {
      field: 'url',
      sortable: true,
      name: PAGE_LABEL,
      render: (url: string) => {
        const isSelected = selectedUrls.includes(url);
        return (
          <EuiLink
            color={isSelected ? 'primary' : 'text'}
            css={{ display: 'block', maxInlineSize: '100%' }}
            aria-pressed={isSelected}
            aria-label={
              isSelected
                ? i18n.translate('xpack.digitalExperience.overview.topPages.removeFilter', {
                    defaultMessage: 'Stop filtering by {url}',
                    values: { url },
                  })
                : i18n.translate('xpack.digitalExperience.overview.topPages.filter', {
                    defaultMessage: 'Filter by {url}',
                    values: { url },
                  })
            }
            onClick={() => onSelectPage(url)}
            data-test-subj="digitalExperienceOverviewTopPageFilter"
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: APPLICATION_OVERVIEW_EBT_ELEMENTS.PAGE_FILTER,
            })}
          >
            <TruncatedCode value={toPagePath(url) ?? url} title={url} />
          </EuiLink>
        );
      },
    },
    ...viewsColumns,
    {
      field: 'loadTimeP75Ms',
      name: loadTimeLabel(TOP_PAGES_PERCENTILE),
      sortable: true,
      ...metricColumnPreset<TopPage>(),
      render: (loadTimeP75Ms: number | null) => {
        return loadTimeP75Ms === null ? <EmptyCellValue /> : formatDurationMs(loadTimeP75Ms);
      },
    },
    {
      field: 'apdex',
      name: APDEX_LABEL,
      nameTooltip: { content: <ApdexExplanation {...apdexThreshold} /> },
      dataType: 'number',
      sortable: true,
      ...metricColumnPreset<TopPage>(),
      render: (apdex: number | null, { apdexSamples }: TopPage) => {
        return apdex === null ? (
          <EmptyCellValue />
        ) : (
          <ApdexScore
            score={apdex}
            samples={apdexSamples}
            data-test-subj="digitalExperienceTopPageApdex"
          />
        );
      },
    },
    {
      field: 'coreWebVitals',
      name: CORE_WEB_VITALS_HEADER,
      nameTooltip: { content: CORE_WEB_VITALS_TOOLTIP },
      // Descending, the furthest from passing first, then the passing pages, then those not rated
      sortable: passingDistance,
      render: (_: unknown, page: TopPage) => (
        <CoreWebVitalsCell page={page} isCompact={isCompact} />
      ),
    },
    ...(entries ? pageEntryColumns(entries, formatters, { isCompact }) : []),
    ...(entries ? pageOutcomeColumns(entries, formatters, { isCompact }) : []),
    {
      field: 'jsErrors',
      name: JS_ERRORS_LABEL,
      sortable: true,
      ...metricColumnPreset<TopPage>(),
      render: (jsErrors: number | null) => {
        return jsErrors === null ? <UnknownValue reason={NOT_REPORTED} /> : formatNumber(jsErrors);
      },
    },
    ...(alertContext && (slos.length > 0 || canWriteSlos)
      ? [
          {
            name: SLO_LABEL,
            render: (page: TopPage) => (
              <PageSloCell
                slos={slos}
                pageUrl={page.url}
                prefill={{ serviceName: alertContext.serviceName }}
              />
            ),
          },
        ]
      : []),
    ...(canManageRules && alertContext
      ? [
          {
            name: '',
            width: '40px',
            align: 'right' as const,
            render: (page: TopPage) => (
              <CreateAlertIconButton
                tooltip={i18n.translate(
                  'xpack.digitalExperience.overview.topPages.createAlertForPage',
                  {
                    defaultMessage: 'Create alert for {page}',
                    values: { page: toPagePath(page.url) ?? page.url },
                  }
                )}
                ariaLabel={`${CREATE_ALERT_LABEL}: ${page.url}`}
                data-test-subj="digitalExperienceTopPageCreateAlert"
                prefill={{
                  ...alertContext,
                  templateId: 'web_vital',
                  vital: 'lcp',
                  filters: {
                    ...alertContext.filters,
                    pageUrl: [{ value: page.url, exclude: false }],
                  },
                }}
              />
            ),
          },
        ]
      : []),
  ];

  // Signals are joined to a page by its route, which the page of an app without one is not: its
  // key is a URL.
  const hasNoRoutes = pages.length > 0 && pages.every(({ url }) => url.includes('://'));

  // Sorted once: the table shows these rows, and the details step through them in the same order
  const orderedPages = sortedTableItems(pages, columns, sort);
  const { pagination, pageRows } = pageListBasicPagination(orderedPages, tablePage);
  const detailsIndex = orderedPages.findIndex(({ url }) => url === detailsUrl);
  const detailsPage = detailsIndex >= 0 ? orderedPages[detailsIndex] : undefined;

  return (
    <DataPanel
      title={TITLE}
      scopeNote={scopeNote}
      subtitle={hasNoRoutes ? `${SUBTITLE} ${NO_ROUTE_NOTE}` : SUBTITLE}
      isLoading={isLoading}
      isEmpty={pages.length === 0}
      emptyMessage={EMPTY_MESSAGE}
      showInstrumentationDocs
      data-test-subj="digitalExperienceOverviewTopPages"
    >
      <div ref={setTableContainer}>
        <EuiBasicTable<TopPage>
          tableCaption={TITLE}
          items={pageRows}
          columns={columns}
          rowHeader="url"
          sorting={{ sort }}
          pagination={pagination}
          onChange={({ sort: nextSort, page }: Criteria<TopPage>) => {
            // A new sort starts from the first rows
            if (
              nextSort &&
              (nextSort.field !== sort?.field || nextSort.direction !== sort?.direction)
            ) {
              setSort(nextSort);
              setTablePage((current) => ({ ...current, pageIndex: 0 }));
            } else if (page) {
              setTablePage({ pageIndex: page.index, pageSize: page.size });
            }
          }}
          tableLayout="auto"
          // Its metric columns don't shrink: a narrow panel scrolls them instead of cutting them off.
          scrollableInline
        />
      </div>
      {detailsContext && detailsPage && (
        <PageDetailsFlyout
          serviceName={detailsContext.serviceName}
          page={detailsPage}
          navigation={{
            index: detailsIndex,
            count: orderedPages.length,
            onNavigate: (index) => setDetailsUrl(orderedPages[index]?.url),
          }}
          searchParams={detailsContext.searchParams}
          onFilter={(segment) => detailsContext.onFilterToPage(detailsPage.url, segment)}
          onClose={() => setDetailsUrl(undefined)}
        />
      )}
    </DataPanel>
  );
}
