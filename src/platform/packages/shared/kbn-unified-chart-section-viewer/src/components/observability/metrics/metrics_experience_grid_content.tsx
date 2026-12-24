/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import { css } from '@emotion/react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  euiScrollBarStyles,
  useEuiTheme,
  type EuiFlexGridProps,
} from '@elastic/eui';
import { isHistogramHeatmapVisualization } from '@kbn/discover-utils';
import type { AggregateQuery, Query } from '@kbn/es-query';
import { getIndexPatternFromESQLQuery } from '@kbn/esql-utils';
import type { Dimension, ParsedMetricItem, UnifiedMetricsGridProps } from '../../../types';
import { useEsqlQueryInfo } from '../../../hooks';
import { extractUsedMetadataFields } from '../../../utils/extract_used_metadata_fields';
import { extractWhereCommand } from '../../../utils/extract_where_command';
import { getEsqlQuery } from './utils/get_esql_query';
import { PAGE_SIZE } from '../../../common/constants';
import { isLegacyHistogram } from '../../../common/utils/histogram_metric';
import { LEGACY_HISTOGRAM_USER_MESSAGES } from '../../../common/utils/user_messages';
import { MetricsGrid } from './metrics_grid';
import { Pagination } from '../../pagination';
import { useFetchHistogramBounds, usePagination } from './hooks';
import { useTimeRangeLimitNotice } from './hooks/use_time_range_limit_notice';
import { MetricsGridLoadingProgress } from '../../empty_state/empty_state';
import { useMetricsExperienceState } from './context/metrics_experience_state_provider';
import { firstNonNullable } from '../../../common/utils';
import { getDuplicateMetricNames } from './utils/get_duplicate_metric_names';
import { TimeRangeLimitCount } from './time_range_limit/time_range_limit_count';
import { TimeRangeLimitMessage } from './time_range_limit/time_range_limit_message';

export interface MetricsExperienceGridContentProps extends Pick<
  UnifiedMetricsGridProps,
  'services' | 'fetchParams' | 'onBrushEnd' | 'onFilter' | 'actions' | 'histogramCss'
> {
  discoverFetch$: UnifiedMetricsGridProps['fetch$'];
  metricItems: ParsedMetricItem[];
  activeDimensions: Dimension[];
  /**
   * Fetch params captured when the current `metricItems` landed. The histogram bounds fetch is
   * built from these so it never runs for stale items against new Discover inputs.
   */
  loadedFetchParams?: UnifiedMetricsGridProps['fetchParams'];
  isDiscoverLoading?: boolean;
  isTabSelected: boolean;
  isComponentVisible: boolean;
  /** Interval Elasticsearch narrowed the METRICS_INFO lookup to, such as "1d". */
  timeRangeLimitPeriod?: string;
  /** True when the host search finished with rows. Gates the centered time-range message. */
  hasSearchResults?: boolean;
  /**
   * True when the unfiltered METRICS_INFO response contains metrics. Toolbar search must not
   * change the notice.
   */
  hasFetchedMetrics?: boolean;
}

const useEsqlQueryParts = (query: Query | AggregateQuery | undefined) => {
  const esqlQuery = useMemo(() => getEsqlQuery(query), [query]);
  const whereStatements = useMemo(() => extractWhereCommand(esqlQuery), [esqlQuery]);
  const userSource = useMemo(
    () => (esqlQuery ? getIndexPatternFromESQLQuery(esqlQuery) || undefined : undefined),
    [esqlQuery]
  );
  const { metadataFields: declaredMetadataFields } = useEsqlQueryInfo({ query: esqlQuery ?? '' });
  const metadataFields = useMemo(
    () =>
      extractUsedMetadataFields({
        metadataFields: declaredMetadataFields,
        filters: whereStatements,
      }),
    [declaredMetadataFields, whereStatements]
  );
  return { whereStatements, metadataFields, userSource };
};

