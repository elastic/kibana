/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiIcon, EuiToolTip, mathWithUnits, useEuiTheme } from '@elastic/eui';
import type { EuiThemeComputed, IconType, UseEuiTheme } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { ICON_PADDING_PX } from '../model/marker_layout';
import type { MarkerBucket } from '../model/marker_layout';
import { formatClock } from '../model/time_format';
import {
  formatMarkerAriaLabel,
  formatMarkerTooltipRow,
  formatMarkerTooltipTitle,
  formatMoreMarkers,
} from '../translations';
import type { ReplayMarkerKind } from '../types';
import { LINE_TOP, hitArea } from './timeline.styles';

/** Identifies the offset a marker stands for, so pressing on it seeks there exactly. */
export const MARKER_OFFSET_ATTRIBUTE = 'data-offset-ms';

/** The offset of the marker a pointer event started on, if it started on one. */
export const markerOffsetOf = (target: EventTarget): number | undefined => {
  if (!(target instanceof Element)) {
    return undefined;
  }
  const value = target
    .closest(`[${MARKER_OFFSET_ATTRIBUTE}]`)
    ?.getAttribute(MARKER_OFFSET_ATTRIBUTE);
  return value === null || value === undefined ? undefined : Number(value);
};

/** A merged marker lists this many of its events in its popup; the rest are counted. */
const MAX_TOOLTIP_ROWS = 5;

/** The popup is at most this many base spacing units wide, so long labels wrap instead. */
const TOOLTIP_MAX_WIDTH_UNITS = 20;

const styles = {
  /** On the line, under it. */
  anchorBehind: css`
    position: absolute;
    top: ${LINE_TOP};
    transform: translate(-50%, -50%);
  `,
  /** Clear of the line, which grows while pointed at; the distance is set inline. */
  anchorApart: css`
    position: absolute;
    transform: translate(-50%, -50%);
  `,
  icon: css`
    display: flex;
    align-items: center;
    justify-content: center;
    padding: ${ICON_PADDING_PX}px;
  `,
  /** A square or a round dot; merged markers are told apart by colour, not size. */
  dot: (theme: UseEuiTheme) => css`
    display: block;
    aspect-ratio: 1;
    &[data-shape='dot'] {
      border-radius: 50%;
    }
    ${hitArea(theme)}
  `,
  tick: (theme: UseEuiTheme) => css`
    display: block;
    height: ${theme.euiTheme.size.s};
    ${hitArea(theme)}
  `,
  tooltip: ({ euiTheme }: UseEuiTheme) => css`
    max-inline-size: ${mathWithUnits(euiTheme.size.base, (size) => size * TOOLTIP_MAX_WIDTH_UNITS)};
    overflow-wrap: anywhere;
    p {
      margin: 0;
    }
  `,
};

const themeColor = (kind: ReplayMarkerKind, { colors }: EuiThemeComputed): string => {
  switch (kind) {
    case 'error':
      return colors.danger;
    case 'navigation':
      return colors.textPrimary;
    case 'click':
      return colors.textSubdued;
  }
};

const markerColor = (bucket: MarkerBucket, theme: EuiThemeComputed): string =>
  bucket.color ?? themeColor(bucket.kind, theme);

const markerLabel = (bucket: MarkerBucket): string => {
  const lead = bucket.markers.find(({ kind }) => kind === bucket.kind) ?? bucket.markers[0];
  return formatMarkerAriaLabel({
    kind: bucket.kind,
    label: lead.label,
    clock: formatClock(bucket.offsetMs),
    count: bucket.markers.length,
  });
};

/** The icon a bucket is drawn with, if it is drawn as one. */
export const iconOf = (bucket: MarkerBucket): IconType | undefined => bucket.icon;

interface TimelineMarkerProps {
  bucket: MarkerBucket;
  /** Epoch milliseconds of the first event; the popup lists its events relative to it. */
  startTimestamp: number;
  /** CSS `left` of the marker within the rail. */
  left: string;
}

/**
 * One marker on the timeline: an icon when it stands alone and carries one, otherwise a square, dot
 * or tick, with a popup that lists what it stands for.
 */
export const TimelineMarker = ({ bucket, startTimestamp, left }: TimelineMarkerProps) => {
  const { euiTheme } = useEuiTheme();
  const { anchorBehind, anchorApart, icon: iconStyles, dot, tick, tooltip } = useMemoCss(styles);
  const { placement, shape, offsetPx, sizePx } = bucket;
  const top = {
    behind: undefined,
    above: `calc(${LINE_TOP} - ${offsetPx}px)`,
    below: `calc(${LINE_TOP} + ${offsetPx}px)`,
  }[placement];
  const icon = iconOf(bucket);
  const color = markerColor(bucket, euiTheme);
  const shown = bucket.markers.slice(0, MAX_TOOLTIP_ROWS);

  const details = (
    <div css={tooltip} data-test-subj="sessionReplayMarkerDetails">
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

  const shared = {
    tabIndex: -1,
    'aria-label': markerLabel(bucket),
    [MARKER_OFFSET_ATTRIBUTE]: bucket.offsetMs,
    'data-test-subj': 'sessionReplayMarker',
    'data-marker-kind': bucket.kind,
  };

  return (
    <EuiToolTip
      position="top"
      title={formatMarkerTooltipTitle({
        kind: bucket.kind,
        clock: formatClock(bucket.offsetMs),
        count: bucket.markers.length,
      })}
      content={details}
      disableScreenReaderOutput
      anchorProps={{
        css: placement === 'behind' ? anchorBehind : anchorApart,
        style: { left, top },
      }}
    >
      {icon !== undefined ? (
        <span
          css={iconStyles}
          style={{ color }}
          data-merged={bucket.markers.length > 1}
          data-placement={placement}
          {...shared}
        >
          <EuiIcon
            type={icon}
            size="original"
            color="inherit"
            style={{ width: bucket.sizePx, height: bucket.sizePx }}
            aria-hidden
          />
        </span>
      ) : (
        <span
          css={shape === 'tick' ? tick : dot}
          style={{
            backgroundColor: color,
            width: sizePx,
          }}
          data-merged={bucket.markers.length > 1}
          data-shape={shape}
          data-placement={placement}
          {...shared}
        />
      )}
    </EuiToolTip>
  );
};
