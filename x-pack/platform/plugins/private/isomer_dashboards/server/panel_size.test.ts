/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { GRID_WIDTH, panelSize } from './panel_size';

describe('panelSize', () => {
  const size = panelSize(GRID_WIDTH);

  it('gives a full-width panel the grid’s width, and a half-width one half less half a gap', () => {
    expect(size({ x: 0, y: 0, w: 48, h: 10 }, { titled: false }).width).toBeCloseTo(912);
    expect(size({ x: 0, y: 0, w: 24, h: 10 }, { titled: false }).width).toBeCloseTo(452);
  });

  it('takes the panel’s header from its rows when it shows a title', () => {
    expect(size({ x: 0, y: 0, w: 24, h: 10 }, { titled: false }).height).toBe(272);
    expect(size({ x: 0, y: 0, w: 24, h: 10 }, { titled: true }).height).toBe(248);
  });
});