export const MetricsExperienceGridContent = ({
  metricItems,
  activeDimensions,
  loadedFetchParams,
  services,
  discoverFetch$,
  fetchParams,
  onBrushEnd,
  onFilter,
  actions,
  histogramCss,
  isDiscoverLoading = false,
  isTabSelected,
  isComponentVisible,
  timeRangeLimitPeriod,
  hasSearchResults = false,
  hasFetchedMetrics = false,
}: MetricsExperienceGridContentProps) => {
  const { query } = fetchParams;
  const euiThemeContext = useEuiTheme();
  const { euiTheme } = euiThemeContext;

  const { whereStatements, metadataFields, userSource } = useEsqlQueryParts(query);
  const {
    whereStatements: loadedWhereStatements,
    metadataFields: loadedMetadataFields,
    userSource: loadedUserSource,
  } = useEsqlQueryParts(loadedFetchParams?.query);

  const { searchTerm, currentPage, onPageChange, profileId, gridSettings } =
    useMetricsExperienceState();

  const {
    currentPageItems: currentPageFields = [],
    totalPages = 0,
    totalCount: filteredFieldsCount = 0,
  } = usePagination({
    items: metricItems,
    pageSize: PAGE_SIZE,
    currentPage,
  }) ?? {};

  const { loading: histogramBoundsLoading, bounds: histogramBounds } = useFetchHistogramBounds({
    enabled:
      isComponentVisible && isHistogramHeatmapVisualization(gridSettings.histogramVisualization),
    metricItems: currentPageFields,
    fetchParams: loadedFetchParams,
    services,
    whereStatements: loadedWhereStatements,
    metadataFields: loadedMetadataFields,
    originalSource: loadedUserSource,
    profileId,
  });

  const columns = useMemo<NonNullable<EuiFlexGridProps['columns']>>(
    () => Math.min(filteredFieldsCount, 4) as NonNullable<EuiFlexGridProps['columns']>,
    [filteredFieldsCount]
  );

  const getUserMessages = useCallback(
    (metricItem: ParsedMetricItem) =>
      isLegacyHistogram(
        firstNonNullable(metricItem.fieldTypes),
        firstNonNullable(metricItem.metricTypes)
      )
        ? LEGACY_HISTOGRAM_USER_MESSAGES
        : undefined,
    []
  );

  const duplicateMetricNames = useMemo(() => getDuplicateMetricNames(metricItems), [metricItems]);

  const getDescription = useCallback(
    (metricItem: ParsedMetricItem) =>
      duplicateMetricNames.has(metricItem.metricName)
        ? i18n.translate('metricsExperience.grid.duplicateMetricIndexDescription', {
            defaultMessage:
              'This metric exists in multiple data streams. This chart shows data from {indexName} only.',
            values: { indexName: metricItem.indexName },
          })
        : undefined,
    [duplicateMetricNames]
  );

  const { notice, learnMoreHref, onLearnMoreClick } = useTimeRangeLimitNotice({
    timeRangeLimitPeriod,
    hasMetrics: hasFetchedMetrics,
    hasSearchResults,
    isComponentVisible,
    isTabSelected,
    loadedFetchParams,
  });

  const sectionCss = css`
    ${histogramCss || ''}
    height: 100%;
    overflow: auto;
    padding: ${euiTheme.size.s} ${euiTheme.size.s} 0;
    margin-block: ${euiTheme.size.xs};
    ${euiScrollBarStyles(euiThemeContext)}
  `;

  if (notice === 'message' && timeRangeLimitPeriod) {
    return (
      <TimeRangeLimitMessage
        sectionCss={sectionCss}
        period={timeRangeLimitPeriod}
        learnMoreHref={learnMoreHref}
        onLearnMoreClick={onLearnMoreClick}
      />
    );
  }

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="s"
      tabIndex={-1}
      data-test-subj="metricsExperienceRendered"
      css={sectionCss}
    >
      <EuiFlexItem grow={false}>
        <TimeRangeLimitCount
          count={filteredFieldsCount}
          period={notice === 'icon' ? timeRangeLimitPeriod : undefined}
          learnMoreHref={learnMoreHref}
          onLearnMoreClick={onLearnMoreClick}
        />
      </EuiFlexItem>
      <EuiFlexItem grow>
        {isDiscoverLoading && <MetricsGridLoadingProgress />}
        <MetricsGrid
          columns={columns}
          dimensions={activeDimensions}
          services={services}
          metricItems={currentPageFields}
          onBrushEnd={onBrushEnd}
          actions={actions}
          onFilter={onFilter}
          discoverFetch$={discoverFetch$}
          fetchParams={fetchParams}
          searchTerm={searchTerm}
          whereStatements={whereStatements}
          metadataFields={metadataFields}
          userSource={userSource}
          getUserMessages={getUserMessages}
          getDescription={getDescription}
          isTabSelected={isTabSelected}
          histogramBounds={histogramBounds}
          histogramBoundsLoading={histogramBoundsLoading}
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <Pagination totalPages={totalPages} currentPage={currentPage} onPageChange={onPageChange} />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
