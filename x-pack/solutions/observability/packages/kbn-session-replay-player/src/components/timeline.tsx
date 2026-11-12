/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { css } from '@emotion/react';
import { EuiIcon, EuiToolTip, useEuiTheme } from '@elastic/eui';
import type { EuiThemeComputed, IconType } from '@elastic/eui';
import { idleRangeAt } from '../model/idle_ranges';
import type { IdleRange } from '../model/idle_ranges';
import { layoutMarkers } from '../model/marker_layout';
import type { MarkerBucket } from '../model/marker_layout';
import { formatClock } from '../model/time_format';
import {
  TIMELINE_LABEL,
  formatMarkerAriaLabel,
  formatMarkerTooltipRow,
  formatMarkerTooltipTitle,
  formatMoreMarkers,
  formatPositionText,
} from '../translations';
import type { ReplayMarker, ReplayMarkerKind } from '../types';
import { offsetForKey } from './timeline_keyboard';
import { useElementSize } from './use_element_size';

export interface TimelineProps {
  offsetMs: number;
  durationMs: number;
  /** Offset up to which events have loaded; the rest of the track is shown as not loaded yet. */
  loadedEndMs?: number;
  /** Epoch milliseconds of the first event; markers are placed relative to it. */
  startTimestamp?: number;
  markers?: readonly ReplayMarker[];
  /** Stretches without user activity, painted on the line until the playhead passes them. */
  idleRanges?: readonly IdleRange[];
  onSeek: (offsetMs: number) => void;
}

/** A merged marker lists this many of its events in its popup; the rest are counted. */
const MAX_TOOLTIP_ROWS = 5;

/** Inactive stretches narrower than this on screen are not painted; they would be invisible. */
const MIN_IDLE_RANGE_WIDTH_PX = 1;

/** Identifies the offset a marker stands for, so pressing on it seeks there exactly. */
const MARKER_OFFSET_ATTRIBUTE = 'data-offset-ms';

const markerColor = (kind: ReplayMarkerKind, { colors }: EuiThemeComputed): string => {
  switch (kind) {
    case 'error':
      return colors.danger;
    case 'navigation':
      return colors.primaryText;
    case 'click':
      return colors.textSubdued;
  }
};

const markerLabel = (bucket: MarkerBucket): string => {
  const lead = bucket.markers.find(({ kind }) => kind === bucket.kind) ?? bucket.markers[0];
  return formatMarkerAriaLabel({
    kind: bucket.kind,
    label: lead.label,
    clock: formatClock(bucket.offsetMs),
    count: bucket.markers.length,
  });
};

/** The offset of the marker a pointer event started on, if it started on one. */
const markerOffsetOf = (target: EventTarget): number | undefined => {
  if (!(target instanceof Element)) {
    return undefined;
  }
  const value = target
    .closest(`[${MARKER_OFFSET_ATTRIBUTE}]`)
    ?.getAttribute(MARKER_OFFSET_ATTRIBUTE);
  return value === null || value === undefined ? undefined : Number(value);
};

/**
 * A thin seek bar that doubles as the timeline.
 *
 * Every marker is a thin tick behind the bar and never interrupts it. Events close together merge
 * into one slightly wider tick that takes the colour of the most important kind among them. A
 * marker that stands alone and carries an icon is drawn as that icon instead, in the colour of its
 * kind; an icon at the very start sits in the gutter beside the line.
 * Pressing a marker seeks to it and dragging always moves the handle, whatever lies under the
 * pointer. The handle is solid at rest and hollow only while it is itself hovered or dragged.
 */
