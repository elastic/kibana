/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export {
  parseSpec,
  specToEditorValue,
  specFromEditor,
  getEsqlQueriesFromSpec,
  toHjsonSpec,
  specFromText,
} from './spec';
export {
  getLegacyVegaContent,
  getLegacyVegaReplacementPanel,
  getLegacyVegaExceededLimitMessage,
} from './get_legacy_vega_replacement_panel';
export { getVegaExceededLimits } from './exceeded_limits';
export type { VegaExceededLimit } from './exceeded_limits';
export type {
  LegacyVegaContent,
  LegacyVegaSavedVis,
  VegaReplacementPanelConfig,
  VegaPanelSettings,
} from './get_legacy_vega_replacement_panel';
