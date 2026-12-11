/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType } from '@elastic/eui';
import type {
  ReplayMarker,
  ReplayMarkerKind,
  ReplayMarkerKindStyle,
  ReplayMarkerPlacement,
  ReplayMarkerShape,
  ReplayMarkerStyles,
} from '../types';
import {
  ICON_PADDING_PX,
  MARKER_PLACEMENTS,
  clusterColorOf,
  colorOf,
  iconSizePx,
  placementOffsetPxOf,
  placementOf,
  shapeOf,
  shapeSizePx,
} from './marker_style';

/** Highest priority first, so an error is never hidden behind a click. */
const MARKER_PRIORITY: readonly ReplayMarkerKind[] = ['error', 'annotation', 'navigation', 'click'];

/** Markers this close to the recording's edges are clamped onto it; clock skew between sources. */
export const MARKER_CLAMP_TOLERANCE_MS = 1_000;
const MIN_MARKER_SPACING_PX = 8;
/** Clear space left between two markers that sit next to each other. */
const MARKER_GAP_PX = 2;

export interface MarkerBucket {
  readonly id: string;
  /** Offset of the earliest marker in the bucket, the target when the bucket is activated. */
  readonly offsetMs: number;
  readonly positionPx: number;
  /** The highest-priority kind among the bucket's markers. */
  readonly kind: ReplayMarkerKind;
  readonly markers: readonly ReplayMarker[];
  /** From the marker styles; absent where the theme's colour for the kind applies. */
  readonly color?: string;
  /** What the bucket is drawn as instead of its shape, if anything. */
  readonly icon?: IconType;
  readonly placement: ReplayMarkerPlacement;
  /** Distance from the centre of the line, for markers above or below it. */
  readonly offsetPx: number;
  readonly shape: ReplayMarkerShape;
  /** What the icon or shape spans across the seekbar, in pixels. */
  readonly sizePx: number;
  /** `sizePx` plus the space around an icon: the marker reaches half of it to either side. */
  readonly extentPx: number;
}

export interface PositionedMarker {
  readonly marker: ReplayMarker;
  readonly offsetMs: number;
  /** From the marker styles; absent where the theme's colour for the kind applies. */
  readonly color?: string;
}

interface PositioningOptions {
  startTimestamp: number;
  endTimestamp: number;
  toleranceMs?: number;
  styles?: ReplayMarkerStyles;
}

const priorityOf = (kind: ReplayMarkerKind): number => MARKER_PRIORITY.indexOf(kind);

/**
 * The markers most severe first, those of one kind in the order they were given (time order).
 * The sort is stable, so a list that is already in time order stays that way within a kind.
 */
export const bySeverity = (markers: readonly ReplayMarker[]): ReplayMarker[] =>
  [...markers].sort((a, b) => priorityOf(a.kind) - priorityOf(b.kind));

const highestPriorityKind = (markers: readonly ReplayMarker[]): ReplayMarkerKind =>
  markers.reduce<ReplayMarkerKind>(
    (best, { kind }) => (priorityOf(kind) < priorityOf(best) ? kind : best),
    markers[0].kind
  );

/**
 * The markers inside the recording, in time order, with their offsets and colours. Markers just
 * outside it are clamped onto it.
 */
export const positionMarkers = (
  markers: readonly ReplayMarker[],
  {
    startTimestamp,
    endTimestamp,
    toleranceMs = MARKER_CLAMP_TOLERANCE_MS,
    styles,
  }: PositioningOptions
): PositionedMarker[] => {
  const durationMs = endTimestamp - startTimestamp;
  const inside: Array<Omit<PositionedMarker, 'color'>> = [];
  for (const marker of markers) {
    const rawOffsetMs = marker.timestamp - startTimestamp;
    if (rawOffsetMs < -toleranceMs || rawOffsetMs > durationMs + toleranceMs) {
      continue;
    }
    inside.push({ marker, offsetMs: Math.min(Math.max(rawOffsetMs, 0), durationMs) });
  }
  inside.sort((a, b) => a.offsetMs - b.offsetMs || a.marker.id.localeCompare(b.marker.id));

  const countsByKind = new Map<ReplayMarkerKind, number>();
  return inside.map((entry) => {
    const { kind } = entry.marker;
    const indexOfKind = countsByKind.get(kind) ?? 0;
    countsByKind.set(kind, indexOfKind + 1);
    return { ...entry, color: colorOf(entry.marker, styles?.[kind], indexOfKind) };
  });
};

/**
 * Places markers on the timeline and groups those that would sit closer than `minSpacingPx` into
 * one bucket, so a dense recording stays readable without dropping any marker.
 */
