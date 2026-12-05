/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScopeId } from './scopes_data';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The size of the SVG's coordinate space. */
export const VIEWBOX: Readonly<{ width: number; height: number }> = { width: 760, height: 520 };

/**
 * Where each layer is, in the SVG's coordinate space. The boxes nest the way the things that own a
 * hotkey do. This is the only place coordinates live: the SVG draws from them and the HTML overlay
 * that takes focus is placed from them.
 */
export const LAYER_RECTS: Readonly<Record<ScopeId, Rect>> = {
  global: { x: 8, y: 8, width: 744, height: 404 },
  app: { x: 28, y: 64, width: 704, height: 328 },
  context: { x: 400, y: 112, width: 312, height: 264 },
  focus: { x: 420, y: 160, width: 272, height: 196 },
};

/** A rectangle as CSS percentages of the picture, so HTML can be laid over the SVG. */
export const toPercentRect = ({ x, y, width, height }: Rect) => ({
  left: `${(x / VIEWBOX.width) * 100}%`,
  top: `${(y / VIEWBOX.height) * 100}%`,
  width: `${(width / VIEWBOX.width) * 100}%`,
  height: `${(height / VIEWBOX.height) * 100}%`,
});
