/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface TreemapItem {
  key: string;
  value: number;
}

export interface TreemapRect extends TreemapItem {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The "everything else" tile. */
/** Not the same string as the "no value" group (`NO_VALUE`), or the two collide on the strip. */
export const OTHER_KEY = '__more__';

/** How lopsided the worst tile in a row would be: 1 is a square, bigger is a sliver. */
const worstRatio = (areas: number[], side: number): number => {
  const sum = areas.reduce((total, area) => total + area, 0);
  const max = Math.max(...areas);
  const min = Math.min(...areas);
  return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
};

/**
 * Squarified treemap (Bruls, Huizing and van Wijk): tiles with areas proportional to their values,
 * filling the rectangle without overlap and kept as close to square as possible so labels fit.
 * Items with no value are left out; the biggest tile comes first.
 */
export const squarify = (items: TreemapItem[], width: number, height: number): TreemapRect[] => {
  const sorted = items.filter((item) => item.value > 0).sort((a, b) => b.value - a.value);
  const total = sorted.reduce((sum, item) => sum + item.value, 0);
  if (total <= 0 || width <= 0 || height <= 0) {
    return [];
  }
  const scale = (width * height) / total;
  const rects: TreemapRect[] = [];
  let rest = sorted;
  let x = 0;
  let y = 0;
  let w = width;
  let h = height;

  while (rest.length > 0) {
    const side = Math.min(w, h);
    let row: TreemapItem[] = [];
    let worst = Infinity;
    for (const item of rest) {
      const candidate = [...row, item];
      const candidateWorst = worstRatio(
        candidate.map((entry) => entry.value * scale),
        side
      );
      if (row.length > 0 && candidateWorst > worst) {
        break;
      }
      row = candidate;
      worst = candidateWorst;
    }
    rest = rest.slice(row.length);
    const rowArea = row.reduce((sum, item) => sum + item.value, 0) * scale;
    const isLast = rest.length === 0;

    if (w >= h) {
      // A column on the left, as tall as what is left.
      const columnWidth = isLast ? w : rowArea / h;
      let top = y;
      row.forEach((item, index) => {
        const tileHeight =
          index === row.length - 1 ? y + h - top : (item.value * scale) / columnWidth;
        rects.push({ ...item, x, y: top, width: columnWidth, height: tileHeight });
        top += tileHeight;
      });
      x += columnWidth;
      w -= columnWidth;
    } else {
      // A row along the top, as wide as what is left.
      const rowHeight = isLast ? h : rowArea / w;
      let left = x;
      row.forEach((item, index) => {
        const tileWidth =
          index === row.length - 1 ? x + w - left : (item.value * scale) / rowHeight;
        rects.push({ ...item, x: left, y, width: tileWidth, height: rowHeight });
        left += tileWidth;
      });
      y += rowHeight;
      h -= rowHeight;
    }
  }
  return rects;
};

/**
 * The tiles to draw: the biggest `limit`, and everything else as one "other" tile. A tile that
 * would be too small to read is folded into "other" as well.
 */
export const withOtherTile = (
  items: TreemapItem[],
  width: number,
  height: number,
  { limit, minArea }: { limit: number; minArea: number }
): { tiles: TreemapItem[]; hidden: number } => {
  const sorted = items.filter((item) => item.value > 0).sort((a, b) => b.value - a.value);
  const total = sorted.reduce((sum, item) => sum + item.value, 0);
  if (total === 0) {
    return { tiles: [], hidden: 0 };
  }
  const areaOf = (value: number) => (value / total) * width * height;
  let keep = sorted.slice(0, limit);
  // Never fold into "other" a tile that is big enough on its own.
  keep = keep.filter((item, index) => index < 2 || areaOf(item.value) >= minArea);
  const rest = sorted.slice(keep.length);
  if (rest.length <= 1) {
    return { tiles: sorted, hidden: 0 };
  }
  const otherValue = rest.reduce((sum, item) => sum + item.value, 0);
  return { tiles: [...keep, { key: OTHER_KEY, value: otherValue }], hidden: rest.length };
};

/** Inset a tile so neighbours have a gap between them. */
export const inset = (rect: TreemapRect, gap: number) => ({
  left: rect.x + gap / 2,
  top: rect.y + gap / 2,
  width: Math.max(0, rect.width - gap),
  height: Math.max(0, rect.height - gap),
});

/** What fits in a tile of this size. */
export type TileDetail = 'full' | 'line' | 'count';
export const detailFor = (width: number, height: number): TileDetail =>
  width >= 120 && height >= 72 ? 'full' : width >= 84 && height >= 26 ? 'line' : 'count';

const hexToRgb = (color: string): [number, number, number] | undefined => {
  const match = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!match) {
    return undefined;
  }
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};

/** Black or white text, whichever reads better on this background. */
export const readableTextColor = (background: string): string => {
  const rgb = hexToRgb(background);
  if (!rgb) {
    return '#1a1c21';
  }
  const [r, g, b] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Contrast against white is (1.05) / (L + 0.05); against black (L + 0.05) / 0.05.
  return 1.05 / (luminance + 0.05) >= (luminance + 0.05) / 0.05 ? '#ffffff' : '#1a1c21';
};

/** A stable colour for a key: the same team or source is the same colour every time. */
export const colorIndexFor = (key: string, paletteSize: number): number => {
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return hash % paletteSize;
};