export const layoutMarkers = (
  markers: readonly ReplayMarker[],
  {
    startTimestamp,
    endTimestamp,
    widthPx,
    minSpacingPx = MIN_MARKER_SPACING_PX,
    toleranceMs,
    styles,
  }: PositioningOptions & {
    widthPx: number;
    minSpacingPx?: number;
  }
): MarkerBucket[] => {
  const durationMs = endTimestamp - startTimestamp;
  if (!(durationMs > 0) || !(widthPx > 0)) {
    return [];
  }

  const positioned = positionMarkers(markers, {
    startTimestamp,
    endTimestamp,
    toleranceMs,
    styles,
  });

  const groups: PositionedMarker[][] = [];
  let groupStartPx = Number.NEGATIVE_INFINITY;
  for (const entry of positioned) {
    const positionPx = (entry.offsetMs / durationMs) * widthPx;
    const currentGroup = groups[groups.length - 1];
    if (currentGroup && positionPx - groupStartPx < minSpacingPx) {
      currentGroup.push(entry);
    } else {
      groups.push([entry]);
      groupStartPx = positionPx;
    }
  }

  return groups.map((group) => {
    const groupMarkers = group.map(({ marker }) => marker);
    const kind = highestPriorityKind(groupMarkers);
    const style = styles?.[kind];
    const lead = group.find(({ marker }) => marker.kind === kind) ?? group[0];
    // Only markers of the winning kind make a cluster: a page that happens to sit next to a click
    // is still that page, in its own colour and icon.
    const isCluster = groupMarkers.filter((marker) => marker.kind === kind).length > 1;
    // Markers merged into one keep an icon only where their kind has a style, so unstyled markers
    // merge into a shape.
    const icon = isCluster
      ? style && (style.clusterIcon ?? style.icon ?? lead.marker.icon)
      : group.length > 1
        ? style && (lead.marker.icon ?? style.icon)
        : (lead.marker.icon ?? style?.icon);
    const sizePx = icon === undefined ? shapeSizePx(style) : iconSizePx(style);
    return {
      id: `bucket-${group[0].marker.id}`,
      offsetMs: group[0].offsetMs,
      positionPx: (group[0].offsetMs / durationMs) * widthPx,
      kind,
      markers: groupMarkers,
      color: isCluster ? clusterColorOf(style) : lead.color,
      icon,
      placement: placementOf(styles, kind),
      offsetPx: placementOffsetPxOf(style, icon !== undefined),
      shape: shapeOf(style),
      sizePx,
      extentPx: icon === undefined ? sizePx : sizePx + 2 * ICON_PADDING_PX,
    };
  });
};

/** Whether a marker is drawn as an icon when it stands alone. */
const carriesIcon = (marker: ReplayMarker, style: ReplayMarkerKindStyle | undefined): boolean =>
  (marker.icon ?? style?.icon) !== undefined;

/**
 * Lays the markers out lane by lane, so markers that share a placement never overlap while
 * markers in different lanes are independent. Markers merge when closer than the widest marker of
 * the lane, which is an icon where the lane holds one.
 */
export const layoutMarkerLanes = (
  markers: readonly ReplayMarker[],
  options: Omit<Parameters<typeof layoutMarkers>[1], 'minSpacingPx'>
): MarkerBucket[] =>
  MARKER_PLACEMENTS.flatMap((placement) => {
    const inLane = markers.filter(({ kind }) => placementOf(options.styles, kind) === placement);
    const widest = inLane.reduce((width, marker) => {
      const style = options.styles?.[marker.kind];
      return Math.max(
        width,
        carriesIcon(marker, style)
          ? iconSizePx(style) + 2 * ICON_PADDING_PX
          : shapeSizePx(style) + MARKER_GAP_PX
      );
    }, MIN_MARKER_SPACING_PX);
    return layoutMarkers(inLane, { ...options, minSpacingPx: widest });
  });

/**
 * How far the markers of a lane reach from the centre of the line, or undefined where the lane is
 * empty. The bar makes room for it.
 */
export const laneReachPx = (
  buckets: readonly MarkerBucket[],
  placement: ReplayMarkerPlacement
): number | undefined => {
  const lane = buckets.filter((bucket) => bucket.placement === placement);
  return lane.length > 0
    ? Math.max(...lane.map(({ offsetPx, extentPx }) => offsetPx + extentPx / 2))
    : undefined;
};

/**
 * Whether the bucket is an icon drawn on the line at its very start. The seekbar leaves room
 * before the line for it, so the icon sits beside the line and clear of the handle.
 */
export const isIconAtStart = ({ placement, icon, positionPx }: MarkerBucket): boolean =>
  placement === 'behind' && icon !== undefined && positionPx < 1;
