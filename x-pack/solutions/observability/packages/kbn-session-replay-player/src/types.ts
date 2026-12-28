/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import type { EuiPanelProps, IconType } from '@elastic/eui';
import type { eventWithTime } from '@rrweb/types';
import type { VideoReplayEvent } from './model/video_events';

/** A single rrweb event as recorded in the browser. */
export type ReplayEvent = eventWithTime;

/** Opaque position in a recording's event stream; produced and interpreted only by the host. */
export type ReplayCursor = string;

export interface ReplayEventsRequest {
  /** Absent for the first page. */
  readonly cursor?: ReplayCursor;
  readonly signal: AbortSignal;
}

export interface ReplayEventsPage {
  /** Events in recording order; pages must not overlap. */
  readonly events: readonly ReplayEvent[];
  /** Absent when the recording has no further events. */
  readonly nextCursor?: ReplayCursor;
}

export type ReplayEventsLoader = (request: ReplayEventsRequest) => Promise<ReplayEventsPage>;

export type ReplayUnavailableReason = 'noRecording' | 'sampledOut' | 'pastRetention';

/**
 * Approximate bounds of the recording, known to the host before any event has loaded. The player
 * reconciles them with the timestamps of the events it receives.
 */
export interface ReplayRecordingMeta {
  /** Epoch milliseconds of the first replay event. */
  readonly startTimestamp: number;
  /** Epoch milliseconds of the last replay event. */
  readonly endTimestamp: number;
  readonly eventCount?: number;
}

export type ReplayRecording =
  | {
      readonly status: 'available';
      readonly loadEvents: ReplayEventsLoader;
      readonly meta?: ReplayRecordingMeta;
    }
  | {
      readonly status: 'unavailable';
      readonly reason: ReplayUnavailableReason;
      /** Optional host action, for example a link back to the session. */
      readonly action?: ReactNode;
    };

export type ReplayMarkerKind = 'navigation' | 'error' | 'click';

export interface ReplayMarker {
  readonly id: string;
  readonly kind: ReplayMarkerKind;
  /** Epoch milliseconds on the recording browser's clock, the same clock as `ReplayEvent.timestamp`. */
  readonly timestamp: number;
  readonly label: string;
  /**
   * Draws the marker as this icon instead of its shape when it stands alone.
   */
  readonly icon?: IconType;
  /** Draws this marker, and the line segment it starts, in this colour instead of its kind's. */
  readonly color?: string;
}

export type ReplayMarkerPlacement = 'behind' | 'above' | 'below';

/** A small square, a small round dot, or a thin line across the seekbar. */
export type ReplayMarkerShape = 'square' | 'dot' | 'tick';

/**
 * How big a marker is. A tick is that many pixels wide (`xxs` 1, `xs` 2, `s` 4, `m` 8, `l` 12); a
 * square or a dot is that many pixels across (`xxs` 4, `xs` 6, `s` 8, `m` 12, `l` 16); an icon is
 * that many pixels tall and wide (`xxs` 8, `xs` 12, `s` 16, `m` 20, `l` 24).
 */
export type ReplayMarkerSize = 'xxs' | 'xs' | 's' | 'm' | 'l';

/**
 * How the markers of one kind look. Everything is optional; a kind without a style keeps the
 * defaults.
 */
export interface ReplayMarkerKindStyle {
  /**
   * Where the kind's markers sit relative to the seekbar: `'below'` or `'above'` it, or `'behind'`
   * it, centred on the line and drawn under it; an icon `'behind'` the line at the very start of
   * the recording leaves room before the line, so it sits beside it. Defaults to `'below'`.
   */
  readonly placement?: ReplayMarkerPlacement;
  /**
   * Distance in pixels between the centre of the seekbar and the centre of the kind's markers,
   * for `'above'` and `'below'`; markers `'behind'` the line have none. Defaults to 12 for icons and 8 for the other shapes.
   */
  readonly placementOffsetPx?: number;
  /**
   * What the kind's markers that carry no icon look like.
   * Defaults to `'square'`.
   */
  readonly shape?: ReplayMarkerShape;
  /** The size of the kind's markers. Defaults to `'xs'` for icons and `'xxs'` for the other shapes. */
  readonly size?: ReplayMarkerSize;
  /**
   * Makes each marker of this kind start a new segment of the seekbar, painted in the marker's
   * colour until the next one.
   */
  readonly splitsLine?: boolean;
  /** Pixels cut from each side of a break between segments. Defaults to 1. */
  readonly breakOffsetPx?: number;
  /** A solid colour for every marker of the kind. */
  readonly color?: string;
  /** Colours handed out to the kind's markers in time order, repeating when they run out. */
  readonly palette?: readonly string[];
  /** The icon of the kind's markers that carry none. */
  readonly icon?: IconType;
  /** The icon of several markers merged into one. Defaults to the icon the markers have. */
  readonly clusterIcon?: IconType;
  /** The colour of merged markers. Defaults to the last colour of the palette. */
  readonly clusterColor?: string;
}

