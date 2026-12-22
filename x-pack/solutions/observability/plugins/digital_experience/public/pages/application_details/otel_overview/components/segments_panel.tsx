/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonGroup, EuiInMemoryTable, EuiLink, EuiTextColor } from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';
import type { CoreWebVital } from '../../../../../common/core_web_vitals';
import { CORE_WEB_VITAL } from '../../../../../common/core_web_vitals';
import { URL_FILTER_NAMES, type OverviewFilters } from '../../../../../common/overview_filters';
import type { BreakdownItem, Breakdowns } from '../../../../../common/types/usage';
import { DataPanel } from '../../../../components/data_panel';
import { WebVitalValue } from '../../../../components/web_vital_badges';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS } from '../../../../ebt_constants';
import { useFormatters } from '../../../../hooks/use_formatters';
import { pageListPagination } from '../../../../utils/page_list_pagination';
import { usePersistedChoice } from '../../../../hooks/use_persisted_choice';
import {
  BROWSER_LABEL,
  DEVICE_LABEL,
  OPERATING_SYSTEM_LABEL,
  PAGE_LOADS_LABEL,
} from '../../../../labels';
import { metricColumnPreset } from '../../../../utils/column_presets';
import { countryName } from '../../../../utils/country_name';
import { VITAL_LABELS } from '../../../../utils/web_vitals';
import type { BreakdownFilterName } from './breakdown_list';
import { FILTER_EBT_ELEMENTS, FILTER_LABELS } from './overview_filter_labels';
import { usePageFilterScope } from '../../../../hooks/use_page_filter_scope';
import { VITALS_URL_TEXT_NOTE, scopeNoteOf } from '../../../../utils/page_filter_notes';

const SEGMENT_STORAGE_KEY = 'xpack.digitalExperience.overview.segment';

const TITLE = i18n.translate('xpack.digitalExperience.overview.segments.title', {
  defaultMessage: 'Experience by segment',
});

const SUBTITLE = i18n.translate('xpack.digitalExperience.overview.segments.subtitle', {
  defaultMessage:
    'The 75th percentile of the web vitals and the JS errors per page load of each browser, system, device and country. Select a row to filter the Overview by it. JS errors carry no URL, so a filter on the URL text leaves their rate out.',
});

const EMPTY_MESSAGE = i18n.translate('xpack.digitalExperience.overview.segments.empty', {
  defaultMessage: 'No page loads with these details in this time range.',
});

const SEGMENT_LEGEND = i18n.translate('xpack.digitalExperience.overview.segments.segmentLegend', {
  defaultMessage: 'Segment',
});

const JS_ERRORS_LABEL = i18n.translate('xpack.digitalExperience.overview.segments.jsErrorsLabel', {
  defaultMessage: 'JS errors',
});

/** The unit of the errors of a segment over its page loads: a ratio, which can pass 1, not a share. */
const PER_LOAD_UNIT = i18n.translate('xpack.digitalExperience.overview.segments.perLoadUnit', {
  defaultMessage: '/ load',
});

const errorsPerLoadTitle = (jsErrors: string, errors: number, pageLoads: string, loads: number) =>
  i18n.translate('xpack.digitalExperience.overview.segments.errorsPerLoadTitle', {
    defaultMessage:
      '{errors, plural, one {{jsErrors} JS error} other {{jsErrors} JS errors}} in {loads, plural, one {{pageLoads} page load} other {{pageLoads} page loads}}',
    values: { jsErrors, errors, pageLoads, loads },
  });

const REGION_LABEL = i18n.translate('xpack.digitalExperience.overview.segments.regionLabel', {
  defaultMessage: 'Region',
});

const CITY_LABEL = i18n.translate('xpack.digitalExperience.overview.segments.cityLabel', {
  defaultMessage: 'City',
});

type SegmentId = BreakdownFilterName | 'region' | 'city';

const isFilterableSegment = (id: SegmentId): id is BreakdownFilterName =>
  id !== 'region' && id !== 'city';

const SEGMENTS: Array<{
  id: SegmentId;
  label: string;
  items: (breakdowns: Breakdowns) => BreakdownItem[];
  /** Only shown when GeoIP data provides it. */
  onlyWhenPresent?: boolean;
}> = [
  { id: 'browser', label: BROWSER_LABEL, items: ({ browsers }) => browsers },
  { id: 'os', label: OPERATING_SYSTEM_LABEL, items: ({ operatingSystems }) => operatingSystems },
  { id: 'device', label: DEVICE_LABEL, items: ({ devices }) => devices },
  { id: 'country', label: FILTER_LABELS.country, items: ({ countries }) => countries },
  {
    id: 'region',
    label: REGION_LABEL,
    items: ({ regions }) => regions ?? [],
    onlyWhenPresent: true,
  },
  { id: 'city', label: CITY_LABEL, items: ({ cities }) => cities ?? [], onlyWhenPresent: true },
];

const SEGMENT_IDS = SEGMENTS.map(({ id }) => id);

const filterLabel = (name: string, isSelected: boolean) => {
  return isSelected
    ? i18n.translate('xpack.digitalExperience.overview.segments.removeFilter', {
        defaultMessage: 'Stop filtering by {name}',
        values: { name },
      })
    : i18n.translate('xpack.digitalExperience.overview.segments.filter', {
        defaultMessage: 'Filter by {name}',
        values: { name },
      });
};

