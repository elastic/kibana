/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect } from 'react';
import { EuiInMemoryTable, EuiLink } from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import type { CoreWebVital } from '../../../../../common/core_web_vitals';
import { CORE_WEB_VITAL } from '../../../../../common/core_web_vitals';
import type { OverviewFilters } from '../../../../../common/overview_filters';
import { toPagePath } from '../../../../../common/sessions';
import type { TopPage } from '../../../../../common/types/usage';
import {
  APPLICATION_OVERVIEW_EBT_ELEMENTS,
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
} from '../../../../ebt_constants';
import { CREATE_ALERT_LABEL, loadTimeLabel, PAGE_LOADS_LABEL } from '../../../../labels';
import { formatDurationMs } from '../../../../utils/format_duration';
import { pageListPagination } from '../../../../utils/page_list_pagination';
import { metricColumnPreset } from '../../../../utils/column_presets';
import { useFormatters } from '../../../../hooks/use_formatters';
import { DataPanel } from '../../../../components/data_panel';
import { VITAL_LABELS } from '../../../../utils/web_vitals';
import { WebVitalValue } from '../../../../components/web_vital_badges';
import { TruncatedCode } from '../../../../components/truncated_code';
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
    'Pages with the most loads in the available events, with load time, web vitals (p75) and JS errors. Pages are grouped by route or, if unavailable, by URL without the query string. Select a page to filter the Overview.',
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
}) {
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
    vital: CoreWebVital
  ): EuiBasicTableColumn<TopPage> => ({
    field,
    name: VITAL_LABELS[vital],
    ...metricColumnPreset<TopPage>(),
    render: (value: number | null) => {
      return value === null ? (
        <EmptyCellValue />
      ) : (
        <WebVitalValue
          vital={vital}
          value={value}
          data-test-subj={`digitalExperienceTopPageVital-${vital}`}
        />
      );
    },
  });

  const columns: Array<EuiBasicTableColumn<TopPage>> = [
    {
      field: 'url',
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
      ...metricColumnPreset<TopPage>(),
      render: (pageLoads: number) => {
        return formatNumber(pageLoads);
      },
    },
    {
      field: 'loadTimeP75Ms',
      name: loadTimeLabel(TOP_PAGES_PERCENTILE),
      ...metricColumnPreset<TopPage>(),
      render: (loadTimeP75Ms: number | null) => {
        return loadTimeP75Ms === null ? <EmptyCellValue /> : formatDurationMs(loadTimeP75Ms);
      },
    },
    vitalColumn('lcpP75Ms', CORE_WEB_VITAL.lcp),
    vitalColumn('inpP75Ms', CORE_WEB_VITAL.inp),
    vitalColumn('clsP75', CORE_WEB_VITAL.cls),
    {
      field: 'jsErrors',
      name: JS_ERRORS_LABEL,
      ...metricColumnPreset<TopPage>(),
      render: (jsErrors: number | null) => {
        return jsErrors === null ? <EmptyCellValue /> : formatNumber(jsErrors);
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
        pagination={pageListPagination(pages.length)}
        tableLayout="auto"
        // Its metric columns don't shrink: a narrow panel scrolls them instead of cutting them off.
        scrollableInline
      />
    </DataPanel>
  );
}
