/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiSpacer, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { sessionsTrendQuery } from '../../../../../common/sessions_trend_esql';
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

const HINT = i18n.translate('xpack.digitalExperience.overview.sessionsTrend.hint', {
  defaultMessage:
    'The sessions with any event in each interval, scaled up when only a share of the sessions is recorded. A session that spans intervals counts in each, so the intervals do not add up to the total of the KPIs.',
});

const NO_SESSIONS = i18n.translate('xpack.digitalExperience.overview.sessionsTrend.empty', {
  defaultMessage: 'No sessions in this time range.',
});

const SESSIONS_CHART_TITLE = i18n.translate(
  'xpack.digitalExperience.overview.sessionsTrend.chartTitle',
  { defaultMessage: 'Sessions over time' }
);

/**
 * A row of the Trends panel with the sessions per interval of the time range as a Lens chart: it reads the Overview's application,
 * environment, filters, KQL query and range, and has Lens's actions (Inspect, Open in Discover, Add
 * to dashboard). None where Lens is disabled.
 */
export function SessionsTrend({
  serviceName,
  lastReloadRequestTime,
}: {
  serviceName: string;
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

  const attributes = useMemo(
    () =>
      sessionsTrendAttributes(
        sessionsTrendConfig({
          title: SESSIONS_CHART_TITLE,
          query: sessionsTrendQuery({ serviceName, environment, filters, indices }),
          color: euiTheme.colors.vis.euiColorVis0,
        })
      ),
    [serviceName, environment, filters, indices, euiTheme]
  );
  const query = useMemo(() => ({ language: 'kuery', query: kuery ?? '' }), [kuery]);
  const timeRange = useMemo(() => ({ from: rangeFrom, to: rangeTo }), [rangeFrom, rangeTo]);

  if (!lens) {
    return null;
  }
  const { EmbeddableComponent } = lens;

  return (
    <>
      <EuiSpacer size="s" />
      <TrendRow
        data-test-subj="digitalExperienceOverviewSessionsTrend"
        label={TITLE}
        hint={HINT}
        discoverHref={undefined}
        // The chart has its own loading state and its own request, but waits for the indices so
        // it never draws this cluster's data before the remote ones arrive.
        isLoading={isIndicesLoading}
        hasData
        emptyMessage={NO_SESSIONS}
      >
        <EmbeddableComponent
          projectRouting={projectRouting}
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
