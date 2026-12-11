/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiSpacer, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { frustrationTrendQuery } from '../../../../../common/frustration_trend_esql';
import { useEnvironment } from '../../../../hooks/use_environment';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { useOverviewKuery } from '../../../../hooks/use_overview_search';
import { useTimeRange } from '../../../../hooks/use_time_range';
import { frustrationTrendAttributes, frustrationTrendConfig } from '../utils/frustration_trend_lens';
import { TrendRow } from './overview_trends';

const TITLE = i18n.translate('xpack.digitalExperience.overview.frustrationTrend.title', {
  defaultMessage: 'Frustration clicks',
});

const HINT = i18n.translate('xpack.digitalExperience.overview.frustrationTrend.hint', {
  defaultMessage:
    'Rage, error and dead clicks in each interval of the time range. A spike usually has a cause: hover an annotation to see whether a deployment or an outage explains it.',
});

const NO_FRUSTRATION = i18n.translate('xpack.digitalExperience.overview.frustrationTrend.empty', {
  defaultMessage: 'No frustration clicks in this time range.',
});

const RAGE_LABEL = i18n.translate('xpack.digitalExperience.overview.frustrationTrend.rage', {
  defaultMessage: 'Rage clicks',
});
const ERROR_LABEL = i18n.translate('xpack.digitalExperience.overview.frustrationTrend.error', {
  defaultMessage: 'Error clicks',
});
const DEAD_LABEL = i18n.translate('xpack.digitalExperience.overview.frustrationTrend.dead', {
  defaultMessage: 'Dead clicks',
});

/**
 * A row of the Trends panel with the rage, error and dead clicks per interval as a Lens chart, over
 * the Overview's application, environment, KQL query and range. None where Lens is disabled.
 */
export function FrustrationTrend({
  serviceName,
  lastReloadRequestTime,
}: {
  serviceName: string;
  /** When the Overview's Refresh was last clicked, as the range doesn't change for a relative one. */
  lastReloadRequestTime?: number;
}) {
  const { lens } = useKibanaServices();
  const { euiTheme } = useEuiTheme();
  const { environment } = useEnvironment();
  const { kuery } = useOverviewKuery();
  const {
    timeRange: { rangeFrom, rangeTo },
  } = useTimeRange();

  const attributes = useMemo(
    () =>
      frustrationTrendAttributes(
        frustrationTrendConfig({
          title: TITLE,
          query: frustrationTrendQuery({ serviceName, environment }),
          series: {
            rage: { label: RAGE_LABEL, color: euiTheme.colors.vis.euiColorVis6 },
            error: { label: ERROR_LABEL, color: euiTheme.colors.vis.euiColorVis9 },
            dead: { label: DEAD_LABEL, color: euiTheme.colors.vis.euiColorVis5 },
          },
        })
      ),
    [serviceName, environment, euiTheme]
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
        data-test-subj="digitalExperienceOverviewFrustrationTrend"
        label={TITLE}
        hint={HINT}
        discoverHref={undefined}
        isLoading={false}
        hasData
        emptyMessage={NO_FRUSTRATION}
      >
        <EmbeddableComponent
          id="digitalExperienceOverviewFrustrationTrend"
          attributes={attributes}
          timeRange={timeRange}
          lastReloadRequestTime={lastReloadRequestTime}
          query={query}
          viewMode="view"
          withDefaultActions
          hidePanelTitles
          noPadding
          style={{ height: '100%' }}
        />
      </TrendRow>
    </>
  );
}
