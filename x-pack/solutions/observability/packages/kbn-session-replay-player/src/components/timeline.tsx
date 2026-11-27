/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { useEuiTheme } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { useBoolean } from '@kbn/react-hooks';
import { idleRangeAt } from '../model/idle_ranges';
import type { IdleRange } from '../model/idle_ranges';
import { layoutLineSegments } from '../model/line_segments';
import type { LineSegment } from '../model/line_segments';
import { layoutMarkerLanes, splitsLine } from '../model/marker_layout';
import type { MarkerBucket } from '../model/marker_layout';
import { formatClock } from '../model/time_format';
import { TIMELINE_LABEL, formatPositionText } from '../translations';
import type { ReplayMarker, ReplayMarkerPlacement, ReplayMarkerStyles } from '../types';
import { TimelineMarker, iconOf, markerOffsetOf } from './timeline_marker';
import { getBarGutters, timelineStyles } from './timeline.styles';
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
  /** How the markers of each kind look, and which divide the line into segments. */
  markerStyles?: ReplayMarkerStyles;
  /** Stretches without user activity, painted on the line until the playhead passes them. */
  idleRanges?: readonly IdleRange[];
  onSeek: (offsetMs: number) => void;
}

/** Opacity of the segments the playhead has not reached. */
const UNPLAYED_SEGMENT_OPACITY = 0.35;

/**
 * The segments of the line, each in its colour, as far as `visibleShare` of the line: the played
 * part at full strength, or the loaded part faded behind it.
 */
const SegmentsLayer = ({
  segments,
  fallbackColor,
  visibleShare,
  faded = false,
  'data-test-subj': dataTestSubj,
}: {
  segments: readonly LineSegment[];
  fallbackColor: string;
  visibleShare: number;
  faded?: boolean;
  'data-test-subj'?: string;
}) => {
  const styles = useMemoCss(timelineStyles);
  return (
    <div
      css={styles.segments}
      style={{
        clipPath: `inset(0 ${(1 - visibleShare) * 100}% 0 0)`,
        ...(faded ? { opacity: UNPLAYED_SEGMENT_OPACITY } : {}),
      }}
      data-test-subj={dataTestSubj}
    >
      {segments.map(({ id, startPx, endPx, color }) => (
        <div
          key={id}
          css={styles.segment}
          style={{ left: startPx, width: endPx - startPx, background: color ?? fallbackColor }}
          data-segment-color={color}
        />
      ))}
    </div>
  );
};

/** Hands the bar the reach of its lanes, which it makes room for. */
const laneStyle = (aboveReachPx?: number, belowReachPx?: number): CSSProperties => {
  const variables: Record<string, string> = {};
  if (aboveReachPx !== undefined) {
    variables['--sessionReplayAboveReach'] = `${aboveReachPx}px`;
  }
  if (belowReachPx !== undefined) {
    variables['--sessionReplayBelowReach'] = `${belowReachPx}px`;
  }
  // Intentional `CSSProperties` type assertion as the React style type does not list custom properties;
  return variables as CSSProperties;
};

/** Inactive stretches narrower than this on screen are not painted; they would be invisible. */
const MIN_IDLE_RANGE_WIDTH_PX = 1;

/**
 * A thin seek bar that doubles as the timeline.
 *
 * Markers sit below the bar by default, or above or behind it, as their kind's style says, and
 * never interrupt it. Each is a small square, a dot or a tick; events close together merge into one
 * larger marker that takes the colour of the most important kind among them. A marker that stands
 * alone and carries an icon is drawn as that icon instead, in the colour of its kind; an icon at the
 * very start sits in the gutter beside the line.
 * Pressing a marker seeks to it and dragging always moves the handle, whatever lies under the
 * pointer. The handle is solid at rest and hollow only while it is itself hovered or dragged.
 */
