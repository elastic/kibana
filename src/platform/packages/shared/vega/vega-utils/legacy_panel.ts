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
import type { vegaFiltersSchema, vegaQuerySchema, vegaSpecSchema } from '@kbn/vega-schemas';
import type { z } from '@kbn/zod';
import { specFromText } from './spec';

/** The parts of a legacy Vega visualization (a `legacy_vis` panel's `savedVis`) the migration reads. */
export interface LegacyVegaSavedVis {
  title?: string;
  description?: string;
  params: { spec?: unknown };
  data?: { searchSource?: { query?: Query | AggregateQuery; filter?: Filter[] } };
}

/** The rest of a legacy Vega panel config, such as titles, time range and drilldowns. */
export interface LegacyVegaPanelSettings {
  title?: string;
  description?: string;
  [key: string]: unknown;
}

/** The `vega` panel config a by-value legacy Vega panel migrates to. */
export type MigratedVegaPanelConfig = LegacyVegaPanelSettings & {
  query?: z.output<typeof vegaQuerySchema>;
  filters?: z.output<typeof vegaFiltersSchema>;
  spec: z.output<typeof vegaSpecSchema>;
};

/** The `vega` panel config, or why a valid legacy Vega panel stays a legacy visualization. */
export type LegacyVegaPanelMigrationResult =
  | { config: MigratedVegaPanelConfig }
  | { unsupportedReason: string };

/**
 * Converts a by-value legacy Vega visualization panel to a `vega` panel config. Returns an
 * `unsupportedReason` for a working panel that a `vega` panel cannot represent, and throws when the
 * visualization has no spec.
 */
export const migrateLegacyVegaPanel = ({
  savedVis,
  panelConfig,
  logger,
}: {
  savedVis: LegacyVegaSavedVis;
  panelConfig: LegacyVegaPanelSettings;
  logger?: Logger;
}): LegacyVegaPanelMigrationResult => {
  const { spec } = savedVis.params;
  if (typeof spec !== 'string' || spec.length === 0) {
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
