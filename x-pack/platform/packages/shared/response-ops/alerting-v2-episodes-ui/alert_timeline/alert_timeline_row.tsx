/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import {
  AreaSeries,
  Axis,
  Chart,
  LineSeries,
  Position,
  RectAnnotation,
  ScaleType,
  Settings,
  Tooltip,
  TooltipType,
} from '@elastic/charts';
import type {
  ElementClickListener,
  RectAnnotationDatum,
  Theme,
  XYChartElementEvent,
} from '@elastic/charts';
import { EuiDescriptionList, EuiHealth, EuiText, useEuiTheme } from '@elastic/eui';
import type { EuiThemeComputed } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { ALERT_EPISODE_STATUS, type AlertEpisodeStatus } from '@kbn/alerting-v2-schemas';
import type { AlertTimelineSegment, AlertTimelineSeries } from './types';
import {
  alertTimelineEndedEpisodeColor,
  alertTimelineStatusColor,
  alertTimelineStatusLabel,
} from './alert_timeline_status_palette';
import { formatDuration, formatTimestamp } from './alert_timeline_format';

// Paint order: later entries paint on top.
const STATUS_ORDER: readonly AlertEpisodeStatus[] = [
  ALERT_EPISODE_STATUS.INACTIVE,
  ALERT_EPISODE_STATUS.PENDING,
  ALERT_EPISODE_STATUS.RECOVERING,
  ALERT_EPISODE_STATUS.ACTIVE,
];

const STATUS_PRIORITY: Record<string, number> = Object.fromEntries(
  STATUS_ORDER.map((s, i) => [s, i])
);

const RECT_Y0 = 0.375;
const RECT_Y1 = 0.625;
const TRANSITION_POINT_RADIUS_PX = 4.5;
const TRANSITION_POINT_STROKE_WIDTH_PX = 2;
const CHART_HORIZONTAL_PADDING_PX =
  TRANSITION_POINT_RADIUS_PX + TRANSITION_POINT_STROKE_WIDTH_PX / 2;
const POINT_HOVER_BUFFER_PX = 10;

const getPointHoverBuffer = (radius: number): number => (radius > 0 ? POINT_HOVER_BUFFER_PX : -1);

const EDGE_FADE_WINDOW_RATIO = 0.06;

const fadesIn = (s: AlertTimelineSegment): boolean => s.trueStartMs < s.x0Ms;

const fadesOut = ({ trueEndMs, x1Ms }: AlertTimelineSegment): boolean =>
  trueEndMs === undefined || trueEndMs > x1Ms;

const isFaded = (s: AlertTimelineSegment): boolean => fadesIn(s) || fadesOut(s);

const getEdgeFadeStops = (
  segment: AlertTimelineSegment,
  fill: string,
  windowStartMs: number,
  windowEndMs: number
) => {
  const spanMs = segment.x1Ms - segment.x0Ms;
  const windowFadeMs = (windowEndMs - windowStartMs) * EDGE_FADE_WINDOW_RATIO;
  const fadeRatio = spanMs > 0 ? Math.min(windowFadeMs / spanMs, 0.5) : 0.5;
  const fadeIn = fadesIn(segment);
  const fadeOut = fadesOut(segment);
  return [
    { offset: 0, color: fill, opacity: fadeIn ? 0 : 1 },
    { offset: fadeIn ? fadeRatio : 0, color: fill },
    { offset: fadeOut ? 1 - fadeRatio : 1, color: fill },
    { offset: 1, color: fill, opacity: fadeOut ? 0 : 1 },
  ];
};

type SegmentDetails = AlertTimelineSegment & { kind: 'segment' };

interface TransitionDatum {
  x: number;
  y: number;
  episodeId: string;
  status: AlertEpisodeStatus;
  href?: string;
}

const groupBy = <T, K extends string>(items: T[], key: (item: T) => K): Record<K, T[]> => {
  return items.reduce(
    (acc, item) => {
      const k = key(item);
      if (!acc[k]) acc[k] = [];
      acc[k].push(item);
      return acc;
    },
    {} as Record<K, T[]>
  );
};

