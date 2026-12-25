/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { LIGHT_THEME, type SettingsSpec } from '@elastic/charts';
import type { AlertEpisodeStatus } from '@kbn/alerting-v2-schemas';
import type { AlertTimelineSeries } from './types';
import { AlertTimelineRow } from './alert_timeline_row';
import { formatDuration } from './alert_timeline_format';

const mockSettings = jest.fn((_props: SettingsSpec) => null);
interface MockRectAnnotationProps {
  id: string;
  dataValues: unknown[];
  style: { fill?: string; stroke?: string; strokeWidth?: number; opacity?: number };
  customTooltip: (args: { details?: string }) => React.ReactNode;
}

const mockRectAnnotation = jest.fn((_props: MockRectAnnotationProps) => null);

interface MockAreaSeriesProps {
  id: string;
  data: Array<{ x: number; y0: number; y1: number }>;
  areaSeriesStyle: {
    point: { visible: string; radius: number };
    area: {
      gradient: { stops: Array<{ offset: number; color: string; opacity?: number }> };
    };
  };
}

const mockAreaSeries = jest.fn((_props: MockAreaSeriesProps) => null);

interface MockLineSeriesProps {
  id: string;
  lineSeriesStyle: { point: { radius: number } };
}

const mockLineSeries = jest.fn((_props: MockLineSeriesProps) => null);

interface MockTooltipItem {
  isHighlighted: boolean;
  datum: Record<string, unknown>;
}

interface MockTooltipProps {
  type?: string;
  body: (args: { items: MockTooltipItem[] }) => React.ReactNode;
}

const HOVERED_TRANSITION_ITEMS: MockTooltipItem[] = [
  { isHighlighted: false, datum: { x: 1_000, y0: 0.375, y1: 0.625 } },
  { isHighlighted: true, datum: { episodeId: 'episode-id', status: 'active', x: 1_000 } },
];

let mockTooltipItems: MockTooltipItem[] = HOVERED_TRANSITION_ITEMS;
const mockTooltip = jest.fn((_props: MockTooltipProps) => null);

jest.mock('@elastic/charts', () => ({
  ...jest.requireActual('@elastic/charts'),
  AreaSeries: (props: MockAreaSeriesProps) => mockAreaSeries(props),
  Axis: () => null,
  Chart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  LineSeries: (props: MockLineSeriesProps) => mockLineSeries(props),
  RectAnnotation: (props: MockRectAnnotationProps) => mockRectAnnotation(props),
  Settings: (props: SettingsSpec) => mockSettings(props),
  Tooltip: (props: MockTooltipProps) => (
    <>
      {mockTooltip(props)}
      {props.body({ items: mockTooltipItems })}
    </>
  ),
}));

jest.mock('@kbn/core-di', () => ({
  PluginStart: (key: string) => `plugin.start.${key}`,
}));

jest.mock('@kbn/core-di-browser', () => ({
  useService: () => ({ theme: { useChartsBaseTheme: () => ({}) } }),
}));

const mockRow: AlertTimelineSeries = {
  groupHash: 'group-hash',
  groupingValues: {},
  segments: [],
  transitions: [
    {
      episodeId: 'episode-id',
      status: 'active',
      tsMs: 1_000,
    },
  ],
  firstEventMs: 1_000,
  lastEventMs: 1_000,
  hasOpenEpisode: true,
  openEpisodeIds: ['episode-id'],
  longestOpenDurationMs: 0,
  episodeCount: 1,
};

