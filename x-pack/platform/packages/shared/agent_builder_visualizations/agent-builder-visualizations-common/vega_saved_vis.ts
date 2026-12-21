/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { VEGA_VIS_NAME } from '@kbn/vega-constants';

/** Vega config carried by the standalone visualization attachment (`visualization`). */
export interface VegaConfig {
  /** The serialized Vega/Vega-Lite spec. */
  spec: string;
  title?: string;
  description?: string;
}

/**
 * The by-value `savedVis` shape a Kibana legacy-vis (`visualization`) embeddable
 * expects for a Vega/Vega-Lite spec. Kept minimal (no persisted saved object) so
 * the spec can be rendered inline in chat.
 */
interface VegaSavedVis {
  title: string;
  description: string;
  type: typeof VEGA_VIS_NAME;
  params: { spec: string };
  uiState: Record<string, unknown>;
  data: { aggs: unknown[]; searchSource: Record<string, unknown> };
}

/**
 * Build the by-value `savedVis` the inline chat renderer embeds for a Vega/Vega-Lite spec, with
 * the panel's own query and filters in its search source.
 */
export const buildVegaSavedVis = (
  { spec, title = '', description = '' }: VegaConfig,
  searchSource: Record<string, unknown> = {}
): VegaSavedVis => ({
  title,
  description,
  type: VEGA_VIS_NAME,
  params: { spec },
  uiState: {},
  data: { aggs: [], searchSource },
});

/**
 * Read a {@link VegaConfig} out of an untyped attachment payload (e.g. the
 * standalone visualization attachment's `visualization` record). Returns
 * `undefined` when there is no usable spec, so callers can guard rendering.
 */
export const normalizeVegaConfig = (input: unknown): VegaConfig | undefined => {
  const record = input as
    | { spec?: unknown; title?: unknown; description?: unknown }
    | null
    | undefined;
  const spec = record?.spec;
  if (typeof spec !== 'string' || spec.length === 0) {
    return undefined;
  }
  const config: VegaConfig = { spec };
  if (typeof record?.title === 'string') {
    config.title = record.title;
  }
  if (typeof record?.description === 'string') {
    config.description = record.description;
  }
  return config;
};