const toSegmentDatum = (s: AlertTimelineSegment): RectAnnotationDatum => {
  const details: SegmentDetails = { kind: 'segment', ...s };
  return {
    coordinates: { x0: s.x0Ms, x1: s.x1Ms, y0: RECT_Y0, y1: RECT_Y1 },
    details: details as unknown as string,
  };
};

interface TooltipPanelProps {
  euiTheme: EuiThemeComputed;
  status: AlertEpisodeStatus;
  episodeId: string;
  showEpisodeId: boolean;
  listItems: Array<{
    title: NonNullable<React.ReactNode>;
    description: NonNullable<React.ReactNode>;
  }>;
}

const TooltipPanel: React.FC<TooltipPanelProps> = ({
  euiTheme,
  status,
  episodeId,
  showEpisodeId,
  listItems,
}) => {
  return (
    <div
      css={css`
        max-width: 280px;
      `}
    >
      <EuiText size="xs">
        <div
          css={css`
            display: flex;
            align-items: center;
            padding: ${euiTheme.size.xs} ${euiTheme.size.s};
          `}
        >
          <EuiHealth color={alertTimelineStatusColor(euiTheme, status)} textSize="xs">
            <strong>{alertTimelineStatusLabel(status)}</strong>
          </EuiHealth>
        </div>
        <div
          css={css`
            padding: ${euiTheme.size.xs} ${euiTheme.size.s};
          `}
        >
          <EuiDescriptionList
            type="column"
            compressed
            rowGutterSize="s"
            listItems={
              showEpisodeId
                ? [
                    ...listItems,
                    {
                      title: i18n.translate(
                        'xpack.alertingV2EpisodesUi.alertTimeline.tooltip.episodeIdLabel',
                        { defaultMessage: 'Alert ID' }
                      ),
                      description: episodeId,
                    },
                  ]
                : listItems
            }
          />
        </div>
      </EuiText>
    </div>
  );
};

export interface AlertTimelineRowProps {
  row: AlertTimelineSeries;
  windowStartMs: number;
  windowEndMs: number;
  height: number;
  baseTheme: Theme;
  timeZone?: string;
  onEpisodeClick?: (episodeId: string) => void;
  getEpisodeHref?: (episodeId: string) => string;
  showEpisodeId?: boolean;
}

