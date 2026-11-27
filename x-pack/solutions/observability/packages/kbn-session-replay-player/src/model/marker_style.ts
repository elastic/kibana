/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ReplayMarker,
  ReplayMarkerKind,
  ReplayMarkerKindStyle,
  ReplayMarkerPlacement,
  ReplayMarkerShape,
  ReplayMarkerSize,
  ReplayMarkerStyles,
} from '../types';

/**
 * What the styles of a kind mean: the defaults, and how a marker's placement, size, colour and
 * break come out of them. Where markers end up on the timeline is `marker_layout`.
 */

const DEFAULT_PLACEMENT: ReplayMarkerPlacement = 'below';
const DEFAULT_SHAPE: ReplayMarkerShape = 'square';
const DEFAULT_ICON_SIZE: ReplayMarkerSize = 'xs';
const DEFAULT_SHAPE_SIZE: ReplayMarkerSize = 'xxs';

/** Distance from the centre of the line to the centre of an icon marker above or below it. */
const DEFAULT_ICON_PLACEMENT_OFFSET_PX = 12;
/** The same for markers without an icon, which sit closer. */
const DEFAULT_SHAPE_PLACEMENT_OFFSET_PX = 8;

/** Pixels cut from each side of a break between segments. */
const DEFAULT_BREAK_OFFSET_PX = 1;

const TICK_WIDTHS_PX: Record<ReplayMarkerSize, number> = { xxs: 1, xs: 2, s: 4, m: 8, l: 12 };
const DOT_SIZES_PX: Record<ReplayMarkerSize, number> = { xxs: 4, xs: 6, s: 8, m: 12, l: 16 };
const ICON_SIZES_PX: Record<ReplayMarkerSize, number> = { xxs: 8, xs: 12, s: 16, m: 20, l: 24 };

/** Space around an icon, inside the target that is pointed at. */
export const ICON_PADDING_PX = 2;

/** The lanes markers are laid out in, one row each. */
export const MARKER_PLACEMENTS: readonly ReplayMarkerPlacement[] = ['behind', 'above', 'below'];

/** Whether the markers of a kind divide the seekbar into segments. */
export const splitsLine = (styles: ReplayMarkerStyles | undefined, kind: ReplayMarkerKind) =>
  styles?.[kind]?.splitsLine === true;

export const placementOf = (
  styles: ReplayMarkerStyles | undefined,
  kind: ReplayMarkerKind
): ReplayMarkerPlacement => styles?.[kind]?.placement ?? DEFAULT_PLACEMENT;

export const shapeOf = (style: ReplayMarkerKindStyle | undefined): ReplayMarkerShape =>
  style?.shape ?? DEFAULT_SHAPE;

/** Pixels cut from each side of the break a marker of the kind makes in the seekbar. */
export const breakOffsetPxOf = (
  styles: ReplayMarkerStyles | undefined,
  kind: ReplayMarkerKind
): number => Math.max(styles?.[kind]?.breakOffsetPx ?? DEFAULT_BREAK_OFFSET_PX, 0);

/** The pixels an icon's glyph spans. */
export const iconSizePx = (style: ReplayMarkerKindStyle | undefined): number =>
  ICON_SIZES_PX[style?.size ?? DEFAULT_ICON_SIZE];

/** The pixels a marker without an icon spans across the seekbar: a tick's width, or a dot's size. */
export const shapeSizePx = (style: ReplayMarkerKindStyle | undefined): number =>
  (shapeOf(style) === 'tick' ? TICK_WIDTHS_PX : DOT_SIZES_PX)[style?.size ?? DEFAULT_SHAPE_SIZE];

/** Distance from the centre of the line to the centre of a marker above or below it. */
export const placementOffsetPxOf = (
  style: ReplayMarkerKindStyle | undefined,
  hasIcon: boolean
): number =>
  Math.max(
    style?.placementOffsetPx ??
      (hasIcon ? DEFAULT_ICON_PLACEMENT_OFFSET_PX : DEFAULT_SHAPE_PLACEMENT_OFFSET_PX),
    0
  );

const lastOf = <T>(items: readonly T[] | undefined): T | undefined =>
  items && items.length > 0 ? items[items.length - 1] : undefined;

/**
 * The colour of a marker: its own, else the next of its kind's palette (each kind counts its own
 * markers, in time order), else the kind's solid colour.
 */
export const colorOf = (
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
export const clusterColorOf = (style: ReplayMarkerKindStyle | undefined): string | undefined =>
  style?.clusterColor ?? lastOf(style?.palette) ?? style?.color;
