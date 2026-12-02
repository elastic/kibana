/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isPlainObject } from 'lodash';
import { fromStoredFilters } from '@kbn/as-code-filters-transforms';
import type { AsCodeFilter } from '@kbn/as-code-filters-schema';
import type { AsCodeQuery } from '@kbn/as-code-shared-schemas';
import { toAsCodeQuery } from '@kbn/as-code-shared-transforms';
import type { AggregateQuery, Filter, Query } from '@kbn/es-query';
import { isOfQueryType } from '@kbn/es-query';
import type { VegaSpec } from '@kbn/vega-schemas';

/** The parts of a legacy Vega visualization (a `legacy_vis` panel's `savedVis`) the migration reads. */
export interface LegacyVegaSavedVis {
  title?: string;
  description?: string;
  params: { spec?: unknown };
  data: { searchSource: { query?: Query | AggregateQuery; filter?: Filter[] } };
}

/** The rest of a legacy Vega panel config, such as titles, time range and drilldowns. */
export interface LegacyVegaPanelSettings {
  title?: string;
  description?: string;
  [key: string]: unknown;
}

/** The `vega` panel config a by-value legacy Vega panel migrates to. */
export interface MigratedVegaPanelConfig extends LegacyVegaPanelSettings {
  query?: AsCodeQuery;
  filters?: AsCodeFilter[];
  spec: VegaSpec;
}

const toVegaSpec = (spec: string): VegaSpec => {
  try {
    const parsedSpec: unknown = JSON.parse(spec);
    if (isPlainObject(parsedSpec)) {
      return { format: 'json', value: parsedSpec as Record<string, unknown> };
    }
  } catch {
    // The legacy editor treated specs that do not parse as strict JSON as HJSON.
  }
  return { format: 'hjson', value: spec };
};

/**
 * Converts a by-value legacy Vega visualization panel to a `vega` panel config. Throws when the
 * visualization has no spec.
 */
export const migrateLegacyVegaPanel = ({
  savedVis,
  panelConfig,
}: {
  savedVis: LegacyVegaSavedVis;
  panelConfig: LegacyVegaPanelSettings;
}): MigratedVegaPanelConfig => {
  const { spec } = savedVis.params;
  if (typeof spec !== 'string') {
    throw new Error('By-value Vega visualization is missing spec');
  }

  const { query, filter } = savedVis.data.searchSource;
  const asCodeQuery = isOfQueryType(query) ? toAsCodeQuery(query) : undefined;
  const filters = fromStoredFilters(filter);

  return {
    ...panelConfig,
    title: panelConfig.title ?? savedVis.title,
    description: panelConfig.description ?? savedVis.description,
    ...(asCodeQuery?.expression && { query: asCodeQuery }),
    ...(filters?.length && { filters }),
    spec: toVegaSpec(spec),
  };
};