describe('AlertTimelineRow', () => {
  beforeEach(() => {
    mockTooltipItems = HOVERED_TRANSITION_ITEMS;
  });

  it('keeps transitions at both edges of the time window fully visible', () => {
    render(
      <AlertTimelineRow
        row={mockRow}
        windowStartMs={1_000}
        windowEndMs={2_000}
        height={44}
        baseTheme={LIGHT_THEME}
      />
    );

    expect(mockSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        theme: expect.objectContaining({
          chartPaddings: { top: 0, right: 5.5, bottom: 0, left: 5.5 },
        }),
      })
    );
  });

  it('lets only transition dots take hover, not layout-only line and area points', () => {
    mockLineSeries.mockClear();
    mockAreaSeries.mockClear();
    render(
      <AlertTimelineRow
        row={{
          ...mockRow,
          segments: [
            {
              episodeId: 'episode-id',
              status: 'active',
              x0Ms: 1_000,
              x1Ms: 2_000,
              trueStartMs: 1_000,
              trueEndMs: undefined,
            },
          ],
        }}
        windowStartMs={1_000}
        windowEndMs={2_000}
        height={44}
        baseTheme={LIGHT_THEME}
      />
    );

    const [[settings]] = mockSettings.mock.calls.slice(-1);
    const pointBuffer = settings.pointBuffer as (radius: number) => number;
    const lineBuffers = Object.fromEntries(
      mockLineSeries.mock.calls.map(([{ id, lineSeriesStyle }]) => [
        id.slice(id.lastIndexOf('-') + 1),
        pointBuffer(lineSeriesStyle.point.radius),
      ])
    );
    const [[area]] = mockAreaSeries.mock.calls;

    expect(lineBuffers.anchor).toBeLessThan(0);
    expect(pointBuffer(area.areaSeriesStyle.point.radius)).toBeLessThan(0);
    expect(lineBuffers.dots).toBeGreaterThan(0);
  });

  it('uses the lifecycle band thickness', () => {
    render(
      <AlertTimelineRow
        row={{
          ...mockRow,
          segments: [
            {
              episodeId: 'episode-id',
              status: 'active',
              x0Ms: 1_000,
              x1Ms: 2_000,
              trueStartMs: 1_000,
              trueEndMs: 2_000,
            },
          ],
        }}
        windowStartMs={1_000}
        windowEndMs={2_000}
        height={44}
        baseTheme={LIGHT_THEME}
      />
    );

    expect(mockRectAnnotation).toHaveBeenCalledWith(
      expect.objectContaining({
        dataValues: [
          expect.objectContaining({
            coordinates: expect.objectContaining({ y0: 0.375, y1: 0.625 }),
          }),
        ],
      })
    );
  });

  it('fades the right edge of an open segment, keeping an invisible hit target', () => {
    mockRectAnnotation.mockClear();
    mockAreaSeries.mockClear();
    render(
      <AlertTimelineRow
        row={{
          ...mockRow,
          openEpisodeIds: ['open-episode'],
          segments: [
            {
              episodeId: 'open-episode',
              status: 'active',
              x0Ms: 1_000,
              x1Ms: 1_200,
              trueStartMs: 1_000,
              trueEndMs: 1_200,
            },
            {
              episodeId: 'open-episode',
              status: 'active',
              x0Ms: 1_500,
              x1Ms: 2_000,
              trueStartMs: 1_500,
              trueEndMs: undefined,
            },
          ],
        }}
        windowStartMs={1_000}
        windowEndMs={2_000}
        height={44}
        baseTheme={LIGHT_THEME}
      />
    );

    const rects = mockRectAnnotation.mock.calls.map(([props]) => props);
    const closed = rects.find(({ id }) => id.endsWith('-rect-active-closed'));
    const open = rects.find(({ id }) => id.endsWith('-rect-active-faded'));

    expect(closed?.dataValues).toEqual([
      expect.objectContaining({
        details: expect.objectContaining({ episodeId: 'open-episode', trueEndMs: 1_200 }),
      }),
    ]);
    expect(closed?.style).toEqual(expect.objectContaining({ opacity: 1 }));
    expect(open?.dataValues).toEqual([
      expect.objectContaining({
        details: expect.objectContaining({ episodeId: 'open-episode', trueEndMs: undefined }),
      }),
    ]);
    expect(open?.style).toEqual(expect.objectContaining({ opacity: 0 }));

    expect(mockAreaSeries).toHaveBeenCalledTimes(1);
    const [[area]] = mockAreaSeries.mock.calls;
    expect(area.areaSeriesStyle.point).toEqual({ visible: 'never', radius: 0 });
    const fill = closed?.style.fill;
    expect(area.data).toEqual([
      { x: 1_500, y0: 0.375, y1: 0.625 },
      { x: 2_000, y0: 0.375, y1: 0.625 },
    ]);
    expect(area.areaSeriesStyle.area.gradient.stops).toEqual([
      { offset: 0, color: fill, opacity: 1 },
      { offset: 0, color: fill },
      { offset: 0.88, color: fill },
      { offset: 1, color: fill, opacity: 0 },
    ]);
  });

  it('fades the left edge of a segment that started before the window', () => {
    mockRectAnnotation.mockClear();
    mockAreaSeries.mockClear();
    render(
      <AlertTimelineRow
        row={{
          ...mockRow,
          openEpisodeIds: ['open-episode'],
          segments: [
            {
              episodeId: 'open-episode',
              status: 'pending',
              x0Ms: 1_000,
              x1Ms: 1_400,
              trueStartMs: 500,
              trueEndMs: 1_400,
            },
          ],
        }}
        windowStartMs={1_000}
        windowEndMs={2_000}
        height={44}
        baseTheme={LIGHT_THEME}
      />
    );

    const rects = mockRectAnnotation.mock.calls.map(([props]) => props);
    expect(rects.find(({ id }) => id.endsWith('-rect-pending-closed'))).toBeUndefined();
    expect(rects.find(({ id }) => id.endsWith('-rect-pending-faded'))?.dataValues).toHaveLength(1);

    expect(mockAreaSeries).toHaveBeenCalledTimes(1);
    const [[area]] = mockAreaSeries.mock.calls;
    const [{ color: fill }] = area.areaSeriesStyle.area.gradient.stops;
    expect(area.areaSeriesStyle.area.gradient.stops).toEqual([
      { offset: 0, color: fill, opacity: 0 },
      { offset: expect.closeTo(0.15), color: fill },
      { offset: 1, color: fill },
      { offset: 1, color: fill, opacity: 1 },
    ]);
  });

  it('fades both edges of a segment that spans the whole window', () => {
    mockAreaSeries.mockClear();
    render(
      <AlertTimelineRow
        row={{
          ...mockRow,
          openEpisodeIds: ['open-episode'],
          segments: [
            {
              episodeId: 'open-episode',
              status: 'active',
              x0Ms: 1_000,
              x1Ms: 2_000,
              trueStartMs: 500,
              trueEndMs: undefined,
            },
          ],
        }}
        windowStartMs={1_000}
        windowEndMs={2_000}
        height={44}
        baseTheme={LIGHT_THEME}
      />
    );

    const [[area]] = mockAreaSeries.mock.calls;
    const [{ color: fill }] = area.areaSeriesStyle.area.gradient.stops;
    expect(area.areaSeriesStyle.area.gradient.stops).toEqual([
      { offset: 0, color: fill, opacity: 0 },
      { offset: expect.closeTo(0.06), color: fill },
      { offset: expect.closeTo(0.94), color: fill },
      { offset: 1, color: fill, opacity: 0 },
    ]);
  });

  it('fills every bar of an ended episode gray and keeps status colors for open episodes', () => {
    mockRectAnnotation.mockClear();
    render(
      <AlertTimelineRow
        row={{
          ...mockRow,
          openEpisodeIds: ['open-episode'],
          segments: [
            {
              episodeId: 'ended-episode',
              status: 'pending',
              x0Ms: 1_000,
              x1Ms: 1_100,
              trueStartMs: 1_000,
              trueEndMs: 1_100,
            },
            {
              episodeId: 'ended-episode',
              status: 'active',
              x0Ms: 1_100,
              x1Ms: 1_300,
              trueStartMs: 1_100,
              trueEndMs: 1_300,
            },
            {
              episodeId: 'open-episode',
              status: 'pending',
              x0Ms: 1_400,
              x1Ms: 1_500,
              trueStartMs: 1_400,
              trueEndMs: 1_500,
            },
            {
              episodeId: 'open-episode',
              status: 'active',
              x0Ms: 1_500,
              x1Ms: 2_000,
              trueStartMs: 1_500,
              trueEndMs: undefined,
            },
          ],
        }}
        windowStartMs={1_000}
        windowEndMs={2_000}
        height={44}
        baseTheme={LIGHT_THEME}
      />
    );

    const rects = mockRectAnnotation.mock.calls.map(([props]) => props);
    const byId = (suffix: string) => rects.find(({ id }) => id.endsWith(suffix));
    const endedPending = byId('-rect-pending-ended');
    const endedActive = byId('-rect-active-ended');
    const openPending = byId('-rect-pending-closed');

    expect(endedPending?.dataValues).toEqual([
      expect.objectContaining({ details: expect.objectContaining({ episodeId: 'ended-episode' }) }),
    ]);
    expect(endedActive?.dataValues).toEqual([
      expect.objectContaining({ details: expect.objectContaining({ episodeId: 'ended-episode' }) }),
    ]);
    expect(endedPending?.style.fill).toBe(endedActive?.style.fill);

    expect(openPending?.dataValues).toEqual([
      expect.objectContaining({ details: expect.objectContaining({ episodeId: 'open-episode' }) }),
    ]);
    expect(openPending?.style.fill).not.toBe(endedPending?.style.fill);
    expect(byId('-rect-active-closed')).toBeUndefined();
  });

  it('fades a recovered alert past the window edge in gray, with its true duration', () => {
    mockRectAnnotation.mockClear();
    mockAreaSeries.mockClear();
    render(
      <AlertTimelineRow
        row={{
          ...mockRow,
          openEpisodeIds: [],
          segments: [
            {
              episodeId: 'recovered-later',
              status: 'pending',
              x0Ms: 1_000,
              x1Ms: 1_500,
              trueStartMs: 1_000,
              trueEndMs: 1_500,
            },
            {
              episodeId: 'recovered-later',
              status: 'active',
              x0Ms: 1_500,
              x1Ms: 2_000,
              trueStartMs: 1_500,
              trueEndMs: 2_600_000,
            },
          ],
        }}
        windowStartMs={1_000}
        windowEndMs={2_000}
        height={44}
        baseTheme={LIGHT_THEME}
      />
    );

    const rects = mockRectAnnotation.mock.calls.map(([props]) => props);
    const endedPending = rects.find(({ id }) => id.endsWith('-rect-pending-ended'));
    const fadedActive = rects.find(({ id }) => id.endsWith('-rect-active-faded'));
    expect(rects.find(({ id }) => id.endsWith('-rect-active-ended'))).toBeUndefined();
    expect(fadedActive?.dataValues).toHaveLength(1);

    expect(mockAreaSeries).toHaveBeenCalledTimes(1);
    const [[area]] = mockAreaSeries.mock.calls;
    expect(area.areaSeriesStyle.area.gradient.stops[0].color).toBe(endedPending?.style.fill);
    expect(area.areaSeriesStyle.area.gradient.stops.at(-1)).toEqual(
      expect.objectContaining({ offset: 1, opacity: 0 })
    );

    const [datum] = fadedActive?.dataValues as Array<{ details: string }>;
    render(<>{fadedActive?.customTooltip({ details: datum.details })}</>);
    expect(screen.queryByText('Ongoing')).not.toBeInTheDocument();
    expect(screen.getByText('Duration')).toBeInTheDocument();
    expect(screen.getByText(formatDuration(2_600_000 - 1_500))).toBeInTheDocument();
  });

  it('draws neither a faded bar nor a hover target for a status the lane does not draw', () => {
    mockAreaSeries.mockClear();
    mockRectAnnotation.mockClear();
    render(
      <AlertTimelineRow
        row={{
          ...mockRow,
          segments: [
            {
              episodeId: 'episode-id',
              status: 'unknown' as AlertEpisodeStatus,
              x0Ms: 1_500,
              x1Ms: 2_000,
              trueStartMs: 1_500,
              trueEndMs: undefined,
            },
          ],
        }}
        windowStartMs={1_000}
        windowEndMs={2_000}
        height={44}
        baseTheme={LIGHT_THEME}
      />
    );

    expect(mockAreaSeries).not.toHaveBeenCalled();
    expect(mockRectAnnotation).not.toHaveBeenCalled();
  });

  it('draws the row separator without reducing the chart content height', () => {
    render(
      <AlertTimelineRow
        row={mockRow}
        windowStartMs={1_000}
        windowEndMs={2_000}
        height={44}
        baseTheme={LIGHT_THEME}
      />
    );

    const rowElement = screen.getByTestId('alertTimelineRow');
    expect(getComputedStyle(rowElement).boxShadow).toContain('inset 0 1px');
  });

  it('shows the episode ID in tooltips by default', () => {
    render(
      <AlertTimelineRow
        row={mockRow}
        windowStartMs={1_000}
        windowEndMs={2_000}
        height={44}
        baseTheme={LIGHT_THEME}
      />
    );

    expect(screen.getByText('Alert ID')).toBeInTheDocument();
    expect(screen.getByText('episode-id')).toBeInTheDocument();
  });

  it('can hide the episode ID without changing the shared tooltip', () => {
    render(
      <AlertTimelineRow
        row={mockRow}
        windowStartMs={1_000}
        windowEndMs={2_000}
        height={44}
        baseTheme={LIGHT_THEME}
        showEpisodeId={false}
      />
    );

    expect(screen.queryByText('Episode ID')).not.toBeInTheDocument();
    expect(screen.queryByText('episode-id')).not.toBeInTheDocument();
    expect(screen.getByText('Transitioned at')).toBeInTheDocument();
  });

  it('shows the series tooltip only for a hovered transition', () => {
    mockTooltipItems = [
      { isHighlighted: false, datum: { x: 1_000, y0: 0.375, y1: 0.625 } },
      { isHighlighted: false, datum: { episodeId: 'episode-id', status: 'active', x: 1_000 } },
    ];
    render(
      <AlertTimelineRow
        row={mockRow}
        windowStartMs={1_000}
        windowEndMs={2_000}
        height={44}
        baseTheme={LIGHT_THEME}
      />
    );

    expect(mockTooltip).toHaveBeenCalledWith(expect.objectContaining({ type: 'follow' }));
    expect(screen.queryByText('Transitioned at')).not.toBeInTheDocument();
  });
});
