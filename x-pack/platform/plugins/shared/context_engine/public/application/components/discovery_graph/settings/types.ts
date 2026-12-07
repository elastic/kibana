/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LevelId } from '../graph/levels';

export const NODE_SHAPE_IDS = [
  'circle',
  'roundedSquare',
  'square',
  'diamond',
  'triangle',
  'pentagon',
  'hexagon',
  'octagon',
  'star',
  'blob',
] as const;
export type NodeShapeId = (typeof NODE_SHAPE_IDS)[number];

/** Where the label of a group or type circle sits relative to its shape. */
export const CIRCLE_LABEL_POSITIONS = ['inside', 'above', 'below'] as const;
export type CircleLabelPosition = (typeof CIRCLE_LABEL_POSITIONS)[number];

/** How a type's pack weight derives from its KI count. */
export const TYPE_SIZE_SCALE_IDS = ['sqrt', 'linear', 'log', 'equal'] as const;
export type TypeSizeScaleId = (typeof TYPE_SIZE_SCALE_IDS)[number];

export const COLOR_MODE_OVERRIDES = ['auto', 'light', 'dark'] as const;
export type ColorModeOverride = (typeof COLOR_MODE_OVERRIDES)[number];

/** Keys of `euiTheme.font.weight`. */
export const LABEL_FONT_WEIGHTS = ['regular', 'medium', 'semiBold', 'bold'] as const;
export type LabelFontWeight = (typeof LABEL_FONT_WEIGHTS)[number];

export const COLOR_PRESET_IDS = ['eui', 'categorical', 'colorBlindSafe'] as const;
export type ColorPresetId = (typeof COLOR_PRESET_IDS)[number];

export interface LayoutSettings {
  /** Gap between packed groups and types, in world units. */
  packPadding: number;
  typeSizeScale: TypeSizeScaleId;
  /** Gap between packed KIs inside a type, in world units. */
  kiPackPadding: number;
  /**
   * 0 gives every KI an equal slot, which packs into a rigid grid. 1 gives slots random sizes, so
   * dots end up unevenly spaced. Pack weight is `1 + kiSizeVariation * MAX_SPREAD * (hash - 0.5)`.
   */
  kiSizeVariation: number;
  /** 0 keeps each KI dot at the center of its slot, 1 lets it sit anywhere inside the slot. */
  kiPositionJitter: number;
}

export interface GeometrySettings {
  /** Largest KI slot radius as a fraction of its type's radius. Also the width of KI labels. */
  kiMaxRadiusRatio: number;
  /** Diameter of a KI dot as a fraction of its slot. */
  kiDotSizeRatio: number;
  /** Outline width in screen pixels per level, independent of zoom. */
  borderWidths: Record<LevelId, number>;
  /** Shape drawn for each level. Layout stays circle packing; shapes are inscribed in the circle. */
  shapes: Record<LevelId, NodeShapeId>;
  /** Number of bumps around a `blob` outline (3..16). */
  blobLobes: number;
  /** Depth of the bumps. 0 draws a plain circle, 1 a very wobbly outline. */
  blobIrregularity: number;
  /** 0 spaces bumps evenly around the outline, 1 lets their angles drift so they look uneven. */
  blobAngleJitter: number;
  /** Amplitude of small extra waves along the edge between bumps. 0 is none. */
  blobRipples: number;
  /** Curve tension. 0 is a straight-edged polygon, 1 a standard smooth curve, 1.5 very loose. */
  blobSmoothness: number;
  /** Whole number mixed into every blob's seed; change it to reshuffle all blobs. */
  blobSeed: number;
}

export type BlobSettings = Pick<
  GeometrySettings,
  | 'blobLobes'
  | 'blobIrregularity'
  | 'blobAngleJitter'
  | 'blobRipples'
  | 'blobSmoothness'
  | 'blobSeed'
>;

/** A `undefined` color falls back to the EUI theme default (see `use_resolved_graph_colors`). */
export interface ColorPalette {
  groupFacts: string | undefined;
  groupEntities: string | undefined;
  /** `undefined` inherits the color of the type's group. */
  type: string | undefined;
  ki: string | undefined;
  /** `undefined` uses the node's own color. */
  border: string | undefined;
  label: string | undefined;
  canvasBackground: string | undefined;
  canvasPattern: string | undefined;
}

export interface ColorSettings {
  /** Which palette (and React Flow color mode) the graph uses. `auto` follows the Kibana theme. */
  mode: ColorModeOverride;
  light: ColorPalette;
  dark: ColorPalette;
  /** Fill alpha of group and type shapes. */
  fillOpacity: number;
  hoverFillOpacity: number;
}

export interface LabelSettings {
  /** Applies to group and type circles. KI labels always sit below their dot. */
  circleLabelPosition: CircleLabelPosition;
  /** Font size as a fraction of the node radius. */
  fontSizeRatio: number;
  /** Max label width as a fraction of the node radius. */
  widthRatio: number;
  /** Smallest on-screen font size in px before a label hides. `undefined` uses EUI `xxxs`. */
  minScreenFontPx: number | undefined;
  fontWeight: LabelFontWeight;
  showCount: boolean;
  showKiLabels: boolean;
}

export interface DebugSettings {
  /** Outline of every packed circle. */
  outlines: boolean;
  /** Border of the square world the layout lives in. */
  worldBounds: boolean;
  /** Node id and radius next to each node. */
  nodeInfo: boolean;
  /** FPS, zoom and node count readout. */
  stats: boolean;
}

export interface DiscoveryGraphSettings {
  layout: LayoutSettings;
  geometry: GeometrySettings;
  colors: ColorSettings;
  labels: LabelSettings;
  debug: DebugSettings;
}
