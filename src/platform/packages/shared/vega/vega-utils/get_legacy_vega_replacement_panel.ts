/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { fromStoredFilters } from '@kbn/as-code-filters-transforms';
import { toAsCodeQuery } from '@kbn/as-code-shared-transforms';
import type { AggregateQuery, Filter, Query } from '@kbn/es-query';
import { isOfQueryType } from '@kbn/es-query';
import { VEGA_MAX_FILTERS, VEGA_MAX_SPEC_LENGTH } from '@kbn/vega-constants';
import type { Logger } from '@kbn/logging';
import type { VegaByValuePanelState } from '@kbn/vega-schemas';
import { specFromText } from './spec';

/** The parts of a legacy Vega visualization (a `legacy_vis` panel's `savedVis`) the replacement reads. */
export interface LegacyVegaSavedVis {
  title?: string;
  description?: string;
  params: { spec?: unknown };
  data?: { searchSource?: { query?: Query | AggregateQuery; filter?: Filter[] } };
}

/**
 * The `vega` panel config that replaces a by-value legacy Vega panel. Drilldowns pass through
 * unchanged; their type comes from the caller, because the drilldowns schema is registered at runtime.
 */
export type VegaReplacementPanelConfig<Drilldowns = unknown> = VegaByValuePanelState & {
  drilldowns?: Drilldowns;
};

/** The `vega` panel settings a legacy Vega panel keeps, such as titles, time range and drilldowns. */
export type VegaPanelSettings<Drilldowns = unknown> = Omit<
  VegaReplacementPanelConfig<Drilldowns>,
  'query' | 'filters' | 'spec'
>;

/** The `vega` panel config, or why a valid legacy Vega panel stays a legacy visualization. */
export type LegacyVegaReplacementPanelResult<Drilldowns = unknown> =
  | { config: VegaReplacementPanelConfig<Drilldowns> }
  | { unsupportedReason: string };

/**
 * Returns the `vega` panel config that replaces a by-value legacy Vega visualization panel, or an
 * `unsupportedReason` for a working panel that a `vega` panel cannot represent, and throws when the
 * visualization has no spec.
 */
export const getLegacyVegaReplacementPanel = <Drilldowns = unknown>({
  savedVis,
  panelConfig,
  logger,
}: {
  savedVis: LegacyVegaSavedVis;
  panelConfig: VegaPanelSettings<Drilldowns>;
  logger?: Logger;
}): LegacyVegaReplacementPanelResult<Drilldowns> => {
  const { spec } = savedVis.params;
  if (typeof spec !== 'string') {
    throw new Error('By-value Vega visualization is missing spec');
  }

  const { query, filter: storedFilters = [] } = savedVis.data?.searchSource ?? {};

  const vegaSpec = specFromText(spec);
  if (vegaSpec.format === 'hjson' && spec.length > VEGA_MAX_SPEC_LENGTH) {
    return {
      unsupportedReason: `its HJSON spec has ${spec.length} characters, over the limit of ${VEGA_MAX_SPEC_LENGTH}`,
    };
  }

  if (storedFilters.length > VEGA_MAX_FILTERS) {
    return {
      unsupportedReason: `it has ${storedFilters.length} filters, over the limit of ${VEGA_MAX_FILTERS}`,
    };
  }
  // Like other panel types, a filter that cannot be converted is dropped, and the logger warns.
  const filters = fromStoredFilters(storedFilters, logger) ?? [];

  // A `vega` panel query is KQL or Lucene text, so a query stored as Elasticsearch DSL is dropped,
  // like a filter that cannot be converted.
  if (isOfQueryType(query) && typeof query.query !== 'string') {
    logger?.warn('Dropped a legacy Vega panel query stored as Elasticsearch DSL');
  }
  const asCodeQuery = isOfQueryType(query) ? toAsCodeQuery(query) : undefined;
  return {
    config: {
      ...panelConfig,
      title: panelConfig.title ?? savedVis.title,
      description: panelConfig.description ?? savedVis.description,
      ...(asCodeQuery?.expression && { query: asCodeQuery }),
      ...(filters.length && { filters }),
      spec: vegaSpec,
    },
  };
};
