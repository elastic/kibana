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

/** A legacy Vega visualization's spec, query and filters, converted for a `vega` panel or library item. */
export type LegacyVegaContent = Pick<VegaByValuePanelState, 'spec' | 'query' | 'filters'>;

const readLegacyVegaSpecText = ({ params }: Pick<LegacyVegaSavedVis, 'params'>): string => {
  const { spec: text } = params;
  if (typeof text !== 'string') {
    throw new Error('Legacy Vega visualization is missing spec');
  }
  return text;
};

/**
 * Converts a legacy Vega visualization's spec, query and filters for a `vega` panel or library item,
 * and throws when the visualization has no spec. A filter that cannot be converted and a query
 * stored as Elasticsearch DSL are dropped, and the logger warns.
 */
export const getLegacyVegaContent = ({
  savedVis,
  logger,
}: {
  savedVis: LegacyVegaSavedVis;
  logger?: Logger;
}): LegacyVegaContent => {
  const spec = specFromText(readLegacyVegaSpecText(savedVis));
  const { query, filter: storedFilters = [] } = savedVis.data?.searchSource ?? {};
  // Like other panel types, a filter that cannot be converted is dropped, and the logger warns.
  const filters = fromStoredFilters(storedFilters, logger) ?? [];

  // A `vega` panel query is KQL or Lucene text, so a query stored as Elasticsearch DSL is dropped,
  // like a filter that cannot be converted.
  if (isOfQueryType(query) && typeof query.query !== 'string') {
    logger?.warn('Dropped a legacy Vega panel query stored as Elasticsearch DSL');
  }
  const asCodeQuery = isOfQueryType(query) ? toAsCodeQuery(query) : undefined;
  return {
    ...(asCodeQuery?.expression && { query: asCodeQuery }),
    ...(filters.length && { filters }),
    spec,
  };
};

/**
 * Returns which `vega` limit a legacy Vega visualization exceeds (an HJSON spec over the length
 * limit, or more filters than the limit), or `undefined` when it is within them. Over-limit content
 * is still replaced, so callers only log it. Throws when the visualization has no spec.
 */
export const getLegacyVegaExceededLimit = ({
  params,
  data,
}: Pick<LegacyVegaSavedVis, 'params' | 'data'>): string | undefined => {
  const text = readLegacyVegaSpecText({ params });
  // Only a long spec is parsed, to tell HJSON, which the limit applies to, from JSON.
  if (text.length > VEGA_MAX_SPEC_LENGTH && specFromText(text).format === 'hjson') {
    return `its HJSON spec has ${text.length} characters, over the limit of ${VEGA_MAX_SPEC_LENGTH}`;
  }

  const storedFilterCount = data?.searchSource?.filter?.length ?? 0;
  if (storedFilterCount > VEGA_MAX_FILTERS) {
    return `it has ${storedFilterCount} filters, over the limit of ${VEGA_MAX_FILTERS}`;
  }
};

/**
 * Returns the `vega` panel config that replaces a by-value legacy Vega visualization panel, and
 * throws when the visualization has no spec. Content over the `vega` limits is replaced too, so the
 * config can fail `vega` panel validation until it is edited within them.
 */
export const getLegacyVegaReplacementPanel = <Drilldowns = unknown>({
  savedVis,
  panelConfig,
  logger,
}: {
  savedVis: LegacyVegaSavedVis;
  panelConfig: VegaPanelSettings<Drilldowns>;
  logger?: Logger;
}): VegaReplacementPanelConfig<Drilldowns> => ({
  ...panelConfig,
  title: panelConfig.title ?? savedVis.title,
  description: panelConfig.description ?? savedVis.description,
  ...getLegacyVegaContent({ savedVis, logger }),
});
