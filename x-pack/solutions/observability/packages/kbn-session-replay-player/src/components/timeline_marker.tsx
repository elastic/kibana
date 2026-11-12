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
import type { MarkerBucket } from '../model/marker_layout';
import { formatClock } from '../model/time_format';
import {
  formatMarkerAriaLabel,
  formatMarkerTooltipRow,
  formatMarkerTooltipTitle,
  formatMoreMarkers,
} from '../translations';
import type { ReplayMarkerKind } from '../types';

/** Identifies the offset a marker stands for, so pressing on it seeks there exactly. */
export const MARKER_OFFSET_ATTRIBUTE = 'data-offset-ms';

/** A merged marker lists this many of its events in its popup; the rest are counted. */
const MAX_TOOLTIP_ROWS = 5;

/** The popup is at most this many base spacing units wide, so long labels wrap instead. */
const TOOLTIP_MAX_WIDTH_UNITS = 20;

const styles = {
  anchor: css`
    position: absolute;
    top: 50%;
    transform: translate(-50%, -50%);
  `,
  icon: ({ euiTheme }: UseEuiTheme) => css`
    display: flex;
    align-items: center;
    justify-content: center;
    padding: ${euiTheme.size.xxs};
  `,
  tick: ({ euiTheme }: UseEuiTheme) => css`
    display: block;
    width: ${euiTheme.border.width.thin};
    height: ${euiTheme.size.s};
    &[data-merged='true'] {
      width: ${euiTheme.border.width.thick};
    }
    /* A wider invisible area eases pointing without making the tick look heavier. */
    &::after {
      content: '';
      position: absolute;
      inset: -${euiTheme.size.xs};
    }
  `,
  tooltip: ({ euiTheme }: UseEuiTheme) => css`
    max-inline-size: ${mathWithUnits(euiTheme.size.base, (size) => size * TOOLTIP_MAX_WIDTH_UNITS)};
    overflow-wrap: anywhere;
    p {
      margin: 0;
    }
  `,
};

const markerColor = (kind: ReplayMarkerKind, { colors }: EuiThemeComputed): string => {
  switch (kind) {
    case 'error':
      return colors.danger;
    case 'navigation':
      return colors.textPrimary;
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

/** The icon a bucket is drawn with: only a marker that stands alone and carries one. */
export const iconOf = (bucket: MarkerBucket): IconType | undefined =>
  bucket.markers.length === 1 ? bucket.markers[0].icon : undefined;

interface TimelineMarkerProps {
  bucket: MarkerBucket;
  /** Epoch milliseconds of the first event; the popup lists its events relative to it. */
  startTimestamp: number;
  /** CSS `left` of the marker within the rail. */
  left: string;
}

/**
 * One marker on the timeline: a tick, or an icon when it stands alone and carries one, with a popup
 * that lists what it stands for.
 */
export const TimelineMarker = ({ bucket, startTimestamp, left }: TimelineMarkerProps) => {
  const { euiTheme } = useEuiTheme();
  const { anchor, icon: iconStyles, tick, tooltip } = useMemoCss(styles);
  const icon = iconOf(bucket);
  const color = markerColor(bucket.kind, euiTheme);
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
      anchorProps={{ css: anchor, style: { left } }}
    >
      {icon !== undefined ? (
        <span css={iconStyles} style={{ color }} data-merged="false" {...shared}>
          <EuiIcon type={icon} size="s" color="inherit" aria-hidden />
        </span>
      ) : (
        <span
          css={tick}
          style={{ backgroundColor: color }}
          data-merged={bucket.markers.length > 1}
          {...shared}
        />
      )}
    </EuiToolTip>
  );
};
