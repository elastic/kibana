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
import type { VegaByValuePanelState, VegaSpec } from '@kbn/vega-schemas';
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

/** A legacy Vega visualization's spec, query and filters, converted for a `vega` panel or library item. */
export type LegacyVegaContent = Pick<VegaByValuePanelState, 'spec' | 'query' | 'filters'>;

/** A legacy Vega visualization's spec text, as stored, and the spec it converts to. */
interface LegacyVegaSpec {
  text: string;
  spec: VegaSpec;
}

const readLegacyVegaSpec = ({ params }: Pick<LegacyVegaSavedVis, 'params'>): LegacyVegaSpec => {
  const { spec: text } = params;
  if (typeof text !== 'string') {
    throw new Error('Legacy Vega visualization is missing spec');
  }
  return { text, spec: specFromText(text) };
};

const toLegacyVegaContent = (
  { spec }: LegacyVegaSpec,
  { data }: Pick<LegacyVegaSavedVis, 'data'>,
  logger?: Logger
): LegacyVegaContent => {
  const { query, filter: storedFilters = [] } = data?.searchSource ?? {};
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

const toUnsupportedReason = (
  { text, spec }: LegacyVegaSpec,
  { data }: Pick<LegacyVegaSavedVis, 'data'>
): string | undefined => {
  if (spec.format === 'hjson' && text.length > VEGA_MAX_SPEC_LENGTH) {
    return `its HJSON spec has ${text.length} characters, over the limit of ${VEGA_MAX_SPEC_LENGTH}`;
  }

  const storedFilterCount = data?.searchSource?.filter?.length ?? 0;
  if (storedFilterCount > VEGA_MAX_FILTERS) {
    return `it has ${storedFilterCount} filters, over the limit of ${VEGA_MAX_FILTERS}`;
  }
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
}): LegacyVegaContent => toLegacyVegaContent(readLegacyVegaSpec(savedVis), savedVis, logger);

/**
 * Returns why a `vega` panel cannot represent a legacy Vega visualization (an HJSON spec over the
 * length limit, or more filters than the limit), or `undefined` when it can. Throws when the
 * visualization has no spec.
 */
export const getLegacyVegaUnsupportedReason = (
  savedVis: Pick<LegacyVegaSavedVis, 'params' | 'data'>
): string | undefined => toUnsupportedReason(readLegacyVegaSpec(savedVis), savedVis);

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
  const legacySpec = readLegacyVegaSpec(savedVis);
  const unsupportedReason = toUnsupportedReason(legacySpec, savedVis);
  if (unsupportedReason) return { unsupportedReason };

  return {
    config: {
      ...panelConfig,
      title: panelConfig.title ?? savedVis.title,
      description: panelConfig.description ?? savedVis.description,
      ...toLegacyVegaContent(legacySpec, savedVis, logger),
    },
  };
};
