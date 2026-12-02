/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { SCOPE_ORDER } from './scopes_data';
import { LAYER_RECTS, VIEWBOX, toPercentRect } from './scopes_geometry';

describe('scopes geometry', () => {
  it('turns a rectangle into percentages of the picture', () => {
    expect(toPercentRect({ x: 0, y: 0, width: VIEWBOX.width, height: VIEWBOX.height })).toEqual({
      left: '0%',
      top: '0%',
      width: '100%',
      height: '100%',
    });
    expect(
      toPercentRect({ x: VIEWBOX.width / 2, y: VIEWBOX.height / 4, width: 76, height: 52 })
    ).toEqual({ left: '50%', top: '25%', width: '10%', height: '10%' });
  });

  it('nests every layer inside the one before it, and all of them inside the picture', () => {
    const inside = (
      inner: typeof LAYER_RECTS.app,
      outer: { x: number; y: number; width: number; height: number }
    ) =>
      inner.x >= outer.x &&
      inner.y >= outer.y &&
      inner.x + inner.width <= outer.x + outer.width &&
      inner.y + inner.height <= outer.y + outer.height;

    expect(inside(LAYER_RECTS.global, { x: 0, y: 0, ...VIEWBOX })).toBe(true);
    SCOPE_ORDER.slice(1).forEach((id, index) => {
      expect(inside(LAYER_RECTS[id], LAYER_RECTS[SCOPE_ORDER[index]])).toBe(true);
    });
  });
});
