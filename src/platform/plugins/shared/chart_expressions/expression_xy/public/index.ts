/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ExpressionXyPlugin } from './plugin';

// This exports static code and TypeScript types,
// as well as, Kibana Platform `plugin()` initializer.
export function plugin() {
  return new ExpressionXyPlugin();
}

export {
  LayerTypes,
  XYCurveTypes,
  FittingFunctions,
  PointVisibilityOptions,
  AreaFillOptions,
} from '../common';

export type {
  ExpressionXyPluginSetup,
  ExpressionXyPluginStart,
  OverlayPointClickEvent,
  OverlayAnnotationClickEvent,
} from './types';