export type ReplayMarkerStyles = Partial<Record<ReplayMarkerKind, ReplayMarkerKindStyle>>;

/** Why a position was reported. */
export type ReplayTimeUpdateReason = 'playing' | 'paused' | 'seeked' | 'ended';

export interface SessionReplayPlayerProps {
  /** Identity of the recording; changing it resets the player. */
  readonly sessionId: string;
  readonly recording: ReplayRecording;
  readonly markers?: readonly ReplayMarker[];
  /**
   * Per kind of marker: its colours and icons, and whether it divides the seekbar into segments.
   * The colour of a marker is its own `color`, else the next of its kind's `palette`, else the
   * kind's `color`, else the theme's.
   */
  readonly markerStyles?: ReplayMarkerStyles;
  /**
   * Origins from which recorded content may load images. Every other remote URL in the recording
   * is neutralised. Supply origins from trusted configuration, not from recorded data.
   */
  readonly allowedRemoteOrigins?: readonly string[];
  readonly initialOffsetMs?: number;
  /** How far the back button jumps, in milliseconds. Defaults to five seconds. */
  readonly rewindMs?: number;
  /**
   * Host content shown in the controls after the clock, for example a button that copies a link to
   * the current moment. The player knows nothing about it.
   */
  readonly actions?: ReactNode;
  /**
   * The element that goes fullscreen, for a host that wraps the player in its own chrome. Defaults
   * to the player itself. The fullscreen button is left out where the browser cannot do it.
   */
  readonly fullscreenTarget?: HTMLElement | null;
  /**
   * Draws the theme's thin border around the player. Named and typed after `EuiPanel` so a host
   * configures the player like any panel, but off by default: a host that already frames the player,
   * for example in a flyout body, gets no second border.
   */
  readonly hasBorder?: boolean;
  /**
   * Corner radius of the player and of the notice above the recording, as `EuiPanel` offers it.
   * Defaults to `'none'`.
   */
  readonly borderRadius?: NonNullable<EuiPanelProps['borderRadius']>;
  /**
   * Plays and pauses when the viewer clicks the recording, and shows a translucent play or pause
   * icon over it for one second. Playback started from the controls or the handle shows no icon.
   * Defaults to `true`.
   */
  readonly togglePlaybackOnClick?: boolean;
  /** Throttled while playing; reported once for every pause, seek and end. */
  readonly onTimeUpdate?: (offsetMs: number, reason: ReplayTimeUpdateReason) => void;
  readonly 'data-test-subj'?: string;
}

/** What a thumbnail is drawn from; produced by `extractThumbnailSnapshot`. */
export type ReplayThumbnailSnapshot =
  | {
      readonly viewport: { readonly width: number; readonly height: number };
      /** The first full snapshot of an rrweb recording. */
      readonly fullSnapshot: ReplayEvent;
      readonly videoEvent?: undefined;
    }
  | {
      readonly viewport: { readonly width: number; readonly height: number };
      /** The first video segment of a mobile B2 MP4/H.264 recording. */
      readonly videoEvent: VideoReplayEvent;
      readonly fullSnapshot?: undefined;
    };

export interface SessionReplayThumbnailProps {
  /** Absent while the host has not loaded it, or when the recording has none; a placeholder shows. */
  readonly snapshot?: ReplayThumbnailSnapshot;
  readonly width?: number;
  readonly height?: number;
  /** Origins from which the recorded page may load images; see `SessionReplayPlayerProps`. */
  readonly allowedRemoteOrigins?: readonly string[];
  readonly 'aria-label'?: string;
  readonly 'data-test-subj'?: string;
}

export interface SessionReplayPlayerHandle {
  seek: (offsetMs: number) => void;
  play: () => void;
  pause: () => void;
  getCurrentOffsetMs: () => number;
}
