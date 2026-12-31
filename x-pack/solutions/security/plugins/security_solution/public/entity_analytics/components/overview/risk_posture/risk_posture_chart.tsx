/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  AnnotationDomainType,
  AreaSeries,
  Axis,
  Chart,
  CurveType,
  LineAnnotation,
  Position,
  ScaleType,
  Settings,
  Tooltip,
} from '@elastic/charts';
import { useEuiTheme } from '@elastic/eui';
import { useElasticChartsTheme } from '@kbn/charts-theme';
import { i18n } from '@kbn/i18n';
import { useTimeZone } from '../../../../common/lib/kibana';
import type { TimeRange } from '../../home/queries/time_range';
import type { PostureLevel, PosturePoint } from './risk_posture_types';
import { RiskSpikeFlag } from './spikes/risk_spike_flag';
import type { RiskSpike } from './spikes/detect_risk_spikes';
import { LEVEL_LABEL, getSpikeMarkerLabel } from './translations';
import { RISK_SEVERITY_COLOUR } from '../../../common/utils';

const CHART_HEIGHT = 200;
const X_AXIS_TICKS: Record<TimeRange, number> = { '24h': 2, '7d': 4, '30d': 6 };
const TIME_OF_DAY_MAX_SPAN_MS = 2 * 24 * 60 * 60 * 1000;
const HIDDEN_AREA_STYLE = { area: { opacity: 0 } };
const SPIKE_FLAG_MARGIN_TOP = 28;
const SPIKE_FLAG_MARGIN_RIGHT = 40;
const SPIKE_NEAR_EDGE_POINTS = 3;

const CHART_ARIA_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.chart.ariaLabel',
  {
    defaultMessage: 'Entities by risk level over the selected time range',
  }
);

interface RiskPostureChartProps {
  points: readonly PosturePoint[];
  timeRange: TimeRange;
  selectedLevels: readonly PostureLevel[];
  highlightedLevel: PostureLevel | null;
  spikes?: readonly RiskSpike[];
}

export const RiskPostureChart: React.FC<RiskPostureChartProps> = ({
  points,
  timeRange,
  selectedLevels,
  highlightedLevel,
  spikes = [],
}) => {
  const baseTheme = useElasticChartsTheme();
  const { euiTheme } = useEuiTheme();
  const timeZone = useTimeZone();

  const [pinnedSpikeEndTime, setPinnedSpikeEndTime] = useState<number | null>(null);

  // While a level is highlighted, the other shown levels turn grey so it stands out.
  const isFaded = (level: PostureLevel): boolean =>
    highlightedLevel !== null &&
    highlightedLevel !== level &&
    selectedLevels.includes(highlightedLevel);

  const rows = useMemo(
    () =>
      points.map(({ x, counts }) => ({
        x,
        ...Object.fromEntries(
          selectedLevels.map((level) => [level, counts ? counts[level] : null])
        ),
      })),
    [points, selectedLevels]
  );
  const hasSpikeNearEnd = spikes.some(
    ({ endIndex }) => endIndex >= points.length - SPIKE_NEAR_EDGE_POINTS
  );
  // The axis and the tooltip never show the year. A day reads as times of day, since its points
  // are hours apart on one date; longer ranges read as short dates ("Nov 24").
  const formatX = useMemo(() => {
    const locale = i18n.getLocale();
    const span = (points.at(-1)?.x ?? 0) - (points[0]?.x ?? 0);
    return span <= TIME_OF_DAY_MAX_SPAN_MS
      ? (x: number | string) =>
          new Date(x).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', timeZone })
      : (x: number | string) =>
          new Date(x).toLocaleDateString(locale, { month: 'short', day: 'numeric', timeZone });
  }, [points, timeZone]);

  return (
    <div css={{ height: CHART_HEIGHT, width: '100%' }}>
      <Chart size={['100%', '100%']}>
        <Settings
          baseTheme={baseTheme}
          locale={i18n.getLocale()}
          showLegend={false}
          ariaLabel={CHART_ARIA_LABEL}
          onAnnotationClick={({ lines }) => {
            const endTime = lines[0]?.datum.dataValue;
            if (typeof endTime !== 'number') return;
            setPinnedSpikeEndTime((pinned) => (pinned === endTime ? null : endTime));
          }}
          theme={{
            background: { color: 'transparent' },
            chartMargins:
              spikes.length > 0
                ? {
                    top: SPIKE_FLAG_MARGIN_TOP,
                    right: hasSpikeNearEnd ? SPIKE_FLAG_MARGIN_RIGHT : undefined,
                  }
                : undefined,
          }}
        />
        <Tooltip headerFormatter={({ value }) => formatX(value)} />
        <Axis
          id="riskPostureX"
          position={Position.Bottom}
          timeAxisLayerCount={0}
          ticks={X_AXIS_TICKS[timeRange]}
          tickFormat={formatX}
        />
        <Axis
          id="riskPostureY"
          position={Position.Left}
          maximumFractionDigits={0}
          ticks={4}
          gridLine={{ visible: true, dash: [2, 4] }}
          tickFormat={(value) => Number(value).toLocaleString()}
        />
        {spikes.map((spike) => (
          <LineAnnotation
            key={spike.endTime}
            id={`riskPostureSpike-${spike.endTime}`}
            domainType={AnnotationDomainType.XDomain}
            dataValues={[
              {
                dataValue: spike.endTime,
                details: '',
                ariaLabel: getSpikeMarkerLabel(
                  spike.countBefore,
                  spike.countAfter,
                  formatX(spike.endTime)
                ),
              },
            ]}
            marker={
              <RiskSpikeFlag
                spike={spike}
                startTimeLabel={formatX(spike.startTime)}
                endTimeLabel={formatX(spike.endTime)}
                endsOnNewestPoint={spike.endIndex === points.length - 1}
                timeRange={timeRange}
                isPinned={pinnedSpikeEndTime === spike.endTime}
                onUnpin={() => setPinnedSpikeEndTime(null)}
              />
            }
            markerPosition={Position.Top}
            hideTooltips
            style={{
              line: { strokeWidth: 1, stroke: euiTheme.colors.danger, dash: [4, 4], opacity: 0.6 },
            }}
          />
        ))}
        {selectedLevels.map((level) => {
          const hide = isFaded(level);
          return (
            <AreaSeries
              key={level}
              id={level}
              name={LEVEL_LABEL[level]}
              xScaleType={ScaleType.Time}
              yScaleType={ScaleType.Linear}
              xAccessor="x"
              yAccessors={[level]}
              stackAccessors={['x']}
              curve={CurveType.LINEAR}
              color={hide ? euiTheme.colors.backgroundBaseDisabled : RISK_SEVERITY_COLOUR[level]}
              areaSeriesStyle={hide ? HIDDEN_AREA_STYLE : undefined}
              data={rows}
            />
          );
        })}
      </Chart>
    </div>
  );
};
