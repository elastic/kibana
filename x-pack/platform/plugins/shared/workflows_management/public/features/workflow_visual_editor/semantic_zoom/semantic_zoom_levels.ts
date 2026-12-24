/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SemanticLevel } from './apply_semantic_clusters';

/** The font size of a card's title at zoom 1, in CSS pixels. */
const CARD_TITLE_FONT_PX = 12;
/** A title smaller than this on screen is too small to read. */
const MIN_READABLE_TITLE_PX = 9;
/** The zoom below which cards, whatever they stand for, are too small to read. */
const READABLE_ZOOM = MIN_READABLE_TITLE_PX / CARD_TITLE_FONT_PX;
/** A level is entered below its zoom less this share, and left above it plus this share. */
const HYSTERESIS = 0.1;
/** The zoom a level is shown at right after it is entered: cards at their natural size. */
const ENTRY_ZOOM = 1;

/**
 * How much each fold raises the zoom. A level is entered just under the zoom where the cards
 * of the level before it become unreadable, and is shown from then at `ENTRY_ZOOM`.
 */
const FOLD_RATIO = ENTRY_ZOOM / (READABLE_ZOOM * (1 - HYSTERESIS));

/** The zoom, taken out of the level's scale, below which each level starts. */
const LEVEL_ZOOMS: Readonly<Record<1 | 2, number>> = {
  1: READABLE_ZOOM,
  2: READABLE_ZOOM / FOLD_RATIO,
};

/**
 * How much larger than the unfolded graph each level is shown. The viewport's zoom is the
 * level's zoom times this scale, in both directions, and the level is decided from the zoom
 * with the scale taken out. So a fold or an unfold changes the layout and the zoom together,
 * and the cards keep about the same size on screen.
 */
export const LEVEL_ZOOM_SCALE: Readonly<Record<SemanticLevel, number>> = {
  0: 1,
  1: FOLD_RATIO,
  2: FOLD_RATIO ** 2,
};

/** Workflows with fewer steps than this already fit, so they are never folded. */
export const MIN_STEPS_TO_FOLD = 30;

/**
 * The level for a zoom, given the current one. A level the graph is already at is kept until
 * the zoom passes its boundary by 10%, and entered only once it is 10% past, so a zoom that
 * rests on a boundary does not flip the graph back and forth.
 */
export const getSemanticLevel = (current: SemanticLevel, zoom: number): SemanticLevel => {
  for (const target of [2, 1] as const) {
    const limit = LEVEL_ZOOMS[target] * (target <= current ? 1 + HYSTERESIS : 1 - HYSTERESIS);
    if (zoom < limit) return target;
  }
  return 0;
};
