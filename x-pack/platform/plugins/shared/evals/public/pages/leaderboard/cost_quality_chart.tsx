/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  Axis,
  BubbleSeries,
  Chart,
  LineSeries,
  Position,
  ScaleType,
  Settings,
  Tooltip,
} from '@elastic/charts';
import { EuiFlexGroup, EuiFlexItem, EuiText, EuiTitle, useEuiTheme } from '@elastic/eui';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import {
  formatPercent,
  formatValue,
  getCostFrontier,
  type CostQualityPoint,
} from './leaderboard_helpers';
import * as i18n from './translations';

const CHART_HEIGHT = 280;
const FRONTIER_SERIES_ID = 'frontier';

/**
 * Each ranked model's quality against its average cost per example, with a line through the
 * models no other model beats on both, so the best value for money stands out.
 */
export const CostQualityChart: React.FC<{ points: CostQualityPoint[] }> = ({ points }) => {
  const baseTheme = useElasticChartsTheme();
  const { euiTheme } = useEuiTheme();
  const frontier = useMemo(() => getCostFrontier(points), [points]);
  const frontierNames = frontier.map(({ modelId }) => modelId);

  return (
    <div data-test-subj="evalsLeaderboardCostQualityChart">
      <EuiFlexGroup direction="column" gutterSize="xs">
        <EuiFlexItem grow={false}>
          <EuiTitle size="xxs">
            <h4>{i18n.COST_QUALITY_TITLE}</h4>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {i18n.getCostQualityDescription(frontierNames)}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      <Chart size={{ height: CHART_HEIGHT }}>
        <Settings baseTheme={baseTheme} showLegend legendPosition={Position.Right} />
        <Tooltip headerFormatter={({ value }) => formatValue('usd', Number(value))} />
        <Axis
          id="cost"
          position={Position.Bottom}
          title={i18n.COST_AXIS_TITLE}
          tickFormat={(value) => formatValue('usd', value)}
        />
        <Axis
          id="quality"
          position={Position.Left}
          title={i18n.QUALITY_AXIS_TITLE}
          domain={{ min: 0, max: 1 }}
          tickFormat={(value) => formatPercent(value)}
        />
        <LineSeries
          id={FRONTIER_SERIES_ID}
          name={i18n.FRONTIER_SERIES_NAME}
          data={frontier}
          xScaleType={ScaleType.Linear}
          yScaleType={ScaleType.Linear}
          xAccessor="cost"
          yAccessors={['quality']}
          color={euiTheme.colors.textSubdued}
          lineSeriesStyle={{ point: { visible: 'never' }, line: { strokeWidth: 1, dash: [4, 4] } }}
        />
        <BubbleSeries
          id="models"
          data={points}
          xScaleType={ScaleType.Linear}
          yScaleType={ScaleType.Linear}
          xAccessor="cost"
          yAccessors={['quality']}
          splitSeriesAccessors={['modelId']}
          tickFormat={(value) => formatPercent(value)}
        />
      </Chart>
    </div>
  );
};
