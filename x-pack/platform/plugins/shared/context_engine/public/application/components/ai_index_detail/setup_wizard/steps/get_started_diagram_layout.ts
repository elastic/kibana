/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * The diagram's layout, without React Flow, so the step can size the diagram's placeholder before
 * the diagram itself loads.
 */

/** Side by side, every box has this size. */
const BOX_WIDTH = 200;
const BOX_HEIGHT = 88;
/** Room between the source boxes and Knowledge documents, for the edge labels. */
export const JOIN_GAP = 150;
export const AGENTS_GAP = 80;
export const ROW_GAP = 24;
/** Below this diagram width, the boxes are laid out top-down, so their text stays readable. */
const TOP_DOWN_BELOW_PX = 700;
/**
 * Top-down, boxes take the width there is, down to this size: below it, the picture shrinks. They
 * are taller, because their text wraps.
 */
const TOP_DOWN_MIN_BOX_WIDTH = 120;
const TOP_DOWN_BOX_HEIGHT = 112;
export const TOP_DOWN_COLUMN_GAP = 24;
/** Room under the source boxes for the edge labels, which sit right under their box. */
export const TOP_DOWN_LABELED_ROW_GAP = 72;
/** Far enough down that the label doesn't cover the dot resting at the start of the edge. */
export const TOP_DOWN_LABEL_OFFSET = 26;
export const TOP_DOWN_AGENTS_GAP = 40;

export interface BoxSize {
  width: number;
  height: number;
}

export interface DiagramLayout {
  isTopDown: boolean;
  box: BoxSize;
}

/** Side by side when there is room. Top-down, the boxes share the width there is. */
export const getLayout = ({
  width,
  isMemoryEnabled,
}: {
  width: number;
  isMemoryEnabled: boolean;
}): DiagramLayout => {
  if (width === 0 || width >= TOP_DOWN_BELOW_PX) {
    return { isTopDown: false, box: { width: BOX_WIDTH, height: BOX_HEIGHT } };
  }
  const columns = isMemoryEnabled ? 2 : 1;
  const fittingWidth = Math.floor((width - (columns - 1) * TOP_DOWN_COLUMN_GAP) / columns);
  return {
    isTopDown: true,
    box: {
      width: Math.min(BOX_WIDTH, Math.max(TOP_DOWN_MIN_BOX_WIDTH, fittingWidth)),
      height: TOP_DOWN_BOX_HEIGHT,
    },
  };
};

/** The side-by-side height, which most screens get. The placeholder takes it while the diagram loads. */
export const getSideBySideHeight = (isMemoryEnabled: boolean): number =>
  isMemoryEnabled ? 2 * BOX_HEIGHT + ROW_GAP : BOX_HEIGHT;
