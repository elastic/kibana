/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import { EuiButtonIcon, EuiInMemoryTable, EuiLink, EuiToolTip } from '@elastic/eui';
import type { Criteria, EuiBasicTableColumn } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import type { CoreWebVital } from '../../../../../common/core_web_vitals';
import { CORE_WEB_VITAL } from '../../../../../common/core_web_vitals';
import type {
  OverviewFilterInclusion,
  OverviewFilters,
  OverviewSearchParams,
} from '../../../../../common/overview_filters';
import {
  ASSESSMENT_ORDER,
  PAGE_MIN_VITAL_SAMPLES,
  assessCoreWebVitals,
  hasEnoughSamples,
} from '../../../../../common/page_assessment';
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
import { pageListPagination } from '../../../../utils/page_list_pagination';
import { sortedTableItems } from '../../../../utils/sorted_table_items';
import { metricColumnPreset } from '../../../../utils/column_presets';
import { useFormatters } from '../../../../hooks/use_formatters';
import { DataPanel } from '../../../../components/data_panel';
import { VITAL_LABELS } from '../../../../utils/web_vitals';
import { WebVitalValue } from '../../../../components/web_vital_badges';
import { TruncatedCode } from '../../../../components/truncated_code';
import {
  CORE_WEB_VITALS_LABEL,
  CoreWebVitalsBadge,
} from '../../../../components/core_web_vitals_badge';
import { PageDetailsFlyout } from './page_details_flyout';
import { useCreateAlert } from '../../../alerts/create_alert_context';
import { CreateAlertIconButton } from '../../../alerts/create_alert_icon_button';
import { PageSloCell } from '../../../slos/application_slo_chips';
import type { DigitalExperienceSlo } from '../../../slos/slo_items';
import { useSlos } from '../../../slos/slo_context';

const TITLE = i18n.translate('xpack.digitalExperience.overview.topPages.title', {
  defaultMessage: 'Top pages',
});

