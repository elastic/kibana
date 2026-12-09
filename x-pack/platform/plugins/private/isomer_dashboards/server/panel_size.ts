/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConvertDashboardOptions } from '@kbn/isomer-lowering';
import { pageOf } from '../common';

// The charts pack's `grid`, which exports none of its geometry.
const COLUMNS = 48;
const GAP = 8;
const ROW_HEIGHT = 20;
const HEADER_HEIGHT = 24;

/** The width a `grid` lays its panels out for on the default page. */
export const GRID_WIDTH = pageOf().gridWidth;

/** The box a `grid` `width` pixels wide gives a panel's node. */
export const panelSize =
  (width: number): NonNullable<ConvertDashboardOptions['panelSize']> =>
  ({ w, h }, { titled }) => ({
    width: (Math.max(0, width - (COLUMNS - 1) * GAP) * w) / COLUMNS + (w - 1) * GAP,
    height: Math.max(0, h * ROW_HEIGHT + (h - 1) * GAP - (titled ? HEADER_HEIGHT : 0)),
  });
