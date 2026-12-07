/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { VegaByReferenceState, VegaEmbeddableState } from '../server/embeddable/schema';

/**
 * A legacy-referencing Vega panel: a `vega` panel that renders a legacy Vega visualization by its
 * id. It exists only in the browser and is never stored, so it isn't in the `vega` panel schema.
 */
export type VegaLegacyReferenceState = Omit<VegaByReferenceState, 'ref_id'> & {
  legacy_ref_id: string;
};

/** The state of a `vega` panel in the browser: stored state, or a legacy-referencing panel. */
export type VegaPanelState = VegaEmbeddableState | VegaLegacyReferenceState;

/** Whether a Vega panel references a library item instead of storing its spec. */
export const isVegaByReferenceState = (state: VegaPanelState): state is VegaByReferenceState =>
  'ref_id' in state;

/** Whether a Vega panel references a legacy Vega visualization instead of storing its spec. */
export const isVegaLegacyReferenceState = (
  state: VegaPanelState
): state is VegaLegacyReferenceState => 'legacy_ref_id' in state;
