/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { useEuiTheme } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { useBoolean } from '@kbn/react-hooks';
import { idleRangeAt } from '../model/idle_ranges';
import type { IdleRange } from '../model/idle_ranges';
import { layoutMarkers } from '../model/marker_layout';
import type { MarkerBucket } from '../model/marker_layout';
import { formatClock } from '../model/time_format';
import { TIMELINE_LABEL, formatPositionText } from '../translations';
import type { ReplayMarker } from '../types';
import { MARKER_OFFSET_ATTRIBUTE, TimelineMarker, iconOf } from './timeline_marker';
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
  /** Stretches without user activity, painted on the line until the playhead passes them. */
  idleRanges?: readonly IdleRange[];
  onSeek: (offsetMs: number) => void;
}

/** Inactive stretches narrower than this on screen are not painted; they would be invisible. */
const MIN_IDLE_RANGE_WIDTH_PX = 1;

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
    <div css={styles.wrapper} data-test-subj="sessionReplayTimeline">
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
            <div css={styles.progress} style={{ width: `${progress * 100}%` }} />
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