/**
 * The web vitals and JS errors of each browser, operating system, device or country, to see which
 * of them has the worse experience. A click on a row filters the Overview by it, or takes the
 * filter off when it is already selected.
 */
export function SegmentsPanel({
  breakdowns,
  isLoading,
  filters,
  onSelectFilter,
}: {
  breakdowns: Breakdowns;
  isLoading: boolean;
  /** The Overview's filters, to tell which rows are selected. */
  filters: OverviewFilters;
  /** Includes the value in the filter, or removes it when it is included already. */
  onSelectFilter: (filter: BreakdownFilterName, value: string) => void;
}) {
  const scopeNote = scopeNoteOf(usePageFilterScope(), { urlText: VITALS_URL_TEXT_NOTE });
  const { formatNumber, formatErrorRate } = useFormatters();
  const [segment, setSegment] = usePersistedChoice<SegmentId>(
    SEGMENT_STORAGE_KEY,
    SEGMENT_IDS,
    'browser'
  );
  const availableSegments = SEGMENTS.filter(
    (entry) => !entry.onlyWhenPresent || entry.items(breakdowns).length > 0
  );
  const {
    id: activeSegment,
    label: segmentLabel,
    items,
  } = availableSegments.find(({ id }) => id === segment) ?? availableSegments[0];
  const segmentOptions = availableSegments.map(({ id, label }) => ({
    id,
    label,
    'data-test-subj': `digitalExperienceOverviewSegments-${id}`,
  }));
  const rows = items(breakdowns);
  // The URL text narrows the page loads but not the JS errors, which carry no URL, so the errors
  // per page load would be those of every page over only the pages that match.
  const isNarrowedByUrlText = URL_FILTER_NAMES.some((name) => (filters[name] ?? []).length > 0);

  const vitalColumn = (
    field: 'lcpP75Ms' | 'inpP75Ms',
    vital: CoreWebVital
  ): EuiBasicTableColumn<BreakdownItem> => ({
    field,
    name: VITAL_LABELS[vital],
    ...metricColumnPreset<BreakdownItem>(),
    render: (value: number | null) => {
      return value === null ? (
        <EmptyCellValue />
      ) : (
        <WebVitalValue
          vital={vital}
          value={value}
          data-test-subj={`digitalExperienceSegmentVital-${vital}`}
        />
      );
    },
  });

  const columns: Array<EuiBasicTableColumn<BreakdownItem>> = [
    {
      field: 'name',
      name: segmentLabel,
      render: (name: string) => {
        if (!isFilterableSegment(activeSegment)) {
          return name;
        }
        const isSelected = (filters[activeSegment] ?? []).some(
          ({ value, exclude }) => value === name && !exclude
        );
        const text = activeSegment === 'country' ? countryName(name) : name;
        return (
          <EuiLink
            color={isSelected ? 'primary' : 'text'}
            css={{ fontWeight: isSelected ? 600 : undefined }}
            aria-pressed={isSelected}
            aria-label={filterLabel(text, isSelected)}
            onClick={() => onSelectFilter(activeSegment, name)}
            data-test-subj={`digitalExperienceOverviewSegmentFilter-${activeSegment}-${name}`}
            {...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SET_FILTER,
              element: FILTER_EBT_ELEMENTS[activeSegment],
            })}
          >
            {text}
          </EuiLink>
        );
      },
    },
    {
      field: 'pageLoads',
      name: PAGE_LOADS_LABEL,
      ...metricColumnPreset<BreakdownItem>(),
      render: (pageLoads: number) => formatNumber(pageLoads),
    },
    vitalColumn('lcpP75Ms', CORE_WEB_VITAL.lcp),
    vitalColumn('inpP75Ms', CORE_WEB_VITAL.inp),
    {
      field: 'jsErrors',
      name: JS_ERRORS_LABEL,
      ...metricColumnPreset<BreakdownItem>(),
      render: (jsErrors: number | null, { pageLoads }: BreakdownItem) => {
        return jsErrors === null || pageLoads === 0 || isNarrowedByUrlText ? (
          <EmptyCellValue />
        ) : (
          <span
            title={errorsPerLoadTitle(
              formatNumber(jsErrors),
              jsErrors,
              formatNumber(pageLoads),
              pageLoads
            )}
          >
            {formatErrorRate(jsErrors / pageLoads)}{' '}
            <EuiTextColor color="subdued">{PER_LOAD_UNIT}</EuiTextColor>
          </span>
        );
      },
    },
  ];

  return (
    <DataPanel
      title={TITLE}
      scopeNote={scopeNote}
      subtitle={SUBTITLE}
      actions={
        <EuiButtonGroup
          legend={SEGMENT_LEGEND}
          options={segmentOptions}
          idSelected={activeSegment}
          onChange={setSegment}
          buttonSize="compressed"
        />
      }
      isLoading={isLoading}
      isEmpty={rows.length === 0}
      emptyMessage={EMPTY_MESSAGE}
      showInstrumentationDocs
      data-test-subj="digitalExperienceOverviewSegments"
    >
      <EuiInMemoryTable<BreakdownItem>
        tableCaption={TITLE}
        items={rows}
        columns={columns}
        rowHeader="name"
        pagination={pageListPagination(rows.length)}
        tableLayout="auto"
        // Its metric columns don't shrink: a narrow panel scrolls them instead of cutting them off.
        scrollableInline
      />
    </DataPanel>
  );
}