const SUBTITLE = i18n.translate('xpack.digitalExperience.overview.topPages.subtitle', {
  defaultMessage:
    'Pages with the most views in the available events: full page loads and in-app route changes, apart, with load time, web vitals (p75) and JS errors. Pages are grouped by route or, if unavailable, by URL without the query string. Select a page to filter the Overview, or expand it for its details.',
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

const NOT_REPORTED = i18n.translate('xpack.digitalExperience.overview.topPages.notReported', {
  defaultMessage:
    'Not reported for this page: the app reports no route, and the web vitals and JS errors carry the route and no URL.',
});

const NO_MEASUREMENTS = i18n.translate('xpack.digitalExperience.overview.topPages.noMeasurements', {
  defaultMessage: 'No measurements of this web vital on the page.',
});

const TOO_FEW_SAMPLES = i18n.translate('xpack.digitalExperience.overview.topPages.tooFewSamples', {
  defaultMessage:
    'Fewer than {count} measurements, too few to show: one slow visit would decide it.',
  values: { count: PAGE_MIN_VITAL_SAMPLES },
});

const ROUTE_CHANGES_TOOLTIP = i18n.translate(
  'xpack.digitalExperience.overview.topPages.routeChangesTooltip',
  {
    defaultMessage:
      'In-app navigations to the page that did not reload it (soft navigations), as a single-page app makes. They have no load time and no LCP, so the page loads alone have those.',
  }
);

const ROUTE_CHANGES_UNKNOWN = i18n.translate(
  'xpack.digitalExperience.overview.topPages.routeChangesUnknown',
  {
    defaultMessage:
      'Not known: the page is outside the pages with the most route changes, which are the ones counted.',
  }
);

const detailsLabel = (page: string) =>
  i18n.translate('xpack.digitalExperience.overview.topPages.details', {
    defaultMessage: 'Show the details of {page}',
    values: { page },
  });

/** A value the page does not have, with why on hover and focus; never a zero. */
function UnknownValue({ reason }: { reason: string }) {
  return (
    <EuiToolTip content={reason}>
      <span tabIndex={0} data-test-subj="digitalExperienceTopPageUnknown">
        <EmptyCellValue />
      </span>
    </EuiToolTip>
  );
}

const SLO_LABEL = i18n.translate('xpack.digitalExperience.overview.topPages.sloLabel', {
  defaultMessage: 'SLOs',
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
  slos = NO_SLOS,
}: {
  pages: TopPage[];
  isLoading: boolean;
  /** The pages the Overview is filtered by, included. */
  selectedUrls: readonly string[];
  /** Includes the page in the filter, or removes it when it is included already. */
  onSelectPage: (url: string) => void;
  alertContext?: { serviceName: string; environment?: string; filters?: OverviewFilters };
  /** The SLOs of the application, whose status of a page is shown on its row. */
  slos?: readonly DigitalExperienceSlo[];
  /**
   * What the details of a page are read in: the application and the Overview's filters and query.
   * Each row opens them in a flyout when given.
   */
  detailsContext?: {
    serviceName: string;
    searchParams: OverviewSearchParams;
    /** Includes each value in its filter at once: the page, and a segment of it. */
    onIncludeFilters: (values: OverviewFilterInclusion) => void;
  };
}) {
  // The page whose details are open, by URL: it stays open while the rows refresh, if still listed
  const [detailsUrl, setDetailsUrl] = useState<string>();
  // None at first: the rows come most viewed first, page loads and route changes together, which
  // no single column sorts by
  const [sort, setSort] = useState<Criteria<TopPage>['sort']>();
  const { formatNumber } = useFormatters();
  const { canManageRules } = useCreateAlert();
  const { canWriteSlos, reportPageCount } = useSlos();
  const serviceName = alertContext?.serviceName;
  useEffect(() => {
    if (serviceName && !isLoading) {
      reportPageCount(serviceName, pages.length);
    }
  }, [serviceName, isLoading, pages.length, reportPageCount]);

  const vitalColumn = (
    field: 'lcpP75Ms' | 'inpP75Ms' | 'clsP75',
    samplesField: 'lcpSamples' | 'inpSamples' | 'clsSamples',
    vital: CoreWebVital
  ): EuiBasicTableColumn<TopPage> => ({
    name: VITAL_LABELS[vital],
    ...metricColumnPreset<TopPage>(),
    // A value too few measurements decide sorts below the others
    sortable: (page: TopPage) => (hasEnoughSamples(page[samplesField]) ? (page[field] ?? -1) : -1),
    render: (page: TopPage) => {
      const value = page[field];
      const samples = page[samplesField];
      if (value === null) {
        return <UnknownValue reason={samples === null ? NOT_REPORTED : NO_MEASUREMENTS} />;
      }
      if (!hasEnoughSamples(samples)) {
        return <UnknownValue reason={TOO_FEW_SAMPLES} />;
      }
      return (
        <WebVitalValue
          vital={vital}
          value={value}
          data-test-subj={`digitalExperienceTopPageVital-${vital}`}
        />
      );
    },
  });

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
    {
      field: 'pageLoads',
      name: PAGE_LOADS_LABEL,
      sortable: true,
      ...metricColumnPreset<TopPage>(),
      render: (pageLoads: number) => {
        return formatNumber(pageLoads);
      },
    },
    {
      field: 'routeChanges',
      name: (
        <EuiToolTip content={ROUTE_CHANGES_TOOLTIP}>
          <span tabIndex={0}>{ROUTE_CHANGES_LABEL}</span>
        </EuiToolTip>
      ),
      sortable: (page: TopPage) => page.routeChanges ?? -1,
      ...metricColumnPreset<TopPage>(),
      render: (routeChanges: number | null) =>
        routeChanges === null ? (
          <UnknownValue reason={ROUTE_CHANGES_UNKNOWN} />
        ) : (
          formatNumber(routeChanges)
        ),
    },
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
      name: CORE_WEB_VITALS_LABEL,
      width: '9em',
      // Failing pages first when sorted descending, then passing ones, then those not rated
      sortable: (page: TopPage) => ASSESSMENT_ORDER[assessCoreWebVitals(page)],
      render: (page: TopPage) => (
        <CoreWebVitalsBadge
          assessment={assessCoreWebVitals(page)}
          data-test-subj="digitalExperienceTopPageAssessment"
        />
      ),
    },
    vitalColumn('lcpP75Ms', 'lcpSamples', CORE_WEB_VITAL.lcp),
    vitalColumn('inpP75Ms', 'inpSamples', CORE_WEB_VITAL.inp),
    vitalColumn('clsP75', 'clsSamples', CORE_WEB_VITAL.cls),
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

  // The details step through the pages in the order the table shows them
  const orderedPages = detailsUrl ? sortedTableItems(pages, columns, sort) : pages;
  const detailsIndex = orderedPages.findIndex(({ url }) => url === detailsUrl);
  const detailsPage = detailsIndex >= 0 ? orderedPages[detailsIndex] : undefined;

  return (
    <DataPanel
      title={TITLE}
      subtitle={hasNoRoutes ? `${SUBTITLE} ${NO_ROUTE_NOTE}` : SUBTITLE}
      isLoading={isLoading}
      isEmpty={pages.length === 0}
      emptyMessage={EMPTY_MESSAGE}
      showInstrumentationDocs
      data-test-subj="digitalExperienceOverviewTopPages"
    >
      <EuiInMemoryTable<TopPage>
        tableCaption={TITLE}
        items={pages}
        columns={columns}
        rowHeader="url"
        sorting
        // The table keeps its sort; the details follow it to step through the rows in its order
        onTableChange={({ sort: next }: Criteria<TopPage>) => setSort(next)}
        pagination={pageListPagination(pages.length)}
        tableLayout="auto"
        // Its metric columns don't shrink: a narrow panel scrolls them instead of cutting them off.
        scrollableInline
      />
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
          onFilter={(segment) =>
            detailsContext.onIncludeFilters({
              pageUrl: detailsPage.url,
              ...(segment && { [segment.dimension]: segment.value }),
            })
          }
          onClose={() => setDetailsUrl(undefined)}
        />
      )}
    </DataPanel>
  );
}
