/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiSpacer, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getDateRange } from '@kbn/timerange';
import { getHistogramInterval, supportsSessionTrends } from '../../../../../common/histogram';
import {
  sessionsTrendQuery,
  sessionsTrendSummariesQuery,
} from '../../../../../common/sessions_trend_esql';
import type { ApplicationOverviewResponse } from '../../../../../common/types/overview';
import { useEnvironment } from '../../../../hooks/use_environment';
import { useIndices } from '../../../../hooks/use_indices';
import { useProjectRouting } from '../../../../hooks/use_project_routing';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { useOverviewFilters } from '../../../../hooks/use_overview_filters';
import { useOverviewKuery } from '../../../../hooks/use_overview_search';
import { useTimeRange } from '../../../../hooks/use_time_range';
import { sessionsTrendAttributes, sessionsTrendConfig } from '../utils/sessions_trend_lens';
import { TrendRow } from './overview_trends';

const TITLE = i18n.translate('xpack.digitalExperience.overview.sessionsTrend.title', {
  defaultMessage: 'Sessions',
});

const ESTIMATED_TITLE = i18n.translate(
  'xpack.digitalExperience.overview.sessionsTrend.estimatedTitle',
  {
    defaultMessage: 'Sessions (estimated)',
  }
);

const HINT = i18n.translate('xpack.digitalExperience.overview.sessionsTrend.hint', {
  defaultMessage:
    'The sessions with any event in each interval, scaled up when only a share of the sessions is recorded. A session that spans intervals counts in each, so the intervals do not add up to the total of the KPIs.',
});

const ESTIMATED_HINT = i18n.translate(
  'xpack.digitalExperience.overview.sessionsTrend.estimatedHint',
  {
    defaultMessage:
      'Each session counts once in the intervals containing its first or last event, adjusted for sampling. Activity in intervals between those events is not included.',
  }
);

const NO_SESSIONS = i18n.translate('xpack.digitalExperience.overview.sessionsTrend.empty', {
  defaultMessage: 'No sessions in this time range.',
});

const SESSIONS_CHART_TITLE = i18n.translate(
  'xpack.digitalExperience.overview.sessionsTrend.chartTitle',
  { defaultMessage: 'Sessions over time' }
);

const ESTIMATED_CHART_TITLE = i18n.translate(
  'xpack.digitalExperience.overview.sessionsTrend.estimatedChartTitle',
  { defaultMessage: 'Estimated sessions over time' }
);

/**
 * A row of the Trends panel with the sessions per interval of the time range as a Lens chart: it reads the Overview's application,
 * environment, filters, KQL query and range, and has Lens's actions (Inspect, Open in Discover, Add
 * to dashboard). None where Lens is disabled.
 */
export function SessionsTrend({
  serviceName,
  summariesQuery,
  isSourceLoading,
  lastReloadRequestTime,
}: {
  serviceName: string;
  summariesQuery?: ApplicationOverviewResponse['summariesQuery'];
  isSourceLoading?: boolean;
  /** When the Overview's Refresh was last clicked, as the range doesn't change for a relative one. */
  lastReloadRequestTime?: number;
}) {
  const { lens } = useKibanaServices();
  const projectRouting = useProjectRouting();
  const { indices, isLoading: isIndicesLoading } = useIndices();
  const { euiTheme } = useEuiTheme();
  const { environment } = useEnvironment();
  const { filters } = useOverviewFilters();
  const { kuery } = useOverviewKuery();
  const {
    timeRange: { rangeFrom, rangeTo },
  } = useTimeRange();

  const timeRange = useMemo(() => ({ from: rangeFrom, to: rangeTo }), [rangeFrom, rangeTo]);
  const wideBuckets = useMemo(() => {
    const { startDate, endDate } = getDateRange(timeRange);
    return supportsSessionTrends(getHistogramInterval(startDate, endDate));
  }, [timeRange]);
  const canUseSummaries = wideBuckets && !kuery;
  const scope = canUseSummaries ? summariesQuery : undefined;
  const attributes = useMemo(
    () =>
      sessionsTrendAttributes(
        sessionsTrendConfig({
          title: scope ? ESTIMATED_CHART_TITLE : SESSIONS_CHART_TITLE,
          query: scope
            ? sessionsTrendSummariesQuery(indices)
            : sessionsTrendQuery({ serviceName, environment, filters, indices }),
          scope,
          color: euiTheme.colors.vis.euiColorVis0,
        })
      ),
    [serviceName, environment, filters, indices, euiTheme, scope]
  );
  const query = useMemo(() => ({ language: 'kuery', query: kuery ?? '' }), [kuery]);

  if (!lens) {
    return null;
  }
  const { EmbeddableComponent } = lens;

  return (
    <>
      <EuiSpacer size="s" />
      <TrendRow
        data-test-subj="digitalExperienceOverviewSessionsTrend"
        label={scope ? ESTIMATED_TITLE : TITLE}
        hint={scope ? ESTIMATED_HINT : HINT}
        discoverHref={undefined}
        isLoading={isIndicesLoading || (canUseSummaries && Boolean(isSourceLoading))}
        hasData
        emptyMessage={NO_SESSIONS}
      >
        <EmbeddableComponent
          projectRouting={projectRouting}
          key={scope ? 'sessions' : 'events'}
          id="digitalExperienceOverviewSessionsTrend"
          attributes={attributes}
          timeRange={timeRange}
          lastReloadRequestTime={lastReloadRequestTime}
          query={query}
          viewMode="view"
          withDefaultActions
          // The row has the label.
          hidePanelTitles
          noPadding
          style={{ height: '100%' }}
        />
      </TrendRow>
    </>
  );
}
