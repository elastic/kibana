/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { LegacyPanelReplacement } from './legacy_panel_replacements/types';

export interface VisualizationsServerSetup {
  registerReadOnlyVisType: (visType: string) => void;
  /**
   * Registers a read-time replacement of by-value legacy visualization panels of `visType` to
   * another panel type, and optionally of by-reference ones, which the browser requests when it
   * loads a dashboard. Only one replacement may be registered per vis type.
   */
  registerLegacyPanelReplacement: (visType: string, replacement: LegacyPanelReplacement) => void;
}
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface VisualizationsServerStart {}