export const Timeline = ({
  offsetMs,
  durationMs,
  loadedEndMs,
  startTimestamp,
  markers = [],
  idleRanges = [],
  onSeek,
}: TimelineProps) => {
  const { euiTheme } = useEuiTheme();
  const [slider, setSlider] = useState<HTMLDivElement | null>(null);
  const [rail, setRail] = useState<HTMLDivElement | null>(null);
  const { width: railWidth } = useElementSize(rail);
  const [dragging, setDragging] = useState(false);

  const safeDuration = Math.max(durationMs, 0);
  const progress = safeDuration > 0 ? Math.min(offsetMs / safeDuration, 1) : 0;
  const loaded =
    loadedEndMs === undefined || safeDuration === 0 ? 1 : Math.min(loadedEndMs / safeDuration, 1);

  const buckets =
    startTimestamp === undefined
      ? []
      : layoutMarkers(markers, {
          startTimestamp,
          endTimestamp: startTimestamp + safeDuration,
          widthPx: railWidth,
        });

  const paintedIdleRanges =
    safeDuration > 0 && railWidth > 0
      ? idleRanges.filter(
          ({ startMs, endMs }) =>
            ((endMs - startMs) / safeDuration) * railWidth >= MIN_IDLE_RANGE_WIDTH_PX
        )
      : [];
  const isInactive = idleRangeAt(idleRanges, offsetMs) !== undefined;

  const seekFromClientX = useCallback(
    (clientX: number) => {
      if (!rail || safeDuration === 0) {
        return;
      }
      const { left, width } = rail.getBoundingClientRect();
      if (width === 0) {
        return;
      }
      const ratio = Math.min(Math.max((clientX - left) / width, 0), 1);
      onSeek(Math.round(ratio * safeDuration));
    },
    [rail, safeDuration, onSeek]
  );

  /**
   * Every press, wherever it lands, hands the pointer to the slider so the drag that follows moves
   * the handle. A press on a marker seeks to it; a press on the handle itself only grabs it.
   */
  const beginDrag = (
    event: ReactPointerEvent<HTMLElement>,
    { seek }: { seek: 'pointer' | 'none' }
  ) => {
    event.preventDefault();
    slider?.setPointerCapture?.(event.pointerId);
    setDragging(true);
    if (seek === 'none') {
      return;
    }
    const markerOffsetMs = markerOffsetOf(event.target);
    if (markerOffsetMs !== undefined) {
      onSeek(markerOffsetMs);
    } else {
      seekFromClientX(event.clientX);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = offsetForKey({ key: event.key, offsetMs, durationMs: safeDuration });
    if (target !== undefined) {
      event.preventDefault();
      onSeek(target);
    }
  };

  const lineThickness = euiTheme.size.xs;
  const lineThicknessActive = `calc(${euiTheme.size.xs} + 2px)`;
  const handleSize = euiTheme.size.m;
  const handleSizeActive = `calc(${euiTheme.size.m} + 2px)`;
  /** Room before the line for an icon at the very start, close to it and clear of the handle. */
  const barGutter = euiTheme.size.base;
  /** Room after the line so the handle is not clipped at the end. */
  const barEndGutter = euiTheme.size.s;

  const wrapperStyles = css`
    position: relative;
    height: ${euiTheme.size.l};
    &:hover [data-part='line'],
    &:focus-within [data-part='line'] {
      height: ${lineThicknessActive};
    }
  `;
  const sliderStyles = css`
    position: absolute;
    inset: 0;
    cursor: pointer;
    touch-action: none;
    &:focus-visible {
      outline: ${euiTheme.focus.width} solid ${euiTheme.focus.color};
      outline-offset: 2px;
      border-radius: ${euiTheme.border.radius.small};
    }
  `;
  /** The stretch of the bar that maps to the recording; every layer is aligned to it. */
  const railStyles = css`
    position: absolute;
    inset-block: 0;
    inset-inline: ${barGutter} ${barEndGutter};
  `;
  const layerStyles = css`
    position: absolute;
    inset-block: 0;
    inset-inline: ${barGutter} ${barEndGutter};
    pointer-events: none;
  `;
  const lineStyles = css`
    position: absolute;
    inset-inline: 0;
    top: 50%;
    height: ${lineThickness};
    transform: translateY(-50%);
    overflow: hidden;
    border-radius: ${euiTheme.size.xs};
    background: ${euiTheme.colors.lightShade};
    pointer-events: none;
    transition: height ${euiTheme.animation.fast} ease-out;
  `;
  const loadedStyles = css`
    position: absolute;
    inset: 0 auto 0 0;
    background: ${euiTheme.colors.mediumShade};
  `;
  const idleStyles = css`
    position: absolute;
    inset-block: 0;
    background: ${euiTheme.colors.vis.euiColorVis8};
  `;
  const progressStyles = css`
    position: absolute;
    inset: 0 auto 0 0;
    background: ${euiTheme.colors.primary};
  `;
  const markerAnchorStyles = css`
    position: absolute;
    top: 50%;
    transform: translate(-50%, -50%);
  `;
  const iconMarkerStyles = css`
    display: flex;
    align-items: center;
    justify-content: center;
    padding: ${euiTheme.size.xxs};
  `;
  const tickStyles = css`
    display: block;
    width: 1px;
    height: ${euiTheme.size.s};
    border-radius: 1px;
    &[data-merged='true'] {
      width: 2px;
    }
    /* A wider invisible area eases pointing without making the tick look heavier. */
    &::after {
      content: '';
      position: absolute;
      inset: -${euiTheme.size.xs};
    }
  `;
  const handleStyles = css`
    position: absolute;
    top: 50%;
    box-sizing: border-box;
    width: ${handleSize};
    height: ${handleSize};
    transform: translate(-50%, -50%);
    border: 2px solid ${euiTheme.colors.primary};
    border-radius: 50%;
    background: ${euiTheme.colors.primary};
    pointer-events: auto;
    transition: width ${euiTheme.animation.fast} ease-out,
      height ${euiTheme.animation.fast} ease-out;
    /* A larger invisible area makes the handle easy to grab. */
    &::after {
      content: '';
      position: absolute;
      inset: -${euiTheme.size.xs};
    }
    /* Solid at rest, hollow while the handle itself is hovered or held. */
    &:hover,
    &[data-dragging='true'] {
      width: ${handleSizeActive};
      height: ${handleSizeActive};
      background: ${euiTheme.colors.emptyShade};
    }
  `;
  const tooltipStyles = css`
    max-inline-size: 320px;
    overflow-wrap: anywhere;
    p {
      margin: 0;
    }
  `;

  const renderTooltip = (bucket: MarkerBucket) => {
    if (startTimestamp === undefined) {
      return null;
    }
    const shown = bucket.markers.slice(0, MAX_TOOLTIP_ROWS);
    return (
      <div css={tooltipStyles} data-test-subj="sessionReplayMarkerDetails">
        {bucket.markers.length === 1 ? (
          <p>{bucket.markers[0].label}</p>
        ) : (
          <>
            {shown.map((marker) => (
              <p key={marker.id}>
                {formatMarkerTooltipRow({
                  kind: marker.kind,
                  clock: formatClock(Math.max(marker.timestamp - startTimestamp, 0)),
                  label: marker.label,
                })}
              </p>
            ))}
            {bucket.markers.length > shown.length && (
              <p>{formatMoreMarkers(bucket.markers.length - shown.length)}</p>
            )}
          </>
        )}
      </div>
    );
  };

  const tooltipTitle = (bucket: MarkerBucket) =>
    formatMarkerTooltipTitle({
      kind: bucket.kind,
      clock: formatClock(bucket.offsetMs),
      count: bucket.markers.length,
    });

  /** The icon a bucket is drawn with: only a marker that stands alone and carries one. */
  const iconOf = (bucket: MarkerBucket): IconType | undefined =>
    bucket.markers.length === 1 ? bucket.markers[0].icon : undefined;

  const markerLeft = (bucket: MarkerBucket): string =>
    iconOf(bucket) !== undefined && bucket.positionPx < 1
      ? `calc(${barGutter} / -2)`
      : `${bucket.positionPx}px`;

  return (
    <div css={wrapperStyles} data-test-subj="sessionReplayTimeline">
      <div
        ref={setSlider}
        css={sliderStyles}
        role="slider"
        tabIndex={0}
        aria-label={TIMELINE_LABEL}
        aria-valuemin={0}
        aria-valuemax={safeDuration}
        aria-valuenow={Math.min(Math.max(offsetMs, 0), safeDuration)}
        aria-valuetext={formatPositionText(
          formatClock(offsetMs),
          formatClock(safeDuration),
          isInactive
        )}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => beginDrag(event, { seek: 'pointer' })}
        onPointerMove={(event) => {
          if (dragging) {
            seekFromClientX(event.clientX);
          }
        }}
        onPointerUp={(event) => {
          event.currentTarget.releasePointerCapture?.(event.pointerId);
          setDragging(false);
        }}
        onPointerCancel={() => setDragging(false)}
        data-test-subj="sessionReplayTimelineSlider"
      >
        <div ref={setRail} css={railStyles}>
          {startTimestamp !== undefined &&
            buckets.map((bucket) => {
              const icon = iconOf(bucket);
              return (
                <EuiToolTip
                  key={bucket.id}
                  position="top"
                  title={tooltipTitle(bucket)}
                  content={renderTooltip(bucket)}
                  disableScreenReaderOutput
                  anchorProps={{
                    css: markerAnchorStyles,
                    style: { left: markerLeft(bucket) },
                  }}
                >
                  {icon !== undefined ? (
                    <span
                      css={iconMarkerStyles}
                      tabIndex={-1}
                      style={{ color: markerColor(bucket.kind, euiTheme) }}
                      aria-label={markerLabel(bucket)}
                      {...{ [MARKER_OFFSET_ATTRIBUTE]: bucket.offsetMs }}
                      data-merged="false"
                      data-test-subj="sessionReplayMarker"
                      data-marker-kind={bucket.kind}
                    >
                      <EuiIcon type={icon} size="s" color="inherit" aria-hidden />
                    </span>
                  ) : (
                    <span
                      css={tickStyles}
                      tabIndex={-1}
                      style={{ backgroundColor: markerColor(bucket.kind, euiTheme) }}
                      aria-label={markerLabel(bucket)}
                      {...{ [MARKER_OFFSET_ATTRIBUTE]: bucket.offsetMs }}
                      data-merged={bucket.markers.length > 1}
                      data-test-subj="sessionReplayMarker"
                      data-marker-kind={bucket.kind}
                    />
                  )}
                </EuiToolTip>
              );
            })}
          <div css={lineStyles} data-part="line">
            <div css={loadedStyles} style={{ width: `${loaded * 100}%` }} />
            {paintedIdleRanges.map(({ startMs, endMs }) => (
              <div
                key={startMs}
                css={idleStyles}
                style={{
                  left: `${(startMs / safeDuration) * 100}%`,
                  width: `${((endMs - startMs) / safeDuration) * 100}%`,
                }}
                data-test-subj="sessionReplayIdleRange"
              />
            ))}
            <div css={progressStyles} style={{ width: `${progress * 100}%` }} />
          </div>
        </div>
      </div>
      <div css={layerStyles}>
        <div
          css={handleStyles}
          style={{ left: `${progress * 100}%` }}
          data-dragging={dragging}
          onPointerDown={(event) => beginDrag(event, { seek: 'none' })}
          data-part="handle"
          data-test-subj="sessionReplayTimelineHandle"
        />
      </div>
    </div>
  );
};
