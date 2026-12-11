/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CLICK_BIN_PX, CLICK_TYPES } from '../../../common/click_map';
import { CLICK_TYPE_HEAT_COLORS, stageHeight, toHeatCells, toPageSize } from './click_heat';

const viewport = { width: 1000, height: 500 };

describe('toHeatCells', () => {
  it('scales cells to the stage width', () => {
    const { cells } = toHeatCells([{ x: 100, y: 50, count: 4 }], viewport, 500);
    expect(cells).toEqual([{ left: 50, top: 25, size: CLICK_BIN_PX / 2, clicks: 4, intensity: 1 }]);
  });

  it('gives the busiest cell full intensity and the others a share of it', () => {
    const { cells } = toHeatCells(
      [
        { x: 0, y: 0, count: 16 },
        { x: 16, y: 0, count: 4 },
      ],
      viewport,
      1000
    );
    expect(cells.map(({ intensity }) => intensity)).toEqual([1, 0.5]);
  });

  it('counts the clicks outside the viewport instead of drawing them', () => {
    const { cells, offViewportClicks } = toHeatCells(
      [
        { x: 10, y: 10, count: 1 },
        { x: 10, y: 600, count: 5 },
        { x: 1200, y: 10, count: 2 },
      ],
      viewport,
      1000
    );
    expect(cells).toHaveLength(1);
    expect(offViewportClicks).toBe(7);
  });

  it('has nothing to draw without bins', () => {
    expect(toHeatCells([], viewport, 1000)).toEqual({ cells: [], offViewportClicks: 0 });
  });
});

describe('stageHeight', () => {
  it('keeps the viewport proportions', () => {
    expect(stageHeight(viewport, 600)).toBe(300);
  });
});

describe('toPageSize', () => {
  it('keeps the viewport when every click is inside it', () => {
    expect(toPageSize([{ x: 0, y: 100, count: 1 }], viewport)).toEqual(viewport);
  });

  it('grows the page to the lowest click, so below-the-fold clicks are drawn', () => {
    expect(toPageSize([{ x: 0, y: 1600, count: 1 }], viewport)).toEqual({
      width: 1000,
      height: 1600 + CLICK_BIN_PX,
    });
  });

  it('stops at the tallest page the map draws', () => {
    expect(toPageSize([{ x: 0, y: 90000, count: 1 }], viewport).height).toBe(4000);
  });
});

describe('CLICK_TYPE_HEAT_COLORS', () => {
  it('gives every kind of click its own colour', () => {
    const colors = Object.values(CLICK_TYPE_HEAT_COLORS);
    expect(Object.keys(CLICK_TYPE_HEAT_COLORS).sort()).toEqual([...CLICK_TYPES].sort());
    expect(new Set(colors).size).toBe(colors.length);
  });
});