export const Timeline = ({
  offsetMs,
  durationMs,
  loadedEndMs,
  startTimestamp,
  markers = [],
  markerStyles,
  idleRanges = [],
  onSeek,
}: TimelineProps) => {
  const theme = useEuiTheme();
  const styles = useMemoCss(timelineStyles);
  const gutters = getBarGutters(theme);
  const [slider, setSlider] = useState<HTMLDivElement | null>(null);
  const [rail, setRail] = useState<HTMLDivElement | null>(null);
  const { width: railWidth } = useElementSize(rail);
  const [dragging, { on: startDragging, off: stopDragging }] = useBoolean(false);

  const safeDuration = Math.max(durationMs, 0);
  const progress = safeDuration > 0 ? Math.min(offsetMs / safeDuration, 1) : 0;
  const loaded =
    loadedEndMs === undefined || safeDuration === 0 ? 1 : Math.min(loadedEndMs / safeDuration, 1);

  const splittingMarkers = markers.filter(({ kind }) => splitsLine(markerStyles, kind));
  const layoutOptions =
    startTimestamp === undefined
      ? undefined
      : {
          startTimestamp,
          endTimestamp: startTimestamp + safeDuration,
          widthPx: railWidth,
          styles: markerStyles,
        };
  const buckets = layoutOptions ? layoutMarkerLanes(markers, layoutOptions) : [];
  /** How far the markers of a lane reach from the centre of the line, or undefined where it is empty. */
  const laneReachPx = (placement: ReplayMarkerPlacement): number | undefined => {
    const lane = buckets.filter((bucket) => bucket.placement === placement);
    return lane.length > 0
      ? Math.max(...lane.map(({ offsetPx, extentPx }) => offsetPx + extentPx / 2))
      : undefined;
  };
  const aboveReachPx = laneReachPx('above');
  const belowReachPx = laneReachPx('below');
  const { segments, breaks } = layoutOptions
    ? layoutLineSegments(splittingMarkers, layoutOptions)
    : { segments: [], breaks: [] };
  const hasSegments = segments.length > 0;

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
    startDragging();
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

  const markerLeft = (bucket: MarkerBucket): string =>
    iconOf(bucket) !== undefined && bucket.positionPx < 1
      ? gutters.startIconOffset
      : `${bucket.positionPx}px`;

  return (
    <div
      css={styles.wrapper}
      style={laneStyle(aboveReachPx, belowReachPx)}
      data-lane-above={aboveReachPx !== undefined}
      data-lane-below={belowReachPx !== undefined}
      data-test-subj="sessionReplayTimeline"
    >
      <div
        ref={setSlider}
        css={styles.slider}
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
          stopDragging();
        }}
        onPointerCancel={() => stopDragging()}
        data-test-subj="sessionReplayTimelineSlider"
      >
        <div ref={setRail} css={styles.rail}>
          {startTimestamp !== undefined &&
            buckets.map((bucket) => (
              <TimelineMarker
                key={bucket.id}
                bucket={bucket}
                startTimestamp={startTimestamp}
                left={markerLeft(bucket)}
              />
            ))}
          <div css={styles.line} data-part="line">
            <div css={styles.loaded} style={{ width: `${loaded * 100}%` }} />
            {hasSegments && (
              <SegmentsLayer
                segments={segments}
                fallbackColor={theme.euiTheme.colors.primary}
                visibleShare={loaded}
                faded
              />
            )}
            {paintedIdleRanges.map(({ startMs, endMs }) => (
              <div
                key={startMs}
                css={styles.idle}
                style={{
                  left: `${(startMs / safeDuration) * 100}%`,
                  width: `${((endMs - startMs) / safeDuration) * 100}%`,
                }}
                data-test-subj="sessionReplayIdleRange"
              />
            ))}
            {hasSegments ? (
              <SegmentsLayer
                segments={segments}
                fallbackColor={theme.euiTheme.colors.primary}
                visibleShare={Math.min(progress, loaded)}
                data-test-subj="sessionReplaySegments"
              />
            ) : (
              <div css={styles.progress} style={{ width: `${progress * 100}%` }} />
            )}
            {breaks.map(({ id, positionPx, halfWidthPx }) => (
              <div
                key={id}
                css={styles.lineBreak}
                style={{ left: positionPx - halfWidthPx, width: halfWidthPx * 2 }}
                data-test-subj="sessionReplaySegmentBreak"
              />
            ))}
          </div>
        </div>
      </div>
      <div css={styles.layer}>
        <div
          css={styles.handle}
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
