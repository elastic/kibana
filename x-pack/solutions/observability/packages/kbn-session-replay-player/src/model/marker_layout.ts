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
  ReplayMarkerSize,
  ReplayMarkerStyles,
} from '../types';

/** Highest priority first, so an error is never hidden behind a click. */
const MARKER_PRIORITY: readonly ReplayMarkerKind[] = ['error', 'navigation', 'click'];

/** Markers this close to the recording's edges are clamped onto it; clock skew between sources. */
export const MARKER_CLAMP_TOLERANCE_MS = 1_000;
export const MIN_MARKER_SPACING_PX = 8;
/** Clear space left between two markers that sit next to each other. */
const MARKER_GAP_PX = 2;

export const DEFAULT_MARKER_PLACEMENT: ReplayMarkerPlacement = 'below';
/** Distance from the centre of the line to the centre of an icon marker above or below it. */
export const DEFAULT_ICON_PLACEMENT_OFFSET_PX = 12;
/** The same for markers without an icon, which sit closer. */
export const DEFAULT_PLACEMENT_OFFSET_PX = 8;

const TICK_WIDTHS_PX: Record<ReplayMarkerSize, number> = { xxs: 1, xs: 2, s: 4, m: 8, l: 12 };
const DOT_SIZES_PX: Record<ReplayMarkerSize, number> = { xxs: 4, xs: 6, s: 8, m: 12, l: 16 };

const ICON_SIZES_PX: Record<ReplayMarkerSize, number> = { xxs: 8, xs: 12, s: 16, m: 20, l: 24 };

/** Space around an icon, inside the target that is pointed at. */
export const ICON_PADDING_PX = 2;

/** The pixels an icon marker's glyph spans. */
export const iconSizePx = (size: ReplayMarkerSize | undefined): number =>
  ICON_SIZES_PX[size ?? 'xs'];

/** The pixels a marker without an icon spans across the seekbar: a tick's width, or a dot's size. */
export const markerSizePx = (
  shape: ReplayMarkerShape,
  size: ReplayMarkerSize | undefined
): number => (shape === 'tick' ? TICK_WIDTHS_PX[size ?? 'xxs'] : DOT_SIZES_PX[size ?? 'xxs']);
export const DEFAULT_MARKER_SHAPE: ReplayMarkerShape = 'square';

/** The lanes markers are laid out in, each as its own row of non-overlapping buckets. */
export const MARKER_PLACEMENTS: readonly ReplayMarkerPlacement[] = ['behind', 'above', 'below'];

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
  /** What the icon or shape spans across the seekbar, in pixels; see `markerSizePx`. */
  readonly sizePx: number;
  /** `sizePx` and the space around an icon: how far the marker reaches either side of its centre, doubled. */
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

/** Whether the markers of a kind divide the seekbar into segments. */
export const splitsLine = (styles: ReplayMarkerStyles | undefined, kind: ReplayMarkerKind) =>
  styles?.[kind]?.splitsLine === true;

export const placementOf = (
  styles: ReplayMarkerStyles | undefined,
  kind: ReplayMarkerKind
): ReplayMarkerPlacement => styles?.[kind]?.placement ?? DEFAULT_MARKER_PLACEMENT;

const lastOf = <T>(items: readonly T[] | undefined): T | undefined =>
  items && items.length > 0 ? items[items.length - 1] : undefined;

/**
 * The colour of a marker: its own, else the next of its kind's palette (each kind counts its own
 * markers, in time order), else the kind's solid colour.
 */
const colorOf = (
  marker: ReplayMarker,
  style: ReplayMarkerKindStyle | undefined,
  indexOfKind: number
): string | undefined =>
  marker.color ??
  (style?.palette && style.palette.length > 0
    ? style.palette[indexOfKind % style.palette.length]
    : undefined) ??
  style?.color;

/** The colour of markers merged into one: the kind's cluster colour, else its palette's last. */
const clusterColorOf = (style: ReplayMarkerKindStyle | undefined): string | undefined =>
  style?.clusterColor ?? lastOf(style?.palette) ?? style?.color;

const priorityOf = (kind: ReplayMarkerKind): number => MARKER_PRIORITY.indexOf(kind);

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
    const isCluster = group.length > 1;
    // A merged bucket keeps an icon only where its kind has a style, so unstyled markers merge
    // into a tick.
    const icon = isCluster
      ? style && (style.clusterIcon ?? style.icon ?? lead.marker.icon)
      : lead.marker.icon ?? style?.icon;
    const sizePx =
      icon === undefined
        ? markerSizePx(style?.shape ?? DEFAULT_MARKER_SHAPE, style?.size)
        : iconSizePx(style?.size);
    return {
      id: `bucket-${group[0].marker.id}`,
      offsetMs: group[0].offsetMs,
      positionPx: (group[0].offsetMs / durationMs) * widthPx,
      kind,
      markers: groupMarkers,
      color: isCluster ? clusterColorOf(style) : lead.color,
      icon,
      placement: placementOf(styles, kind),
      offsetPx: Math.max(
        style?.placementOffsetPx ??
          (icon === undefined ? DEFAULT_PLACEMENT_OFFSET_PX : DEFAULT_ICON_PLACEMENT_OFFSET_PX),
        0
      ),
      shape: style?.shape ?? DEFAULT_MARKER_SHAPE,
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
          ? iconSizePx(style?.size) + 2 * ICON_PADDING_PX
          : markerSizePx(style?.shape ?? DEFAULT_MARKER_SHAPE, style?.size) + MARKER_GAP_PX
      );
    }, MIN_MARKER_SPACING_PX);
    return layoutMarkers(inLane, { ...options, minSpacingPx: widest });
  });