export const AlertTimelineRow: React.FC<AlertTimelineRowProps> = ({
  row,
  windowStartMs,
  windowEndMs,
  height,
  baseTheme,
  timeZone,
  onEpisodeClick,
  getEpisodeHref,
  showEpisodeId = true,
}) => {
  const { euiTheme, colorMode } = useEuiTheme();

  const segmentsByStatus = useMemo(
    () => groupBy<AlertTimelineSegment, AlertEpisodeStatus>(row.segments, (s) => s.status),
    [row.segments]
  );

  const fadedSegments = useMemo(
    () =>
      row.segments
        .filter((s) => s.status in STATUS_PRIORITY && isFaded(s))
        .sort((a, b) => STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status]),
    [row.segments]
  );

  const openEpisodeIds = useMemo(() => new Set(row.openEpisodeIds), [row.openEpisodeIds]);

  const getSegmentFill = (s: AlertTimelineSegment): string =>
    openEpisodeIds.has(s.episodeId)
      ? alertTimelineStatusColor(euiTheme, s.status)
      : alertTimelineEndedEpisodeColor(euiTheme, colorMode);

  const sortedTransitions = useMemo(
    () => [...row.transitions].sort((a, b) => a.tsMs - b.tsMs),
    [row.transitions]
  );

  const handleAnnotationClick = useCallback(
    (annotations: { rects: Array<{ datum: RectAnnotationDatum }> }) => {
      const candidates = annotations.rects
        .map((r) => r.datum?.details as SegmentDetails | undefined)
        .filter((d): d is SegmentDetails => d?.kind === 'segment');

      if (candidates.length === 0 || !onEpisodeClick) return;

      candidates.sort((a, b) => {
        const p = (STATUS_PRIORITY[b.status] ?? 0) - (STATUS_PRIORITY[a.status] ?? 0);
        return p !== 0 ? p : b.x0Ms - a.x0Ms;
      });

      onEpisodeClick(candidates[0].episodeId);
    },
    [onEpisodeClick]
  );

  const handleElementClick = useCallback<ElementClickListener>(
    (elements) => {
      if (!onEpisodeClick) return;

      const candidates = elements
        .filter((el): el is XYChartElementEvent => Array.isArray(el))
        .map(([geometry]) => geometry?.datum as TransitionDatum | undefined)
        .filter((d): d is TransitionDatum => d != null && d.episodeId != null);

      if (candidates.length === 0) return;

      candidates.sort((a, b) => {
        const p = (STATUS_PRIORITY[b.status] ?? 0) - (STATUS_PRIORITY[a.status] ?? 0);
        return p !== 0 ? p : b.x - a.x;
      });

      onEpisodeClick(candidates[0].episodeId);
    },
    [onEpisodeClick]
  );

  const renderSegmentTooltip = useCallback(
    ({ details }: { details?: string }) => {
      const d = details as unknown as SegmentDetails | undefined;
      if (!d) return null;
      const { trueEndMs } = d;
      const listItems = [
        {
          title: i18n.translate('xpack.alertingV2EpisodesUi.alertTimeline.tooltip.fromLabel', {
            defaultMessage: 'From',
          }),
          description: formatTimestamp(d.trueStartMs, timeZone),
        },
        {
          title: i18n.translate('xpack.alertingV2EpisodesUi.alertTimeline.tooltip.toLabel', {
            defaultMessage: 'To',
          }),
          description:
            trueEndMs === undefined
              ? i18n.translate('xpack.alertingV2EpisodesUi.alertTimeline.tooltip.ongoing', {
                  defaultMessage: 'Ongoing',
                })
              : formatTimestamp(trueEndMs, timeZone),
        },
      ];
      // Measure between the true start and end, not the window-clipped render edges.
      if (trueEndMs !== undefined) {
        listItems.push({
          title: i18n.translate('xpack.alertingV2EpisodesUi.alertTimeline.tooltip.durationLabel', {
            defaultMessage: 'Duration',
          }),
          description: formatDuration(trueEndMs - d.trueStartMs),
        });
      }
      return (
        <TooltipPanel
          euiTheme={euiTheme}
          status={d.status}
          episodeId={d.episodeId}
          showEpisodeId={showEpisodeId}
          listItems={listItems}
        />
      );
    },
    [euiTheme, showEpisodeId, timeZone]
  );

  return (
    <div
      css={css`
        height: ${height}px;
        box-shadow: inset 0 1px ${euiTheme.colors.lightestShade};
      `}
      data-test-subj="alertTimelineRow"
    >
      <Chart size={{ height }}>
        <Settings
          showLegend={false}
          baseTheme={baseTheme}
          locale={i18n.getLocale()}
          xDomain={{ min: windowStartMs, max: windowEndMs }}
          onAnnotationClick={onEpisodeClick ? handleAnnotationClick : undefined}
          onElementClick={onEpisodeClick ? handleElementClick : undefined}
          pointBuffer={getPointHoverBuffer}
          theme={{
            chartMargins: { top: 0, right: 0, bottom: 0, left: 0 },
            chartPaddings: {
              top: 0,
              right: CHART_HORIZONTAL_PADDING_PX,
              bottom: 0,
              left: CHART_HORIZONTAL_PADDING_PX,
            },
            highlighter: { point: { opacity: 0 } },
          }}
        />
        <Tooltip
          type={TooltipType.Follow}
          header="none"
          body={({ items }) => {
            const datum = items?.find(({ isHighlighted }) => isHighlighted)?.datum as
              | TransitionDatum
              | undefined;
            if (!datum?.episodeId) return null;
            return (
              <TooltipPanel
                euiTheme={euiTheme}
                status={datum.status}
                episodeId={datum.episodeId}
                showEpisodeId={showEpisodeId}
                listItems={[
                  {
                    title: i18n.translate(
                      'xpack.alertingV2EpisodesUi.alertTimeline.tooltip.transitionedAtLabel',
                      { defaultMessage: 'Transitioned at' }
                    ),
                    description: formatTimestamp(datum.x, timeZone),
                  },
                ]}
              />
            );
          }}
        />
        <Axis id="left" position={Position.Left} hide domain={{ min: 0, max: 1, fit: false }} />
        {STATUS_ORDER.flatMap((status) => {
          const statusSegments = segmentsByStatus[status] ?? [];
          const fill = alertTimelineStatusColor(euiTheme, status);
          const solidSegments = statusSegments.filter((s) => !isFaded(s));
          const variants = [
            {
              key: 'ended',
              segments: solidSegments.filter((s) => !openEpisodeIds.has(s.episodeId)),
              style: {
                fill: alertTimelineEndedEpisodeColor(euiTheme, colorMode),
                strokeWidth: 0,
                opacity: 1,
              },
            },
            {
              key: 'closed',
              segments: solidSegments.filter((s) => openEpisodeIds.has(s.episodeId)),
              style: { fill, strokeWidth: 0, opacity: 1 },
            },
            {
              key: 'faded',
              segments: statusSegments.filter(isFaded),
              style: { fill, strokeWidth: 0, opacity: 0 },
            },
          ];
          return variants
            .filter(({ segments }) => segments.length > 0)
            .map(({ key, segments, style }) => (
              <RectAnnotation
                key={`rect-${status}-${key}`}
                id={`alert-timeline-row-${row.groupHash}-rect-${status}-${key}`}
                dataValues={segments.map(toSegmentDatum)}
                style={style}
                customTooltip={renderSegmentTooltip}
              />
            ));
        })}
        {fadedSegments.map((s) => {
          const fill = getSegmentFill(s);
          return (
            <AreaSeries
              key={`faded-${s.episodeId}-${s.x0Ms}`}
              id={`alert-timeline-row-${row.groupHash}-faded-${s.episodeId}-${s.x0Ms}`}
              xScaleType={ScaleType.Time}
              yScaleType={ScaleType.Linear}
              xAccessor="x"
              yAccessors={['y1']}
              y0Accessors={['y0']}
              data={[
                { x: s.x0Ms, y0: RECT_Y0, y1: RECT_Y1 },
                { x: s.x1Ms, y0: RECT_Y0, y1: RECT_Y1 },
              ]}
              color={fill}
              hideInLegend
              filterSeriesInTooltip={() => false}
              areaSeriesStyle={{
                area: {
                  fill,
                  opacity: 1,
                  gradient: {
                    type: 'linear',
                    x0: 0,
                    y0: 0,
                    x1: 1,
                    y1: 0,
                    stops: getEdgeFadeStops(s, fill, windowStartMs, windowEndMs),
                  },
                },
                line: { visible: false },
                point: { visible: 'never', radius: 0 },
              }}
            />
          );
        })}
        <LineSeries
          id={`alert-timeline-row-${row.groupHash}-anchor`}
          xScaleType={ScaleType.Time}
          yScaleType={ScaleType.Linear}
          xAccessor="x"
          yAccessors={['y']}
          data={[
            { x: windowStartMs, y: 0 },
            { x: windowEndMs, y: 1 },
          ]}
          hideInLegend
          filterSeriesInTooltip={() => false}
          lineSeriesStyle={{
            line: { visible: false, opacity: 0 },
            point: { visible: 'never', radius: 0 },
          }}
        />
        {sortedTransitions.length > 0 && (
          <LineSeries
            id={`alert-timeline-row-${row.groupHash}-dots`}
            xScaleType={ScaleType.Time}
            yScaleType={ScaleType.Linear}
            xAccessor="x"
            yAccessors={['y']}
            data={sortedTransitions.map<TransitionDatum>((t) => ({
              x: t.tsMs,
              y: 0.5,
              episodeId: t.episodeId,
              status: t.status,
              href: getEpisodeHref?.(t.episodeId),
            }))}
            hideInLegend
            lineSeriesStyle={{
              line: { visible: false, opacity: 0 },
              point: {
                visible: 'always',
                radius: TRANSITION_POINT_RADIUS_PX,
                fill: euiTheme.colors.emptyShade,
                strokeWidth: TRANSITION_POINT_STROKE_WIDTH_PX,
              },
            }}
            pointStyleAccessor={(datum) => {
              const d = datum.datum as TransitionDatum;
              return { stroke: alertTimelineStatusColor(euiTheme, d.status) };
            }}
          />
        )}
      </Chart>
    </div>
  );
};
